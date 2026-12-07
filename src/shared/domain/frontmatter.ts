export interface FrontmatterResult {
  readonly hasFrontmatter: boolean;
  readonly isBroken: boolean;
  /** An opening --- with no closing line: there is no properties block, the text is ordinary body text */
  readonly isUnclosed: boolean;
  readonly raw: string;
  readonly body: string;
  readonly tags: readonly string[];
  readonly tagsForm: 'flow' | 'list';
  readonly status: string | null;
  readonly created: string | null;
  readonly unownedKeys: ReadonlyMap<string, string>;
}

export interface FrontmatterUpdates {
  readonly tags?: readonly string[] | undefined;
  readonly status?: string | null | undefined;
  readonly created?: string | null | undefined;
}

/**
 * Formats a creation date timestamp in ISO-8601 (YYYY-MM-DDTHH:mm:ss).
 * Clean, standard, sorts chronologically in SQLite, portable across markdown tools.
 */
export function formatCreatedDate(d: Date | number = new Date()): string {
  const date = typeof d === 'number' ? new Date(d) : d;
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());
  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
}

const BOM = '﻿';

/** The text without a UTF-8 byte order mark at the start */
export function stripBom(text: string): string {
  return text.startsWith(BOM) ? text.slice(1) : text;
}

/**
 * Parses frontmatter block from note source.
 */
