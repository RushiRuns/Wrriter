import { describe, it, expect } from 'vitest';
import { parseFrontmatter, updateFrontmatter } from '../../src/shared/domain/frontmatter';

/**
 * Regression tests for "Frontmatter handling breaks on common tag forms":
 * - Obsidian writes list items flush left (`tags:` then `- a`); that was read as broken.
 * - A single value (`tags: foo`) was treated as a list, so adding a tag made invalid YAML.
 * - Line endings were changed to one style for the whole file on rewrite.
 */

describe('Unindented list items (the form Obsidian writes)', () => {
  const source = '---\ntags:\n- alpha\n- beta\nstatus: draft\n---\n# Title\n';

  it('reads the tags and the keys after them, and is not broken', () => {
    const fm = parseFrontmatter(source);

    expect(fm.isBroken).toBe(false);
    expect(fm.tags).toEqual(['alpha', 'beta']);
    expect(fm.status).toBe('draft');
  });

  it('still reads the indented form', () => {
    const fm = parseFrontmatter('---\ntags:\n  - alpha\n  - beta\nstatus: draft\n---\n');
    expect(fm.isBroken).toBe(false);
    expect(fm.tags).toEqual(['alpha', 'beta']);
  });

  it('adds a tag and keeps the flush-left style and every other line', () => {
    const out = updateFrontmatter(source, { tags: ['alpha', 'beta', 'gamma'] });

    expect(out).toBe('---\ntags:\n- alpha\n- beta\n- gamma\nstatus: draft\n---\n# Title\n');
    expect(parseFrontmatter(out).tags).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('removing tags leaves no stray list items behind', () => {
    const out = updateFrontmatter(source, { tags: [] });

    expect(out).not.toContain('- alpha');
    expect(out).not.toContain('- beta');
    expect(parseFrontmatter(out).isBroken).toBe(false);
    expect(parseFrontmatter(out).status).toBe('draft');
  });

  it('an unindented list under another key is kept, not read as broken', () => {
    const withAliases = '---\naliases:\n- one\n- two\ntags: [x]\n---\nbody\n';
    const fm = parseFrontmatter(withAliases);

    expect(fm.isBroken).toBe(false);
    expect(fm.tags).toEqual(['x']);
    expect(updateFrontmatter(withAliases, { status: 'done' })).toBe(
      '---\naliases:\n- one\n- two\ntags: [x]\nstatus: done\n---\nbody\n'
    );
  });
});

describe('A single value for tags (tags: foo)', () => {
  it('adding a tag gives valid YAML that holds both tags', () => {
    const out = updateFrontmatter('---\ntags: foo\nstatus: draft\n---\nbody\n', { tags: ['foo', 'x'] });

    expect(out).toBe('---\ntags: [foo, x]\nstatus: draft\n---\nbody\n');
    const fm = parseFrontmatter(out);
    expect(fm.isBroken).toBe(false);
    expect(fm.tags).toEqual(['foo', 'x']);
    // no stray list item under the old line
    expect(out).not.toMatch(/^\s+- /m);
  });

  it('works for a quoted single value and for removing the tag', () => {
    expect(updateFrontmatter('---\ntags: "foo"\n---\n', { tags: ['foo', 'x'] })).toBe('---\ntags: [foo, x]\n---\n');
    expect(updateFrontmatter('---\ntags: foo\n---\n', { tags: [] })).toBe('---\ntags: []\n---\n');
  });

  it('the list and flow forms keep their style', () => {
    expect(updateFrontmatter('---\ntags: [a]\n---\n', { tags: ['a', 'b'] })).toBe('---\ntags: [a, b]\n---\n');
    expect(updateFrontmatter('---\ntags:\n  - a\n---\n', { tags: ['a', 'b'] })).toBe('---\ntags:\n  - a\n  - b\n---\n');
  });
});

describe('Line endings are kept as they are', () => {
  it('a file with mixed endings keeps each line ending except the line that changed', () => {
    const source = '---\r\nstatus: a\r\ntags: [x]\nauthor: me\r\n---\r\nbody\n';

    const out = updateFrontmatter(source, { status: 'b' });

    expect(out).toBe('---\r\nstatus: b\r\ntags: [x]\nauthor: me\r\n---\r\nbody\n');
  });

  it('a new line takes the ending of the opening --- line', () => {
    expect(updateFrontmatter('---\r\ntags: [x]\r\n---\r\nbody\r\n', { status: 'new' })).toBe(
      '---\r\ntags: [x]\r\nstatus: new\r\n---\r\nbody\r\n'
    );
    expect(updateFrontmatter('---\ntags: [x]\n---\nbody\n', { status: 'new' })).toBe(
      '---\ntags: [x]\nstatus: new\n---\nbody\n'
    );
  });

  it('a mixed file keeps its body endings when tags change', () => {
    const source = '---\ntags:\r\n  - a\r\n---\nline one\r\nline two\n';
    const out = updateFrontmatter(source, { tags: ['a', 'b'] });

    expect(out.endsWith('---\nline one\r\nline two\n')).toBe(true);
    expect(out).toContain('  - b');
  });

  it('adding frontmatter to a CRLF note uses CRLF', () => {
    expect(updateFrontmatter('# Title\r\nbody\r\n', { status: 'new' })).toBe(
      '---\r\nstatus: new\r\n---\r\n# Title\r\nbody\r\n'
    );
  });
});
