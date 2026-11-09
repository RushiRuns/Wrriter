import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
  type TipTapNodeJSON
} from '../../src/renderer/editor/markdown-converter';
import { CalloutNode } from '../../src/renderer/editor/extensions/callout';

/**
 * Regression tests for "Callouts: no icon, wrong colours, fold writes to disk".
 *
 * - The header icon was an empty span, so nothing showed and there was nothing to click.
 * - Only info, tip, warn and danger had colours, but the dropdown sets "warning".
 * - Folding a callout that had no marker wrote "-" into the note.
 * - The body was split into plain paragraphs, so lists and nested callouts were flattened.
 * - The type was lowercased when the note was read, so the written name changed.
 */

const css = readFileSync(join(__dirname, '../../src/renderer/styles/components.css'), 'utf-8');

type Spec = string | Record<string, unknown> | number | Spec[];

/** The DOM description the callout renders for a type, as the editor's schema would serialise it */
function render(type: string, folded = false): Spec[] {
  const render = (CalloutNode.config.renderHTML as any).bind({});
  return render({ node: { attrs: { type, title: '', folded, marker: null } }, HTMLAttributes: {} });
}

function find(spec: Spec, predicate: (s: Spec[]) => boolean): Spec[] | null {
  if (!Array.isArray(spec)) return null;
  if (predicate(spec)) return spec;
  for (const child of spec.slice(1)) {
    const hit = find(child as Spec, predicate);
    if (hit) return hit;
  }
  return null;
}

const iconOf = (type: string) =>
  find(render(type) as Spec, (s) => typeof s[0] === 'string' && s[0] === 'span' && (s[1] as any)?.class === 'ch-icon');

const classesOf = (type: string): string[] => {
  const root = render(type) as any[];
  return String(root[1].class).split(' ');
};

/** Only the drawing, not the label on the span around it */
const iconShapes = (type: string): string =>
  JSON.stringify((iconOf(type) as any[]).slice(2));

describe('The callout header shows an icon', () => {
  it.each(['info', 'tip', 'warning', 'danger', 'note', 'quote', 'Mystery'])('draws a picture for %s', (type) => {
    const icon = iconOf(type);

    expect(icon).toBeTruthy();
    const svg = (icon as any[]).slice(2).find((c) => Array.isArray(c) && String(c[0]).endsWith('svg'));
    expect(svg, 'the icon span holds a drawing').toBeTruthy();
    expect((svg as any[]).length).toBeGreaterThan(2); // the drawing has shapes in it
    expect((svg as any[])[1].viewBox).toBe('0 0 24 24');
  });

  it('uses the tip, warning and danger drawings from the UI reference, each different', () => {
    const shapes = new Set([iconShapes('info'), iconShapes('tip'), iconShapes('warning'), iconShapes('danger')]);

    expect(shapes.size).toBe(4);
  });

  it('gives warn and warning the same drawing', () => {
    expect(iconShapes('warn')).toBe(iconShapes('warning'));
  });

  it('gives a note, a quote and an unknown type the plain info drawing', () => {
    expect(iconShapes('note')).toBe(iconShapes('info'));
    expect(iconShapes('quote')).toBe(iconShapes('info'));
    expect(iconShapes('Mystery')).toBe(iconShapes('info'));
  });
});

describe('Every known callout type gets its colours', () => {
  const ruleFor = (cls: string) => new RegExp(`\\.co\\.${cls}\\s*\\{`).test(css);

  it.each([
    ['info', 'info'],
    ['tip', 'tip'],
    ['warning', 'warn'],
    ['warn', 'warn'],
    ['Warning', 'warn'],
    ['danger', 'danger'],
    ['INFO', 'info']
  ])('%s is drawn with the %s colours', (type, expected) => {
    const classes = classesOf(type);

    expect(classes).toContain(expected);
    expect(ruleFor(expected)).toBe(true);
  });

  it.each(['note', 'quote', 'Mystery'])('%s keeps the grey look (no colour class)', (type) => {
    const classes = classesOf(type);

    expect(classes).toEqual(['co']);
  });

  it('a type name can never fold the callout or pick up another style', () => {
    expect(classesOf('shut')).toEqual(['co']);
    expect(classesOf('fold-arrow')).toEqual(['co']);
  });

  it('adds the folded class only when folded', () => {
    const root = render('info', true) as any[];
    expect(String(root[1].class).split(' ')).toContain('shut');
  });
});

