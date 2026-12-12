/**
 * Web addresses written as they are, such as a pasted https://example.com. They show as links, and
 * the note's text is left exactly as typed. The editor and the markdown reader both use these rules,
 * and so does the Android app.
 */

/** Not in the middle of a word, an email address or a path */
export const BARE_URL_SOURCE = String.raw`(?<![A-Za-z0-9/@.\-])(?:[Hh][Tt][Tt][Pp][Ss]?:\/\/|[Ww][Ww][Ww]\.)[^\s<>"'\x60]+`;

/** Signs that end a sentence or close formatting, not an address */
const TRAILING = new Set(['?', '!', '.', ',', ':', ';', '*', '_', '~', "'", '"']);
const BRACKETS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

const isUnopened = (url: string, end: number, open: string, close: string): boolean => {
  let depth = 0;
  for (let i = 0; i < end; i++) {
    if (url[i] === open) depth++;
    else if (url[i] === close) depth--;
  }
  return depth < 0;
};

/** The address at the start of a match of BARE_URL_SOURCE; null when nothing follows the scheme yet */
export function trimBareUrl(match: string): string | null {
  let end = match.length;
  while (end > 0) {
    const last = match[end - 1] as string;
    const open = BRACKETS[last];
    if (!TRAILING.has(last) && !(open && isUnopened(match, end, open, last))) break;
    end--;
  }
  const url = match.slice(0, end);
  const rest = /^www\./i.test(url) ? url.slice(4) : url.slice(url.indexOf('://') + 3);
  return url.includes('.') || url.includes('://') ? (rest ? url : null) : null;
}

/** What a bare address points at: www.example.com is opened over https */
export const bareUrlHref = (url: string): string => (/^www\./i.test(url) ? `https://${url}` : url);

export interface BareUrl {
  readonly from: number;
  readonly to: number;
  readonly href: string;
}

export function findBareUrls(text: string): BareUrl[] {
  const pattern = new RegExp(BARE_URL_SOURCE, 'g');
  const found: BareUrl[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const url = trimBareUrl(match[0]);
    if (url) found.push({ from: match.index, to: match.index + url.length, href: bareUrlHref(url) });
  }
  return found;
}
