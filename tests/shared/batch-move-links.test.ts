import { describe, expect, it } from 'vitest';
import { planBatchMoveLinks, type BatchMove } from '../../src/shared/domain/job-plans';

const moves: BatchMove[] = [
  { from: 'One.md', to: 'Done/One.md' },
  { from: 'Work/Two.md', to: 'Done/Two.md' }
];

describe('links when several notes move at once', () => {
  it('follows the moved notes from a note that stays', () => {
    const text = 'A [[Work/Two|2]] and [two](Work/Two.md#top) and ![p](pics/a.png)\r\n';
    expect(planBatchMoveLinks(text, moves, 'Keep.md').newText).toBe(
      'A [[Done/Two|2]] and [two](Done/Two.md#top) and ![p](pics/a.png)\r\n'
    );
  });

  it('rebases the links of a moved note from where it was', () => {
    const text = '![p](../pics/a.png) [one](../One.md)';
    expect(planBatchMoveLinks(text, moves, 'Done/Two.md').newText).toBe('![p](../pics/a.png) [one](One.md)');
  });

  it('gives a plain link the number only when it meant the note that got it', () => {
    const numbered: BatchMove[] = [
      { from: 'B/x.md', to: 'C/x 2.md', sameNameNotes: [{ path: 'A/x.md', modified: 1 }], modified: 2 }
    ];
    expect(planBatchMoveLinks('[[x]]', numbered, 'B/near.md').newText).toBe('[[x 2]]');
    expect(planBatchMoveLinks('[[x]]', numbered, 'A/near.md').changed).toBe(false);
  });

  it('leaves code and unrelated text exactly as written', () => {
    const text = '`[[Work/Two]]`\n\n```\n[one](One.md)\n```\n[[Other]]';
    expect(planBatchMoveLinks(text, moves, 'Keep.md')).toEqual({ changed: false, newText: text });
  });
});