describe('Folding does not change the note on disk', () => {
  const fold = (node: TipTapNodeJSON | undefined, folded: boolean) => {
    node!.attrs = { ...node!.attrs, folded };
  };

  it('a callout with no marker saves the same text after it is folded', () => {
    const md = '> [!tip] Title\n> body\n';
    const doc = markdownToTipTapDoc(md);

    fold(doc.content[0], true);

    expect(tipTapDocToMarkdown(doc)).toBe(md);
  });

  it('a callout written with "-" keeps its "-" after it is opened', () => {
    const md = '> [!info]- Title\n> body\n';
    const doc = markdownToTipTapDoc(md);
    expect(doc.content[0]?.attrs?.['folded']).toBe(true);

    fold(doc.content[0], false);

    expect(tipTapDocToMarkdown(doc)).toBe(md);
  });

  it('a callout written with "+" keeps its "+" after it is folded', () => {
    const md = '> [!info]+ Title\n> body\n';
    const doc = markdownToTipTapDoc(md);
    expect(doc.content[0]?.attrs?.['folded']).toBe(false);

    fold(doc.content[0], true);

    expect(tipTapDocToMarkdown(doc)).toBe(md);
  });
});

describe('The callout keeps its type name as written', () => {
  it.each(['> [!NOTE] Title\n> body\n', '> [!Warning]- Title\n> body\n', '> [!My_Custom-type] Title\n> body\n'])(
    'round-trips %j',
    (md) => {
      const doc = markdownToTipTapDoc(md);

      expect(tipTapDocToMarkdown(doc)).toBe(md);
    }
  );

  it('keeps the original name in the node', () => {
    expect(markdownToTipTapDoc('> [!NOTE]\n> x\n').content[0]?.attrs?.['type']).toBe('NOTE');
  });
});

describe('Lists and nested callouts inside a callout are kept', () => {
  const kinds = (node: TipTapNodeJSON | undefined) => (node?.content ?? []).map((c) => c.type);

  it('a bullet list inside a callout is a list, not paragraph text', () => {
    const md = '> [!info] Title\n> Intro.\n>\n> - one\n> - two\n';
    const doc = markdownToTipTapDoc(md);

    expect(kinds(doc.content[0])).toEqual(['paragraph', 'bulletList']);
    expect(tipTapDocToMarkdown(doc)).toBe(md);
  });

  it('numbered and task lists inside a callout are kept', () => {
    const md = '> [!tip]\n> 1. first\n> 2. second\n>\n> - [ ] to do\n> - [x] done\n';
    const doc = markdownToTipTapDoc(md);

    expect(kinds(doc.content[0])).toEqual(['orderedList', 'taskList']);
    expect(tipTapDocToMarkdown(doc)).toBe(md);
  });

  it('a callout inside a callout is a callout with its own type and title', () => {
    const md = '> [!info] Outer\n> Outer text.\n>\n> > [!warning] Inner\n> > Inner text.\n';
    const doc = markdownToTipTapDoc(md);

    const outer = doc.content[0];
    expect(kinds(outer)).toEqual(['paragraph', 'callout']);
    expect(outer?.content?.[1]?.attrs).toMatchObject({ type: 'warning', title: 'Inner' });
    expect(tipTapDocToMarkdown(doc)).toBe(md);
  });

  it('a list inside a callout inside a callout is kept', () => {
    const md = '> [!info] A\n> > [!tip] B\n> > - x\n> > - y\n';
    const doc = markdownToTipTapDoc(md);

    const inner = doc.content[0]?.content?.[0];
    expect(inner?.type).toBe('callout');
    expect(kinds(inner)).toEqual(['bulletList']);
    expect(tipTapDocToMarkdown(doc)).toBe(md);
  });

  it('a callout with only a title still has one empty paragraph to type in', () => {
    const doc = markdownToTipTapDoc('> [!info] Just a title\n');

    expect(kinds(doc.content[0])).toEqual(['paragraph']);
  });

  it('text that looks like frontmatter at the top of a callout body is not dropped', () => {
    const doc = markdownToTipTapDoc('> [!info]\n> ---\n> key: value\n> ---\n');

    expect(JSON.stringify(doc)).toContain('key: value');
  });
});
