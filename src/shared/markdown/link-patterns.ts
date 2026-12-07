/**
 * The parts of a markdown link or image, [label](destination "title"), as regular expression
 * sources, so that every reader finds the same ends. Brackets in a label and parentheses in a
 * destination are part of it when they come in pairs.
 */

/** The text between [ and ]: pairs of brackets inside it, and \[ \], belong to it */
export const LINK_LABEL = String.raw`(?:\\.|\[(?:\\.|[^\[\]\\\n])*\]|[^\[\]\\\n])*`;

/** What is between ( and ), spaces allowed (older notes hold file names as they are) */
export const LINK_DESTINATION = String.raw`(?:\((?:[^()\n]|\([^()\n]*\))*\)|[^()\n])+`;

/** A web address: no spaces, and pairs of parentheses are part of it, two deep */
export const URL_DESTINATION = String.raw`(?:\((?:[^()\s]|\([^()\s]*\))*\)|[^()\s])+`;

export interface LinkDestination {
  readonly href: string;
  /** The title in quotes after the address, with its quotes; '' when there is none */
  readonly title: string;
}

/** Splits what is between the parentheses into the address and the title */
export function splitDestination(destination: string): LinkDestination {
  const trimmed = destination.trim();
  const match = trimmed.match(/^([\s\S]*?)[ \t]+("[^"]*"|'[^']*')$/);
  const href = match ? match[1]!.trim() : trimmed;
  return { href: href.replace(/^<([\s\S]*)>$/, '$1'), title: match ? match[2]! : '' };
}

const isBalanced = (text: string, open: string, close: string, depthAllowed: number): boolean => {
  let depth = 0;
  for (const c of text) {
    if (c === open) depth++;
    else if (c === close) depth--;
    if (depth < 0 || depth > depthAllowed) return false;
  }
  return depth === 0;
};

/** A label ready to be written between [ and ]: brackets that would end it early are escaped */
export function escapeLinkLabel(label: string): string {
  return isBalanced(label, '[', ']', 1) ? label : label.replace(/[[\]]/g, '\\$&');
}

export function unescapeLinkLabel(label: string): string {
  return label.replace(/\\([[\]])/g, '$1');
}

/**
 * An address ready to be written between ( and ): spaces, and parentheses that would end it
 * early, are percent-encoded. Addresses that are already encoded come through unchanged.
 */
export function safeDestination(href: string): string {
  // A space means a file name as it is, so a % that is not an escape is part of the name too
  const raw = /[ \t]/.test(href) ? href.replace(/%(?![0-9a-f]{2})/gi, '%25') : href;
  const spaced = raw.replace(/[ \t]/g, '%20').replace(/[\r\n]/g, '');
  return isBalanced(spaced, '(', ')', 2) ? spaced : spaced.replace(/\(/g, '%28').replace(/\)/g, '%29');
}
