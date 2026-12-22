import { describe, it, expect } from 'vitest';
import { externalUrlFor } from '../../src/main/platform/external-url';

describe('what a link may open outside Wrriter', () => {
  it.each(['https://example.com/a?b=1#c', 'http://example.com', 'mailto:someone@example.com'])('opens %s as written', (url) => {
    expect(externalUrlFor(url)).toBe(url);
  });

  it('keeps the words of a mail link, and never a file to attach', () => {
    expect(externalUrlFor('mailto:a@b.co?subject=Hi%20there&attach=C:/secret.txt&body=Yes&Attachment=x&%61ttach=y')).toBe(
      'mailto:a@b.co?subject=Hi%20there&body=Yes'
    );
  });

  it('leaves nothing that could end the address early', () => {
    expect(externalUrlFor('mailto:a@b.co" --run?subject=two words')).toBe('mailto:a@b.co%22%20--run?subject=two%20words');
  });

  it.each([
    'file:///C:/Windows/System32/calc.exe',
    'javascript:alert(1)',
    'ms-settings:network',
    'smb://server/share',
    'mailto:',
    'mailto:?attach=C:/secret.txt',
    'not an address'
  ])('opens nothing for %s', (url) => {
    expect(externalUrlFor(url)).toBeNull();
  });
});
