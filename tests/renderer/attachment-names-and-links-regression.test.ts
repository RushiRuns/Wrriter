import { describe, it, expect } from 'vitest';
import {
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
  type TipTapNodeJSON
} from '../../src/renderer/editor/markdown-converter';
import {
  encodeAttachmentPath,
  extractImageAttachments,
  formatAttachmentMarkdown,
  resolveAttachmentVaultPath,
  vaultAssetPath
} from '../../src/shared/domain/attachments';

const NAMES = [
  'photo (1).png',
  'report (final).pdf',
  'report [v2].pdf',
  'shot #3.png',
  '100% done.png',
  'a(b.png',
  'x].pdf',
  'Pasted image 20261028-213000.png'
];

const first = (markdown: string): TipTapNodeJSON => markdownToTipTapDoc(markdown).content[0]!;
const rewrite = (markdown: string): string => tipTapDocToMarkdown(markdownToTipTapDoc(markdown)).trim();

describe('attachments with ordinary file names (bug 40)', () => {
  for (const name of NAMES) {
    it(`keeps "${name}" as an image or a file chip after saving and reopening`, () => {
      const isImage = name.endsWith('.png');
      const path = encodeAttachmentPath(`../attachments/${name}`);
      const node: TipTapNodeJSON = isImage
        ? { type: 'image', attrs: { src: path, alt: name, alignment: 'center' } }
        : { type: 'fileChip', attrs: { name, path } };
      const markdown = tipTapDocToMarkdown({ type: 'doc', content: [node] }).trim();

      const read = first(markdown);
      expect(read.type).toBe(node.type);
      expect(read.attrs?.[isImage ? 'alt' : 'name']).toBe(name);
      expect(read.attrs?.[isImage ? 'src' : 'path']).toBe(path);
      expect(resolveAttachmentVaultPath('Work/Note.md', path)).toBe(`attachments/${name}`);
      expect(decodeURIComponent(vaultAssetPath(path))).toBe(`attachments/${name}`);
      expect(rewrite(markdown)).toBe(markdown);
    });

    it(`writes a link for "${name}" that the note list finds`, () => {
      const markdown = formatAttachmentMarkdown(name, `../attachments/${name}`, name.endsWith('.png'));
      expect(first(markdown).type).toBe(name.endsWith('.png') ? 'image' : 'fileChip');
      if (name.endsWith('.png')) {
        expect(extractImageAttachments('Note.md', markdown)).toEqual([`attachments/${name}`.toLowerCase()]);
      }
    });
  }

  it('still reads paths written as they are by earlier versions', () => {
    expect(first('![photo (1).png](../attachments/photo (1).png)').attrs?.['src']).toBe(
      '../attachments/photo (1).png'
    );
    expect(first('[report [v2].pdf](../attachments/report [v2].pdf)').type).toBe('fileChip');
    expect(first('![a](../attachments/Pasted image 1.png)').type).toBe('image');
  });

  it('keeps a raw name with a % readable when the block is written again', () => {
    const written = rewrite('![a](../attachments/100% done.png)');
    const src = first(written).attrs?.['src'] as string;
    expect(resolveAttachmentVaultPath('Note.md', src)).toBe('attachments/100% done.png');
  });

  it('keeps two links on one line as text', () => {
    expect(first('[a.pdf](a.pdf) and [b.pdf](b.pdf)').type).toBe('paragraph');
  });
});

describe('web addresses with parentheses (bug 45)', () => {
  const url = 'https://en.wikipedia.org/wiki/A_(b)';
  const linkOf = (markdown: string) => {
    const nodes = first(markdown).content ?? [];
    return nodes.flatMap((n) => n.marks ?? []).find((m) => m.type === 'webLink')?.attrs?.['href'];
  };

  for (const markdown of [`[wiki](${url})`, `See [wiki](${url}) today.`, `(see [wiki](${url}))`]) {
    it(`reads the whole address in "${markdown}"`, () => {
      expect(linkOf(markdown)).toBe(url);
      expect(rewrite(markdown)).toBe(markdown);
    });
  }

  it('does not turn such a link into a file chip', () => {
    expect(first('[Mr. Smith](https://en.wikipedia.org/wiki/Smith_(x))').type).toBe('paragraph');
    expect(first('[wiki](https://en.wikipedia.org/wiki/A_(v1.0))').type).toBe('paragraph');
  });
});

describe('image titles (bug 66)', () => {
  it('shows a picture with a title as a picture and saves the title again', () => {
    const markdown = '![a|300|center](x.png "T")';
    const node = first(markdown);
    expect(node.type).toBe('image');
    expect(node.attrs).toMatchObject({ src: 'x.png', title: '"T"', width: 300, alignment: 'center' });
    expect(rewrite(markdown)).toBe(markdown);
  });

  it('keeps the title of a file link', () => {
    const markdown = '[doc.pdf](../attachments/doc.pdf "The plan")';
    expect(first(markdown).attrs?.['path']).toBe('../attachments/doc.pdf');
    expect(rewrite(markdown)).toBe(markdown);
  });
});

describe('a web link alone on its line', () => {
  for (const markdown of [
    '[Google](https://google.com)',
    '[a page](https://example.org/x.html)',
    '[the report](https://example.org/report.pdf)',
    '[Upload](https://github.com/user-attachments/files/1/log.txt)',
    '[Write to me](mailto:someone@example.com)',
    '[Site](www.example.com)'
  ]) {
    it(`stays a link: ${markdown}`, () => {
      const node = first(markdown);
      expect(node.type).toBe('paragraph');
      expect(node.content?.[0]?.marks?.[0]?.type).toBe('webLink');
      expect(rewrite(markdown)).toBe(markdown);
    });
  }

  it('leaves a file in the vault as a chip', () => {
    expect(first('[report.pdf](../attachments/report.pdf)').type).toBe('fileChip');
    expect(first('[report](docs/report.pdf)').type).toBe('fileChip');
  });
});

describe('a web picture', () => {
  for (const markdown of [
    '![badge](https://img.shields.io/badge/a-b.svg?style=flat)',
    '![photo](https://example.org/p.jpg#large)',
    '![chart](https://example.org/image.php?id=3)',
    '![logo](https://example.org/logo.png?v=2 "Logo")'
  ]) {
    it(`is read as a picture: ${markdown}`, () => {
      expect(first(markdown).type).toBe('image');
      expect(rewrite(markdown)).toBe(markdown);
    });
  }

  it('leaves a vault file that cannot be shown as a chip', () => {
    expect(first('![scan](../attachments/scan.heic)').type).toBe('fileChip');
  });
});
