import { describe, it, expect } from 'vitest';
import { findInlineTags, noteTags, rewriteInlineTags } from '../../src/shared/domain/inline-tags';
import { planTagDelete, planTagRename } from '../../src/shared/domain/job-plans';

/** The Android app has the same cases (InlineTagsTest.kt), so both read a note alike */

const tags = (text: string) => findInlineTags(text).map((t) => t.tag);

describe('tags typed in the text', () => {
  it('are found at the start of a line, after a space and after a bracket', () => {
    expect(tags('#one and #two/three (#four) end #five.')).toEqual(['one', 'two/three', 'four', 'five']);
    expect(tags('## Heading with #six')).toEqual(['six']);
    expect(tags('हिन्दी #काम')).toEqual(['काम']);
  });

  it('need a letter and a space before them', () => {
    expect(tags('issue #12, site.com/#top, a#b, \\#no, # heading, #//')).toEqual([]);
  });

  it('are not read from code, comments, links or the properties block', () => {
    const text = [
      '---',
      'colour: " #front"',
      '---',
      '`#code` and ``a ` #more``',
      '<!-- #comment -->',
      '```',
      '#fenced',
      '```',
      '- ```',
      '  #in-list',
      '  ```',
      '[[Note #wiki]] [a #label](#anchor) $$ #math $$',
      '#yes'
    ].join('\r\n');
    expect(tags(text)).toEqual(['label', 'yes']);
  });

  it('join the listed tags without repeats', () => {
    expect(noteTags('---\ntags: [Work]\n---\n#work #home #Home\n')).toEqual(['Work', 'home']);
  });

  it('can be renamed or lose their #', () => {
    expect(rewriteInlineTags('#a #b', (t) => (t === 'a' ? null : 'c'))).toBe('a #c');
  });

  it('are renamed and removed together with the listed ones, keeping every other byte', () => {
    const note = '---\r\ntags: [work, home]\r\n---\r\nAsk about #work/plan and #work.\r\n';
    expect(planTagRename(note, { oldTag: 'work', newTag: 'office' }).newText).toBe(
      '---\r\ntags: [office, home]\r\n---\r\nAsk about #office/plan and #office.\r\n'
    );
    expect(planTagDelete(note, { tag: 'work' }).newText).toBe(
      '---\r\ntags: [home]\r\n---\r\nAsk about work/plan and work.\r\n'
    );
    expect(planTagDelete(note, { tag: 'none' }).changed).toBe(false);
  });
});
