/**
 * The address to hand to Windows for a link in a note, or null when Wrriter opens nothing.
 * A web address goes to the browser and an email address to the mail app. No other kind of address
 * may start a program.
 */
export function externalUrlFor(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return url;
  return parsed.protocol === 'mailto:' ? mailUrl(parsed) : null;
}

/** What a mail link may fill in. Some mail programs read "attach=" and put a file from this computer into the draft */
const MAIL_FIELDS = new Set(['subject', 'body', 'cc', 'bcc']);

function mailUrl({ pathname, search }: URL): string | null {
  if (!/@|%40/.test(pathname)) return null;
  const fields = search
    .slice(1)
    .split('&')
    .filter((field) => MAIL_FIELDS.has(field.split('=')[0]!.toLowerCase()));
  const url = `mailto:${pathname}${fields.length > 0 ? `?${fields.join('&')}` : ''}`;
  // Nothing that could end the address early on the mail program's command line
  return url.replace(/[\s"<>\\^`{|}]/g, (c) => encodeURIComponent(c));
}
