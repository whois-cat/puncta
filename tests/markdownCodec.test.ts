import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import {
  appendBookmarkTaskToMarkdown,
  clearCompletedTasks,
  countCompletedTasks,
  markdownToTiptap,
  parseAllSheetsBundle,
  resetCompletedTasks,
  serializeAllSheetsBundle,
  tiptapToMarkdown,
} from '../src/storage/markdownCodec';

describe('markdownCodec', () => {
  it('round-trips core Markdown blocks including tasks, quotes, dividers, and toggles', () => {
    const source = [
      '# Today',
      '',
      '- [ ] Buy coffee',
      '- [x] Ship Puncta',
      '',
      '> Stay calm and focused',
      '',
      '---',
      '',
      '<details open>',
      '<summary>AWS notes</summary>',
      '',
      'Check **IAM** roles and `eksctl`.',
      '</details>',
    ].join('\n');

    const doc = markdownToTiptap(source);
    const out = tiptapToMarkdown(doc);
    expect(out).toBe(source);
  });

  it('drops unsafe javascript: links and preserves balanced-paren URLs when parsing Markdown', () => {
    const doc = markdownToTiptap(
      'Click [evil](javascript:alert(1)) or [wiki](https://en.wikipedia.org/wiki/Dot_(symbol))'
    );
    const paragraph = doc.content?.[0];
    const evilNode = paragraph?.content?.find((n) => n.text === 'evil');
    expect(evilNode?.marks).toBeUndefined();
    const out = tiptapToMarkdown(doc);
    expect(out).not.toContain('javascript:');
    expect(out).toBe('Click evil or [wiki](https://en.wikipedia.org/wiki/Dot_(symbol))');
  });

  it('resets completed checkboxes while preserving fenced code blocks', () => {
    const input = [
      '- [x] Morning water',
      '- [X] English 20 min',
      '- [ ] Walk',
      '```md',
      '- [x] Example inside code fence stays untouched',
      '```',
    ].join('\n');

    const { markdown, resetCount } = resetCompletedTasks(input);
    expect(resetCount).toBe(2);
    expect(markdown).toContain('- [ ] Morning water');
    expect(markdown).toContain('- [ ] English 20 min');
    expect(markdown).toContain('- [x] Example inside code fence stays untouched');
  });

  it('safely appends a bookmark as a task and rejects unsafe URLs', () => {
    const next = appendBookmarkTaskToMarkdown(
      '# Today',
      'AWS [Console]',
      'https://console.aws.amazon.com/'
    );
    expect(next).toBe('# Today\n- [ ] [AWS \\[Console\\]](https://console.aws.amazon.com/)');

    expect(appendBookmarkTaskToMarkdown('# Today', 'Bad', 'javascript:alert(1)')).toBeNull();
  });

  it('counts and clears completed checkboxes while keeping fenced code intact', () => {
    const input = [
      '# Today',
      '',
      '- [x] Done task',
      '- [ ] Open task',
      '```md',
      '- [x] Keep code block sample',
      '```',
    ].join('\n');

    expect(countCompletedTasks(input)).toBe(1);
    const { markdown, removedCount } = clearCompletedTasks(input);
    expect(removedCount).toBe(1);
    expect(markdown).not.toContain('Done task');
    expect(markdown).toContain('- [ ] Open task');
    expect(markdown).toContain('- [x] Keep code block sample');
  });

  it('preserves nested task items and bullet indentation on round-trip', () => {
    const source = [
      '- [ ] Parent task',
      '  - [x] Child task',
      '    - [ ] Grandchild task',
      '  - Sub-bullet detail',
      '- [ ] Sibling task',
      '',
      '- Outer bullet',
      '  - Nested bullet',
      '    - Deep bullet',
    ].join('\n');

    const doc = markdownToTiptap(source);
    const out = tiptapToMarkdown(doc);
    expect(out).toBe(source);
  });

  it('escapes </summary> in details summary and unbalanced parens in serialized links', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'details',
          attrs: { open: false },
          content: [
            {
              type: 'detailsSummary',
              content: [{ type: 'text', text: 'Title </summary> injected' }],
            },
            {
              type: 'detailsContent',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    {
                      type: 'text',
                      text: 'Link',
                      marks: [
                        {
                          type: 'link',
                          attrs: { href: 'https://example.com/path)extra' },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const md = tiptapToMarkdown(doc);
    expect(md).toContain('<summary>Title &lt;/summary&gt; injected</summary>');
    expect(md).toContain('[Link](https://example.com/path%29extra)');

    // Round-trip restores summary text cleanly without double-escaping
    const reparsed = markdownToTiptap(md);
    const md2 = tiptapToMarkdown(reparsed);
    expect(md2).toBe(md);
  });

  it('round-trips multi-sheet Markdown bundles and supports legacy Sheet markers', () => {
    const notes = [
      { id: 'today', title: 'Today' },
      { id: 'ideas', title: 'Ideas' },
    ];
    const contents = {
      today: '# Today\n\n- [ ] Ship v1\n\n```md\n<!-- puncta-sheet: InsideCode -->\n```',
      ideas: '# Ideas\n\nKeep it minimal.',
    };

    const bundle = serializeAllSheetsBundle(notes, contents);
    expect(bundle).toContain('<!-- puncta-sheet: Today -->');
    expect(bundle).toContain('<!-- puncta-sheet: Ideas -->');

    const parsed = parseAllSheetsBundle(bundle);
    expect(parsed).toEqual([
      { title: 'Today', markdown: contents.today },
      { title: 'Ideas', markdown: contents.ideas },
    ]);

    const legacy = '<!-- Sheet: Daily -->\n\n- [ ] Water\n\n<!-- Sheet: Notes -->\n\nHello';
    expect(parseAllSheetsBundle(legacy)).toEqual([
      { title: 'Daily', markdown: '- [ ] Water' },
      { title: 'Notes', markdown: 'Hello' },
    ]);

    // Single sheet without markers returns empty array
    expect(parseAllSheetsBundle('# Plain Note\n\nJust text.')).toEqual([]);
  });

  it('caps block recursion depth at MAX_DEPTH to prevent stack overflow on hostile nesting', () => {
    // Deeply nested blockquotes (> > > ...)
    const deepQuote = `${'> '.repeat(200)}Deep quote text`;
    const quoteDoc = markdownToTiptap(deepQuote);
    expect(quoteDoc.type).toBe('doc');
    expect(JSON.stringify(quoteDoc)).toContain('Deep quote text');

    // Deeply nested <details> blocks
    const deepDetails = [
      ...Array.from({ length: 120 }, (_, i) => `<details>\n<summary>Level ${i}</summary>`),
      'Innermost content',
      ...Array.from({ length: 120 }, () => '</details>'),
    ].join('\n');
    const detailsDoc = markdownToTiptap(deepDetails);
    expect(detailsDoc.type).toBe('doc');
    expect(JSON.stringify(detailsDoc)).toContain('Innermost content');

    // Deeply nested indented bullet lists
    const deepList = Array.from({ length: 120 }, (_, i) => `${'  '.repeat(i)}- Item ${i}`).join('\n');
    const listDoc = markdownToTiptap(deepList);
    expect(listDoc.type).toBe('doc');
    expect(JSON.stringify(listDoc)).toContain('Item 119');
  });

  const paragraph = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
  const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
  const text = (value: string, ...marks: string[]): JSONContent =>
    marks.length > 0
      ? { type: 'text', text: value, marks: marks.map((type) => ({ type })) }
      : { type: 'text', text: value };
  const roundTrip = (source: JSONContent) => markdownToTiptap(tiptapToMarkdown(source));

  it.each([
    'C:\\Users\\new',
    '\\\\server\\share\\',
    '2*3*4 = 24',
    'array[0] and [label](not a link)',
    '`tick` ``two``',
    '~~not struck~~ ~ and ~~',
    'snake_case_name',
    '# not a heading',
    '- not a list',
    '1. not a list',
    '> not a quote',
    '---',
    '```',
    '</details>',
  ])('keeps typed text literally: %s', (value) => {
    const source = doc(paragraph(text(value)));
    expect(roundTrip(source)).toEqual(source);
  });

  it('reads backslashes saved by earlier versions without losing them', () => {
    expect(markdownToTiptap('C:\\Users\\new')).toEqual(doc(paragraph(text('C:\\Users\\new'))));
  });

  it('round-trips random mixes of marks and punctuation', () => {
    const alphabet = ['a', 'b ', '*', '**', '`', '~', '~~', '[', ']', '(', ')', '\\', '_', '#', 'ж', '🟡'];
    const markSets = [[], ['bold'], ['italic'], ['bold', 'italic'], ['strike'], ['bold', 'italic', 'strike'], ['code']];
    let seed = 7;
    const random = (max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * max);
    };
    const flatten = (node?: JSONContent) => {
      const runs: Array<[string, string]> = [];
      for (const child of node?.content ?? []) {
        const marks = (child.marks ?? []).map((m) => m.type).sort().join('+');
        const last = runs[runs.length - 1];
        if (last && last[1] === marks) last[0] += child.text;
        else runs.push([child.text ?? '', marks]);
      }
      return runs;
    };

    for (let n = 0; n < 3000; n += 1) {
      const nodes = Array.from({ length: 1 + random(4) }, (_, idx) => {
        const value = Array.from({ length: 1 + random(5) }, () => alphabet[random(alphabet.length)]);
        // Neighbouring nodes always differ in marks in a real document
        return text(`x${value.join('')}x`, ...markSets[(random(3) + idx * 3) % markSets.length]);
      });
      const source = doc(paragraph(...nodes));
      const result = roundTrip(source);
      expect(flatten(result.content?.[0]), tiptapToMarkdown(source)).toEqual(
        flatten(source.content?.[0])
      );
    }
  });

  it('keeps marks inside links and nested emphasis', () => {
    const bold = markdownToTiptap('[**site**](https://a.com/)').content?.[0].content?.[0];
    expect(bold?.text).toBe('site');
    expect(bold?.marks?.map((m) => m.type).sort()).toEqual(['bold', 'link']);
    expect(markdownToTiptap('***hey***')).toEqual(doc(paragraph(text('hey', 'bold', 'italic'))));
  });

  it('preserves code blocks with blank lines, nested fences, and inside lists', () => {
    const code = (value: string): JSONContent => ({
      type: 'codeBlock',
      attrs: {},
      content: [text(value)],
    });
    const source = doc(
      code('a\n\n\n\nb'),
      code('```js\n- [x] sample\n```'),
      {
        type: 'bulletList',
        content: [{ type: 'listItem', content: [paragraph(text('x')), code('a\n\n  b')] }],
      }
    );
    expect(roundTrip(source)).toEqual(source);
    expect(countCompletedTasks(tiptapToMarkdown(source))).toBe(0);
  });

  it('never loses or moves open subtasks when clearing completed tasks', () => {
    const input = [
      '- [ ] A',
      '- [x] Parent',
      '  - [ ] still open',
      '  - [x] done child',
      '- [x] Finished',
      '  - [x] also done',
      '  a note under it',
      '- [ ] B',
    ].join('\n');
    expect(clearCompletedTasks(input)).toEqual({
      markdown: '- [ ] A\n- [x] Parent\n  - [ ] still open\n- [ ] B',
      removedCount: 3,
    });
  });
});
