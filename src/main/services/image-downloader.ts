import { Result, ok, err } from '../../shared/result';
import { AttachmentService } from './attachment-service';
import {
  detectImageTypeFromBytes,
  getExtensionForImageType,
  isAcceptedDroppedImageType,
  getFileNameWithoutExtension,
  sanitizeAttachmentName,
  formatAttachmentClashName,
  computeAttachmentRelativePath,
  encodeAttachmentPath,
  formatAttachmentMarkdown,
  type DetectedImageType
} from '../../shared/domain/attachments';
import {
  type VaultKeyProvider,
  encryptAttachmentBuffer,
  writeEncryptedAttachmentFile
} from './attachment-crypto';
import * as path from 'path';
import * as fs from 'fs';

export const MAX_IMAGE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB

export interface ImageDownloaderOptions {
  readonly attachmentService: AttachmentService;
  readonly timeoutMs?: number | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly keyProvider?: VaultKeyProvider | undefined;
}

export interface ImageDownloadOutcome {
  readonly downloaded: boolean;
  readonly fileName?: string | undefined;
  readonly relativePath?: string | undefined;
  readonly encodedPath?: string | undefined;
  readonly isImage?: boolean | undefined;
  readonly markdown: string;
  readonly error?: string | undefined;
  readonly reason?: string | undefined;
  readonly hasWebLink?: boolean | undefined;
  readonly isNonImage?: boolean | undefined;
  readonly isOverLimit?: boolean | undefined;
}

type InternalFetchResult =
  | { ok: true; buffer: Buffer }
  | { ok: false; reason: string; isOverLimit?: boolean; isNonImage?: boolean };

/**
 * ImageDownloader is the ONLY network code in Wrriter (ARCHITECTURE.md rule 18 & Features 5).
 * Downloads an image from a website at the moment it is dropped onto a note.
 * If the download fails or times out, allows inserting a fallback markdown web link.
 */
export class ImageDownloader {
  private readonly attachmentService: AttachmentService;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly keyProvider?: VaultKeyProvider | undefined;

  constructor(options: ImageDownloaderOptions) {
    this.attachmentService = options.attachmentService;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.keyProvider = options.keyProvider;
  }

