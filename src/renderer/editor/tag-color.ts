import { cleanTag } from '../../shared/domain/tags';

export function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

/** One of five tag colours (c1 to c5), the same for a tag everywhere it is shown */
export function tagColorClass(tag: string): string {
  // Capitals don't make a different tag, so they don't change its colour either
  return `c${(hashString((cleanTag(tag) || tag).toLowerCase()) % 5) + 1}`;
}