export function parseFrontmatter(rawSource: string): FrontmatterResult {
  // A byte order mark in front of the text is not part of the first line
  const source = stripBom(rawSource);
  if (!source.startsWith('---')) {
    return {
      hasFrontmatter: false,
      isBroken: false,
      isUnclosed: false,
      raw: '',
      body: source,
      tags: [],
      tagsForm: 'flow',
      status: null,
      created: null,
      unownedKeys: new Map()
    };
  }

  // Find closing --- line
  const lines = source.split(/\r?\n/);
  const firstLine = lines[0];
  if (firstLine !== '---') {
    return {
      hasFrontmatter: false,
      isBroken: false,
      isUnclosed: false,
      raw: '',
      body: source,
      tags: [],
      tagsForm: 'flow',
      status: null,
      created: null,
      unownedKeys: new Map()
    };
  }

  let closeIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i];
    if (l === '---' || l === '...') {
      closeIdx = i;
      break;
    }
  }

  if (closeIdx === -1) {
    // Unclosed frontmatter is treated as broken
    return {
      hasFrontmatter: true,
      isBroken: true,
      isUnclosed: true,
      raw: source,
      body: '',
      tags: [],
      tagsForm: 'flow',
      status: null,
      created: null,
      unownedKeys: new Map()
    };
  }

  const fmLines = lines.slice(1, closeIdx);
  const raw = lines.slice(0, closeIdx + 1).join('\n') + '\n';
  const body = lines.slice(closeIdx + 1).join('\n');

  // Parse fields
  let isBroken = false;
  let status: string | null = null;
  let created: string | null = null;
  let tags: string[] = [];
  let tagsForm: 'flow' | 'list' = 'flow';
  const unowned = new Map<string, string>();

  let i = 0;
  while (i < fmLines.length) {
    const line = fmLines[i];
    if (line === undefined) break;
    const trimmed = line.trim();

    // Skip empty lines and comments
    if (trimmed === '' || trimmed.startsWith('#')) {
      i++;
      continue;
    }

    // Check for broken syntax such as unclosed bracket or multiple colons without quotes
    if (trimmed.includes('[') && !trimmed.includes(']')) {
      isBroken = true;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) {
      isBroken = true;
      i++;
      continue;
    }

    const key = line.slice(0, colonIdx).trim();
    const valPart = line.slice(colonIdx + 1).trim();

    if (key === 'tags') {
      if (valPart.startsWith('[') && valPart.endsWith(']')) {
        tagsForm = 'flow';
        const inner = valPart.slice(1, -1).trim();
        if (inner.length > 0) {
          tags = inner
            .split(',')
            .map((t) => t.trim().replace(/^['"]|['"]$/g, ''))
            .filter((t) => t.length > 0);
        }
        i++;
      } else if (valPart === '') {
        // List form: read the following lines starting with - (indented, or flush left as
        // Obsidian writes them)
        tagsForm = 'list';
        i++;
        while (i < fmLines.length) {
          const nextLine = fmLines[i];
          if (nextLine === undefined) break;
          const match = nextLine.match(/^[ \t]*-[ \t]+(.*)$/);
          if (match && match[1]) {
            tags.push(match[1].trim().replace(/^['"]|['"]$/g, ''));
            i++;
          } else {
            break;
          }
        }
      } else {
        // Single tag or invalid flow
        tags = [valPart.replace(/^['"]|['"]$/g, '')];
        i++;
      }
    } else if (key === 'status') {
      status = valPart.replace(/^['"]|['"]$/g, '') || null;
      i++;
    } else if (key === 'created') {
      created = valPart.replace(/^['"]|['"]$/g, '') || null;
      i++;
    } else {
      // Unowned key: store value (multi-line or single-line)
      let val = valPart;
      i++;
      while (i < fmLines.length) {
        const nextLine = fmLines[i];
        if (nextLine === undefined) break;
        // Indented lines, and list items written flush left, belong to this key
        if (/^[ \t]+/.test(nextLine) || /^-[ \t]/.test(nextLine)) {
          val += '\n' + nextLine;
          i++;
        } else {
          break;
        }
      }
      unowned.set(key, val);
    }
  }

  if (isBroken) {
    return {
      hasFrontmatter: true,
      isBroken: true,
      isUnclosed: false,
      raw,
      body,
      tags: [],
      tagsForm,
      status: null,
      created: null,
      unownedKeys: unowned
    };
  }

  return {
    hasFrontmatter: true,
    isBroken: false,
    isUnclosed: false,
    raw,
    body,
    tags,
    tagsForm,
    status,
    created,
    unownedKeys: unowned
  };
}

/**
 * Surgically updates owned frontmatter keys while keeping all comments,
 * unowned keys, key order, and indentation 100% byte-for-byte identical.
 */
export function updateFrontmatter(source: string, updates: FrontmatterUpdates): string {
  // A byte order mark stays where it is: the properties are found after it and it is written back
  if (source.startsWith(BOM)) return BOM + updateFrontmatter(source.slice(1), updates);

  const parsed = parseFrontmatter(source);

  // If broken frontmatter, SCHEMA.md mandates: file is left untouched
  if (parsed.isBroken) {
    return source;
  }

  // A note that has no frontmatter yet uses the first line ending it already has
  const eol = /\r?\n/.exec(source)?.[0] ?? '\n';

  if (!parsed.hasFrontmatter) {
    // If no frontmatter and nothing to add, return source
    const hasAnyUpdate =
      (updates.tags && updates.tags.length > 0) ||
      (updates.status && updates.status.length > 0) ||
      (updates.created && updates.created.length > 0);

    if (!hasAnyUpdate) return source;

    const newLines: string[] = ['---'];
    if (updates.tags && updates.tags.length > 0) {
      newLines.push('tags:');
      for (const t of updates.tags) {
        newLines.push(`  - ${t}`);
      }
    }
    if (updates.status) {
      newLines.push(`status: ${updates.status}`);
    }
    if (updates.created) {
      newLines.push(`created: ${updates.created}`);
    }
    newLines.push('---');
    return newLines.join(eol) + eol + source;
  }

  // Update existing frontmatter lines. Each line keeps its own line ending, so a note with
  // mixed endings keeps them, and only the lines that change are touched.
  const lines = splitLinesKeepingEndings(source);
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i]!.text;
    if (l === '---' || l === '...') {
      closeIdx = i;
      break;
    }
  }

  if (closeIdx === -1) return source;

  const fmLines = lines.slice(1, closeIdx);
  const remainingLines = lines.slice(closeIdx);
  // A line added to the frontmatter ends like the opening --- line
  const newLineEol = lines[0]!.eol || eol;
  const makeLine = (text: string, lineEol: string = newLineEol): SourceLine => ({ text, eol: lineEol });

  // 1. Update status
  if (updates.status !== undefined) {
    let found = false;
    for (let i = 0; i < fmLines.length; i++) {
      const l = fmLines[i]!;
      if (l.text && /^[ \t]*status[ \t]*:/.test(l.text)) {
        found = true;
        if (updates.status === null) {
          fmLines.splice(i, 1);
        } else {
          fmLines[i] = makeLine(`status: ${updates.status}`, l.eol);
        }
        break;
      }
    }
    if (!found && updates.status !== null) {
      fmLines.push(makeLine(`status: ${updates.status}`));
    }
  }

  // 2. Update created
  if (updates.created !== undefined) {
    let found = false;
    for (let i = 0; i < fmLines.length; i++) {
      const l = fmLines[i]!;
      if (l.text && /^[ \t]*created[ \t]*:/.test(l.text)) {
        found = true;
        if (updates.created === null) {
          fmLines.splice(i, 1);
        } else {
          fmLines[i] = makeLine(`created: ${updates.created}`, l.eol);
        }
        break;
      }
    }
    if (!found && updates.created !== null) {
      fmLines.push(makeLine(`created: ${updates.created}`));
    }
  }

  // 3. Update tags
  if (updates.tags !== undefined) {
    let tagsIdx = -1;
    for (let i = 0; i < fmLines.length; i++) {
      if (/^[ \t]*tags[ \t]*:/.test(fmLines[i]!.text)) {
        tagsIdx = i;
        break;
      }
    }

    if (tagsIdx !== -1) {
      const tagsLine = fmLines[tagsIdx]!;
      const value = tagsLine.text.slice(tagsLine.text.indexOf(':') + 1).trim();

      if (value !== '') {
        // Flow form (tags: [a, b]) or a single value (tags: foo): one line, written as
        // tags: [a, b]. A single value must not get list items under it; that is invalid YAML.
        fmLines[tagsIdx] = makeLine(`tags: [${updates.tags.join(', ')}]`, tagsLine.eol);
      } else {
        // List form: replace the existing items, indented or flush left, keeping their style
        let endListIdx = tagsIdx + 1;
        while (endListIdx < fmLines.length && /^[ \t]*-[ \t]+/.test(fmLines[endListIdx]!.text)) {
          endListIdx++;
        }
        const firstItem = endListIdx > tagsIdx + 1 ? fmLines[tagsIdx + 1]!.text : '';
        const indent = firstItem ? /^[ \t]*/.exec(firstItem)![0] : '  ';
        const newTagLines = updates.tags.map((t) => makeLine(`${indent}- ${t}`, tagsLine.eol));
        fmLines.splice(tagsIdx + 1, endListIdx - (tagsIdx + 1), ...newTagLines);
      }
    } else if (updates.tags.length > 0) {
      // Tags not present: insert list tags (SCHEMA.md: A new key uses the list form)
      fmLines.push(makeLine('tags:'));
      for (const t of updates.tags) {
        fmLines.push(makeLine(`  - ${t}`));
      }
    }
  }

  return [lines[0]!, ...fmLines, ...remainingLines].map((l) => l.text + l.eol).join('');
}

interface SourceLine {
  readonly text: string;
  /** The line ending that follows this line ('' for the last line of the text) */
  readonly eol: string;
}

/** Splits text into lines and remembers the exact line ending after each, so it can be rebuilt byte for byte. */
function splitLinesKeepingEndings(source: string): SourceLine[] {
  const result: SourceLine[] = [];
  const lineEnd = /\r?\n/g;
  let start = 0;
  let match: RegExpExecArray | null;
  while ((match = lineEnd.exec(source))) {
    result.push({ text: source.slice(start, match.index), eol: match[0] });
    start = match.index + match[0].length;
  }
  result.push({ text: source.slice(start), eol: '' });
  return result;
}