  /**
   * Downloads an image from a remote URL or decodes a data URL and saves it into vault attachments.
   */
  async downloadAndSave(
    vaultRoot: string,
    noteRelPath: string,
    imageUrl: string,
    altText = ''
  ): Promise<Result<ImageDownloadOutcome>> {
    const trimmedUrl = imageUrl.trim();
    const fallbackLabel = altText.trim() || 'image';
    const fallbackMarkdown = `![${fallbackLabel}](${trimmedUrl})`;

    const isHttp = /^https?:\/\//i.test(trimmedUrl);
    const isData = /^data:/i.test(trimmedUrl);

    if (!isHttp && !isData) {
      return ok({
        downloaded: false,
        markdown: fallbackMarkdown,
        error: 'This file is not an image.',
        reason: 'This file is not an image.',
        hasWebLink: false,
        isNonImage: true
      });
    }

    let rawBuffer: Buffer;

    if (isData) {
      // Decode data: URL
      const dataRes = this.decodeDataUrl(trimmedUrl);
      if (!dataRes.ok) {
        return ok({
          downloaded: false,
          markdown: fallbackMarkdown,
          error: dataRes.reason,
          reason: dataRes.reason,
          hasWebLink: false,
          isNonImage: true
        });
      }
      rawBuffer = dataRes.buffer;
    } else {
      // Fetch remote HTTP/HTTPS image
      const fetchRes = await this.fetchRemoteImage(trimmedUrl);
      if (!fetchRes.ok) {
        return ok({
          downloaded: false,
          markdown: fallbackMarkdown,
          error: fetchRes.reason,
          reason: fetchRes.reason,
          hasWebLink: true,
          isOverLimit: fetchRes.isOverLimit
        });
      }
      rawBuffer = fetchRes.buffer;
    }

    // Size Limit Check
    if (rawBuffer.length > MAX_IMAGE_SIZE_BYTES) {
      const sizeMb = Math.round(rawBuffer.length / (1024 * 1024));
      const reason = `This image is ${sizeMb} MB and the limit is 20 MB.`;
      return ok({
        downloaded: false,
        markdown: fallbackMarkdown,
        error: reason,
        reason,
        hasWebLink: isHttp,
        isOverLimit: true
      });
    }

    if (rawBuffer.length === 0) {
      return ok({
        downloaded: false,
        markdown: fallbackMarkdown,
        error: 'Empty response body',
        reason: 'The website blocked the download.',
        hasWebLink: isHttp
      });
    }

    // Magic Bytes Inspection (do not rely on Content-Type or URL extension)
    const detectedType = detectImageTypeFromBytes(rawBuffer);

    if (detectedType === 'gif') {
      const reason = 'GIF images are not supported.';
      return ok({
        downloaded: false,
        markdown: fallbackMarkdown,
        error: reason,
        reason,
        hasWebLink: isHttp
      });
    }

    if (detectedType === 'bmp') {
      const reason = 'BMP images are not supported.';
      return ok({
        downloaded: false,
        markdown: fallbackMarkdown,
        error: reason,
        reason,
        hasWebLink: isHttp
      });
    }

    if (!isAcceptedDroppedImageType(detectedType)) {
      if (detectedType === 'unknown') {
        const reason = 'This file is not an image.';
        return ok({
          downloaded: false,
          markdown: fallbackMarkdown,
          error: reason,
          reason,
          hasWebLink: false,
          isNonImage: true
        });
      }
      const reason = `${detectedType.toUpperCase()} images are not supported.`;
      return ok({
        downloaded: false,
        markdown: fallbackMarkdown,
        error: reason,
        reason,
        hasWebLink: isHttp
      });
    }

    // File name: keep original name, strip query/hash, decode, sanitize, match detected extension
    const fileName = this.deriveDroppedImageName(trimmedUrl, detectedType);

    // Check if target note is encrypted
    const isEncryptedNote = this.keyProvider
      ? await this.keyProvider.isNoteEncrypted(vaultRoot, noteRelPath)
      : false;

    if (isEncryptedNote) {
      const vaultKey = this.keyProvider ? await this.keyProvider.getVaultKey(vaultRoot) : null;
      if (!vaultKey) {
        // Fail closed: Never save a plain copy
        return ok({
          downloaded: false,
          markdown: fallbackMarkdown,
          error: 'The note is encrypted and locked. Image cannot be saved.',
          reason: 'The note is encrypted and locked. Image cannot be saved.',
          hasWebLink: isHttp
        });
      }

      // Encrypt attachment in memory with AES-256-GCM and WRRENC01 header
      const encryptedBuffer = encryptAttachmentBuffer(rawBuffer, vaultKey);

      // Determine clash name in attachments/
      const attachmentsDir = path.join(vaultRoot, 'attachments');
      await fs.promises.mkdir(attachmentsDir, { recursive: true });

      let finalFileName = fileName;
      let clashIndex = 2;
      while (fs.existsSync(path.join(attachmentsDir, finalFileName))) {
        finalFileName = formatAttachmentClashName(fileName, clashIndex);
        clashIndex++;
      }

      const fullFilePath = path.join(attachmentsDir, finalFileName);
      const writeRes = await writeEncryptedAttachmentFile(fullFilePath, encryptedBuffer);
      if (!writeRes.ok) {
        return ok({
          downloaded: false,
          markdown: fallbackMarkdown,
          error: 'Failed to write encrypted attachment to disk',
          reason: 'Failed to write encrypted attachment to disk',
          hasWebLink: isHttp
        });
      }

      const relativePath = computeAttachmentRelativePath(noteRelPath, finalFileName);
      const encodedPath = encodeAttachmentPath(relativePath);
      const markdown = formatAttachmentMarkdown(finalFileName, relativePath, true);

      return ok({
        downloaded: true,
        fileName: finalFileName,
        relativePath,
        encodedPath,
        isImage: true,
        markdown
      });
    }

    // Plain note: Save via AttachmentService (handles hash reuse, clash numbering, atomic safe write)
    const saveRes = await this.attachmentService.saveAttachment(
      vaultRoot,
      noteRelPath,
      fileName,
      rawBuffer
    );

    if (!saveRes.ok) {
      return ok({
        downloaded: false,
        markdown: fallbackMarkdown,
        error: 'Failed to write attachment to disk',
        reason: 'Failed to write attachment to disk',
        hasWebLink: isHttp
      });
    }

    return ok({
      downloaded: true,
      fileName: saveRes.value.fileName,
      relativePath: saveRes.value.relativePath,
      encodedPath: saveRes.value.encodedPath,
      isImage: saveRes.value.isImage,
      markdown: saveRes.value.markdown
    });
  }

