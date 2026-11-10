import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { parseBrowserImageDrop, parseBrowserLinkDrop } from '../../src/shared/domain/drag-drop';

/**
 * What the code does with the drags that real browsers send. The payloads in tests/fixtures/browser-drags
 * were recorded from a real Chrome and a real Edge by scripts/capture-browser-drags.mjs (a real mouse
 * drag out of a web page onto a drop zone). Nothing here is typed by hand.
 */

interface Drag {
  types: string[];
  data: Record<string, string>;
}
interface Capture {
  browser: string;
  version: string;
  origin: string;
  richText: Drag;
  listText: Drag;
  link: Drag;
  image: Drag;
}

const dir = path.join(__dirname, '..', 'fixtures', 'browser-drags');
const captures: Capture[] = ['chrome', 'edge'].map((name) =>
  JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'))
);

const parts = (drag: Drag) =>
  [
    drag.data['text/html'] ?? '',
    drag.data['text/plain'] ?? '',
    drag.data['text/uri-list'] ?? '',
    drag.data['text/x-moz-url'] ?? ''
  ] as const;

describe.each(captures)('Real drags from $browser $version', (capture) => {
  it('was recorded from a real browser: the fixtures are not hand-made', () => {
    expect(capture.version).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
    expect(capture.richText.types).toContain('text/html');
  });

  it('keeps selected text that holds a link as text: it is not mistaken for a dragged link', () => {
    const [html, plain, uriList, moz] = parts(capture.richText);
    expect(html).toContain('<a href="');
    expect(parseBrowserLinkDrop(html, plain, uriList, moz)).toBeNull();
    expect(parseBrowserImageDrop(html, plain, uriList, moz)).toBeNull();
  });

  it('keeps a selected list as text', () => {
    const [html, plain, uriList, moz] = parts(capture.listText);
    expect(parseBrowserLinkDrop(html, plain, uriList, moz)).toBeNull();
    expect(parseBrowserImageDrop(html, plain, uriList, moz)).toBeNull();
  });

  it('reads a dragged link: the address and the text of the link as its title', () => {
    const [html, plain, uriList, moz] = parts(capture.link);
    expect(parseBrowserLinkDrop(html, plain, uriList, moz)).toEqual({
      url: `${capture.origin}/article`,
      title: 'Example Article Title'
    });
    expect(parseBrowserImageDrop(html, plain, uriList, moz)).toBeNull();
  });

  it('reads a dragged picture: its address and its alt text', () => {
    const [html, plain, uriList, moz] = parts(capture.image);
    expect(parseBrowserImageDrop(html, plain, uriList, moz)).toEqual({
      imageUrl: `${capture.origin}/picture.png`,
      altText: 'A tiny picture'
    });
  });
});