  /**
   * Fetches an image stream from a remote website with abort timeout and size limit streaming.
   */
  private async fetchRemoteImage(url: string): Promise<InternalFetchResult> {
    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(url, {
        signal: controller.signal,
        headers: {
          Accept: 'image/avif,image/webp,image/png,image/svg+xml,image/*,*/*'
        }
      });
      clearTimeout(timeoutTimer);

      if (!response.ok) {
        return {
          ok: false,
          reason: 'The website blocked the download.'
        };
      }

      // Check Content-Length if present
      const contentLengthHeader = response.headers.get('content-length');
      if (contentLengthHeader) {
        const contentLength = parseInt(contentLengthHeader, 10);
        if (!isNaN(contentLength) && contentLength > MAX_IMAGE_SIZE_BYTES) {
          const sizeMb = Math.round(contentLength / (1024 * 1024));
          return {
            ok: false,
            reason: `This image is ${sizeMb} MB and the limit is 20 MB.`,
            isOverLimit: true
          };
        }
      }

      // Stream response chunks and count bytes to abort immediately if limit exceeded
      if (response.body && typeof (response.body as any).getReader === 'function') {
        const reader = (response.body as any).getReader();
        const chunks: Uint8Array[] = [];
        let totalBytes = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            totalBytes += value.length;
            if (totalBytes > MAX_IMAGE_SIZE_BYTES) {
              controller.abort();
              return {
                ok: false,
                reason: 'This image is larger than 20 MB and the limit is 20 MB.',
                isOverLimit: true
              };
            }
            chunks.push(value);
          }
        }

        const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));
        return { ok: true, buffer };
      }

      // Fallback if reader not available (e.g. mock fetch in test environment)
      const arrayBuf = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      if (buffer.length > MAX_IMAGE_SIZE_BYTES) {
        const sizeMb = Math.round(buffer.length / (1024 * 1024));
        return {
          ok: false,
          reason: `This image is ${sizeMb} MB and the limit is 20 MB.`,
          isOverLimit: true
        };
      }
      return { ok: true, buffer };
    } catch (fetchErr: any) {
      clearTimeout(timeoutTimer);

      if (fetchErr?.name === 'AbortError') {
        return { ok: false, reason: 'Download timed out.' };
      }

      const msg = fetchErr?.message || String(fetchErr);
      if (
        msg.includes('ENOTFOUND') ||
        msg.includes('EAI_AGAIN') ||
        msg.includes('ENETUNREACH') ||
        msg.includes('ECONNREFUSED') ||
        msg.includes('Failed to fetch') ||
        msg.toLowerCase().includes('network') ||
        msg.toLowerCase().includes('offline')
      ) {
        return { ok: false, reason: 'No internet connection.' };
      }

      return { ok: false, reason: 'The website blocked the download.' };
    }
  }

  /**
   * Decodes a data: URL to a raw Buffer.
   */
  private decodeDataUrl(dataUrl: string): InternalFetchResult {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) {
      return { ok: false, reason: 'The image data could not be read.', isNonImage: true };
    }

    const meta = dataUrl.slice(0, commaIdx);
    const dataPart = dataUrl.slice(commaIdx + 1);

    try {
      if (meta.includes(';base64')) {
        const buffer = Buffer.from(dataPart, 'base64');
        return { ok: true, buffer };
      }
      const decoded = decodeURIComponent(dataPart);
      return { ok: true, buffer: Buffer.from(decoded, 'utf8') };
    } catch {
      return { ok: false, reason: 'The image data could not be read.', isNonImage: true };
    }
  }

  /**
   * Derives a safe filename from the image URL and the detected image type.
   */
  private deriveDroppedImageName(urlStr: string, detectedType: DetectedImageType): string {
    const defaultExt = getExtensionForImageType(detectedType);
    let base = 'image';

    if (!urlStr.startsWith('data:')) {
      try {
        const parsed = new URL(urlStr);
        const lastSegment = parsed.pathname.split('/').filter(Boolean).pop();
        if (lastSegment) {
          const decoded = decodeURIComponent(lastSegment);
          const sanitized = sanitizeAttachmentName(decoded);
          const withoutExt = getFileNameWithoutExtension(sanitized);
          if (withoutExt && withoutExt.trim().length > 0) {
            base = withoutExt.trim();
          }
        }
      } catch {
        base = 'image';
      }
    }

    return `${base}${defaultExt}`;
  }
}
