import type { JSONContent } from '@tiptap/core';
import type { ParsedSheetEntry } from '../types';
import { escapeMarkdownLabel, sanitizeUrl } from '../utils/urlGuard';

function encodeUnbalancedParens(url: string): string {
  const chars = [...url];
  const openStack: number[] = [];
  const unbalancedClose = new Set<number>();

  for (let idx = 0; idx < chars.length; idx += 1) {
    if (chars[idx] === '(') {
      openStack.push(idx);
    } else if (chars[idx] === ')') {
      if (openStack.length > 0) {
        openStack.pop();
      } else {
        unbalancedClose.add(idx);
      }
    }
  }

  if (openStack.length === 0 && unbalancedClose.size === 0) {
    return url;
  }

  const unbalancedOpen = new Set(openStack);
  return chars
    .map((ch, idx) => {
      if (unbalancedOpen.has(idx)) return '%28';
      if (unbalancedClose.has(idx)) return '%29';
      return ch;
    })
    .join('');
}

function getLeadingIndent(line: string): number {
  let indent = 0;
  for (let idx = 0; idx < line.length; idx += 1) {
    if (line[idx] === ' ') indent += 1;
    else if (line[idx] === '\t') indent += 2;
    else break;
  }
  return indent;
}

function dedentLines(lines: string[]): string[] {
  const nonEmpty = lines.filter((l) => l.trim() !== '');
  if (nonEmpty.length === 0) return [];
  const minIndent = Math.min(...nonEmpty.map(getLeadingIndent));
  return lines.map((l) => {
    let remaining = minIndent;
    let idx = 0;
    while (idx < l.length && remaining > 0) {
      if (l[idx] === ' ') {
        remaining -= 1;
        idx += 1;
      } else if (l[idx] === '\t') {
        remaining = Math.max(0, remaining - 2);
        idx += 1;
      } else {
        break;
      }
    }
    return l.slice(idx);
  });
}

// ---------------------------------------------------------------------------
// Markdown -> TipTap JSONContent (strict node whitelist, zero raw HTML XSS)
// ---------------------------------------------------------------------------

type InlineMark = { type: string; attrs?: Record<string, unknown> };

const ESCAPABLE_RE = /[!-/:-@[-`{-~]/;

/** Finds the next unescaped occurrence of a delimiter. */
function findUnescaped(text: string, token: string, from: number): number {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === '\\') {
      i += 1;
      continue;
    }
    if (text.startsWith(token, i)) return i;
  }
  return -1;
}

const EMPHASIS_DELIMITERS: ReadonlyArray<{ token: string; types: string[] }> = [
  { token: '***', types: ['bold', 'italic'] },
  { token: '**', types: ['bold'] },
  { token: '~~', types: ['strike'] },
  { token: '*', types: ['italic'] },
];

function parseInlineMarks(text: string, marks: InlineMark[] = []): JSONContent[] {
  if (!text) return [];
  const nodes: JSONContent[] = [];
  let i = 0;

  const pushText = (str: string, nodeMarks: InlineMark[]) => {
    if (!str) return;
    nodes.push(
      nodeMarks.length > 0
        ? { type: 'text', text: str, marks: nodeMarks }
        : { type: 'text', text: str }
    );
  };

  let plainBuf = '';
  const flushPlain = () => {
    pushText(plainBuf, marks);
    plainBuf = '';
  };

  while (i < text.length) {
    // Only punctuation can be escaped, so "C:\Users" keeps its backslash
    if (text[i] === '\\' && i + 1 < text.length && ESCAPABLE_RE.test(text[i + 1])) {
      plainBuf += text[i + 1];
      i += 2;
      continue;
    }

    // Inline code: `code` or ``co`de`` (closing run must match the opening run)
    if (text[i] === '`') {
      const run = /^`+/.exec(text.slice(i))![0];
      const closing = new RegExp(`(?<!\`)${run}(?!\`)`).exec(text.slice(i + run.length));
      if (closing && closing.index > 0) {
        let code = text.slice(i + run.length, i + run.length + closing.index);
        if (/^ .* $/.test(code) && code.trim()) code = code.slice(1, -1);
        flushPlain();
        // The editor's code mark excludes all others; a link is worth more than code styling
        pushText(code, marks.some((m) => m.type === 'link') ? marks : [{ type: 'code' }]);
        i += run.length * 2 + closing.index;
        continue;
      }
      plainBuf += run;
      i += run.length;
      continue;
    }

    // Link: [label](url)
    if (text[i] === '[') {
      const closeBracket = findUnescaped(text, ']', i + 1);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        let closeParen = -1;
        let parenDepth = 1;
        for (let j = closeBracket + 2; j < text.length; j += 1) {
          if (text[j] === '(') parenDepth += 1;
          else if (text[j] === ')') {
            parenDepth -= 1;
            if (parenDepth === 0) {
              closeParen = j;
              break;
            }
          }
        }
        if (closeParen !== -1) {
          const rawLabel = text.slice(i + 1, closeBracket);
          const safe = sanitizeUrl(text.slice(closeBracket + 2, closeParen).trim());
          if (rawLabel) {
            flushPlain();
            // Unsafe URL schemes (e.g. javascript:, data:) degrade to inert plain text
            const linkMarks: InlineMark[] = safe
              ? [
                  ...marks.filter((m) => m.type !== 'link'),
                  {
                    type: 'link',
                    attrs: {
                      href: safe,
                      target: '_blank',
                      rel: 'noopener noreferrer nofollow',
                    },
                  },
                ]
              : marks;
            nodes.push(...parseInlineMarks(rawLabel, linkMarks));
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // Emphasis: ***both***, **bold**, ~~strike~~, *italic*
    const emphasis = EMPHASIS_DELIMITERS.find(({ token }) => {
      if (!text.startsWith(token, i)) return false;
      return findUnescaped(text, token, i + token.length) > i + token.length;
    });
    if (emphasis) {
      const { token, types } = emphasis;
      const end = findUnescaped(text, token, i + token.length);
      const added = types
        .filter((type) => !marks.some((m) => m.type === type))
        .map((type) => ({ type }));
      flushPlain();
      nodes.push(...parseInlineMarks(text.slice(i + token.length, end), [...marks, ...added]));
      i = end + token.length;
      continue;
    }

    plainBuf += text[i];
    i += 1;
  }

  flushPlain();
  return nodes;
}

function paragraphNode(text: string): JSONContent {
  const content = parseInlineMarks(text);
  return content.length > 0 ? { type: 'paragraph', content } : { type: 'paragraph' };
}

const MAX_DEPTH = 32;
const FENCE_OPEN_RE = /^(`{3,})([a-zA-Z0-9_-]*)\s*$/;

/** Returns a line-by-line predicate that is true for fence markers and everything between them. */
function createFenceTracker(): (line: string) => boolean {
  let openLength = 0;
  return (line) => {
    const fence = FENCE_OPEN_RE.exec(line.trim());
    if (openLength === 0) {
      if (!fence) return false;
      openLength = fence[1].length;
      return true;
    }
    if (fence && !fence[2] && fence[1].length >= openLength) openLength = 0;
    return true;
  };
}

/** Collects the indented lines that belong to a list item, including blank lines between them. */
function collectChildLines(lines: string[], start: number): { childLines: string[]; next: number } {
  let next = start;
  for (let i = start; i < lines.length; i += 1) {
    if (lines[i].trim() === '') continue;
    if (getLeadingIndent(lines[i]) === 0) break;
    next = i + 1;
  }
  return { childLines: lines.slice(start, next), next };
}

function parseBlockLines(lines: string[], depth: number = 0): JSONContent[] {
  if (depth >= MAX_DEPTH) {
    return lines.filter((l) => l.trim() !== '').map((l) => paragraphNode(l));
  }

  const blocks: JSONContent[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Blank line -> skip between blocks (preserve empty doc handled at top level)
    if (trimmed === '') {
      i += 1;
      continue;
    }

    // Fenced code block ```lang
    const fenceMatch = FENCE_OPEN_RE.exec(trimmed);
    if (fenceMatch) {
      const lang = fenceMatch[2] || null;
      const closingFence = new RegExp(`^\`{${fenceMatch[1].length},}\\s*$`);
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !closingFence.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence
      const codeText = codeLines.join('\n');
      blocks.push({
        type: 'codeBlock',
        attrs: lang ? { language: lang } : {},
        content: codeText ? [{ type: 'text', text: codeText }] : [],
      });
      continue;
    }

    // Details / Toggle block:
    // <details> (or <details open>)
    // <summary>Title</summary>
    // ...body...
    // </details>
    if (/^<details(\s+open)?>\s*$/i.test(trimmed)) {
      const isOpen = /\bopen\b/i.test(trimmed);
      i += 1;
      let summaryText = '';
      if (i < lines.length) {
        const sumMatch = /^<summary>(.*)<\/summary>\s*$/i.exec(lines[i].trim());
        if (sumMatch) {
          summaryText = sumMatch[1].replace(/&lt;\/summary&gt;/gi, '</summary>');
          i += 1;
        }
      }
      const innerLines: string[] = [];
      let nesting = 1;
      while (i < lines.length && nesting > 0) {
        const cur = lines[i].trim();
        if (/^<details(\s+open)?>\s*$/i.test(cur)) nesting += 1;
        else if (/^<\/details>\s*$/i.test(cur)) {
          nesting -= 1;
          if (nesting === 0) {
            i += 1;
            break;
          }
        }
        innerLines.push(lines[i]);
        i += 1;
      }
      const bodyBlocks = parseBlockLines(innerLines, depth + 1);
      blocks.push({
        type: 'details',
        attrs: { open: isOpen },
        content: [
          {
            type: 'detailsSummary',
            content: summaryText ? parseInlineMarks(summaryText) : [],
          },
          {
            type: 'detailsContent',
            content: bodyBlocks.length > 0 ? bodyBlocks : [{ type: 'paragraph' }],
          },
        ],
      });
      continue;
    }

    // Horizontal rule
    if (/^(---|\*\*\*|___)\s*$/.test(trimmed)) {
      blocks.push({ type: 'horizontalRule' });
      i += 1;
      continue;
    }

    // Heading (# .. ###)
    const headingMatch = /^(#{1,3})\s+(.*)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = parseInlineMarks(headingMatch[2]);
      blocks.push({
        type: 'heading',
        attrs: { level },
        content: content.length > 0 ? content : [],
      });
      i += 1;
      continue;
    }

    // Blockquote (> ...)
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      const quoteBlocks = parseBlockLines(quoteLines, depth + 1);
      blocks.push({
        type: 'blockquote',
        content: quoteBlocks.length > 0 ? quoteBlocks : [{ type: 'paragraph' }],
      });
      continue;
    }

    // Task list (- [ ] ... or - [x] ...)
    if (/^[-*]\s+\[[ xX]\](\s+.*)?$/.test(line)) {
      const items: JSONContent[] = [];
      while (i < lines.length && /^[-*]\s+\[[ xX]\](\s+.*)?$/.test(lines[i])) {
        const m = /^[-*]\s+\[([ xX])\](?:\s+(.*))?$/.exec(lines[i]);
        const checked = Boolean(m && m[1].toLowerCase() === 'x');
        const body = m?.[2] ?? '';
        i += 1;

        const { childLines, next } = collectChildLines(lines, i);
        i = next;

        const nestedBlocks =
          childLines.length > 0 ? parseBlockLines(dedentLines(childLines), depth + 1) : [];
        items.push({
          type: 'taskItem',
          attrs: { checked },
          content: [paragraphNode(body), ...nestedBlocks],
        });
      }
      blocks.push({ type: 'taskList', content: items });
      continue;
    }

    // Bullet list (- ... or * ...)
    if (/^[-*]\s+/.test(line)) {
      const items: JSONContent[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i]) && !/^[-*]\s+\[[ xX]\]/.test(lines[i])) {
        const body = lineMatchesBullet(lines[i]);
        i += 1;

        const { childLines, next } = collectChildLines(lines, i);
        i = next;

        const nestedBlocks =
          childLines.length > 0 ? parseBlockLines(dedentLines(childLines), depth + 1) : [];
        items.push({
          type: 'listItem',
          content: [paragraphNode(body), ...nestedBlocks],
        });
      }
      blocks.push({ type: 'bulletList', content: items });
      continue;
    }

    // Ordered list (1. ...)
    if (/^\d+\.\s+/.test(line)) {
      const items: JSONContent[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        const body = lines[i].replace(/^\d+\.\s+/, '');
        i += 1;

        const { childLines, next } = collectChildLines(lines, i);
        i = next;

        const nestedBlocks =
          childLines.length > 0 ? parseBlockLines(dedentLines(childLines), depth + 1) : [];
        items.push({
          type: 'listItem',
          content: [paragraphNode(body), ...nestedBlocks],
        });
      }
      blocks.push({ type: 'orderedList', content: items });
      continue;
    }

    // Default: paragraph
    blocks.push(paragraphNode(line));
    i += 1;
  }

  return blocks;
}

function lineMatchesBullet(line: string): string {
  return line.replace(/^[-*]\s+/, '');
}

export function markdownToTiptap(markdown: string): JSONContent {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks = parseBlockLines(lines);
  return {
    type: 'doc',
    content: blocks.length > 0 ? blocks : [{ type: 'paragraph' }],
  };
}

// ---------------------------------------------------------------------------
// TipTap JSONContent -> Clean Markdown
// ---------------------------------------------------------------------------

/** Escapes inline syntax. A backslash only needs it when it would otherwise escape something. */
function escapeInlineText(text: string): string {
  return text
    .replace(/\\(?=[!-/:-@[-`{-~]|$)/g, '\\\\')
    .replace(/[*`[\]]/g, '\\$&')
    .replace(/~(?=~|$)|(?<=~)~/g, '\\~');
}

/** Keeps a paragraph line from being read back as a heading, list, quote, fence, or toggle. */
function escapeBlockStart(line: string): string {
  return line
    .replace(/^[ \t]+/, (indent) => '\u00a0'.repeat(indent.length))
    .replace(/^(\d+)(?=\.\s)/, '$1\\')
    .replace(/^(?=#{1,3}\s|>|-\s|-$|---\s*$|___\s*$|<\/?details|<summary|<!--)/i, '\\');
}

function serializeParagraph(nodes?: JSONContent[]): string {
  return serializeInline(nodes).split('\n').map(escapeBlockStart).join('\n');
}

function serializeInlineCode(text: string): string {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longestRun + 1);
  const pad = /^`|`$|^ .* $/.test(text) ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

function serializeInline(nodes?: JSONContent[]): string {
  if (!nodes || nodes.length === 0) return '';
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return '\n';
      if (node.type !== 'text') return '';
      let text = node.text ?? '';
      const marks = node.marks ?? [];

      const linkMark = marks.find((m) => m.type === 'link');
      const hasCode = marks.some((m) => m.type === 'code');
      const hasBold = marks.some((m) => m.type === 'bold');
      const hasItalic = marks.some((m) => m.type === 'italic');
      const hasStrike = marks.some((m) => m.type === 'strike');

      if (hasCode) {
        text = serializeInlineCode(text);
      } else {
        text = escapeInlineText(text);
        if (hasBold) text = `**${text}**`;
        if (hasItalic) text = `*${text}*`;
        if (hasStrike) text = `~~${text}~~`;
      }

      if (linkMark && typeof linkMark.attrs?.href === 'string') {
        const safeHref = sanitizeUrl(linkMark.attrs.href);
        if (safeHref) {
          text = `[${text}](${encodeUnbalancedParens(safeHref)})`;
        }
      }

      return text;
    })
    .join('');
}

function indentBlock(text: string, spaces: string = '  '): string {
  return text
    .split('\n')
    .map((line) => (line ? `${spaces}${line}` : ''))
    .join('\n');
}

function serializeListItem(prefix: string, children?: JSONContent[]): string {
  if (!children || children.length === 0) {
    return prefix.trimEnd();
  }

  const [first, ...rest] = children;
  const lines: string[] = [];

  if (first.type === 'paragraph') {
    const firstText = serializeParagraph(first.content);
    const firstLines = firstText.split('\n');
    lines.push(`${prefix}${firstLines[0] ?? ''}`.trimEnd());
    for (let idx = 1; idx < firstLines.length; idx += 1) {
      lines.push(firstLines[idx] ? `  ${firstLines[idx]}` : '');
    }
  } else {
    const renderedFirst = serializeBlocks([first]);
    const split = renderedFirst.split('\n');
    lines.push(`${prefix}${split[0] ?? ''}`.trimEnd());
    for (let idx = 1; idx < split.length; idx += 1) {
      lines.push(split[idx] ? `  ${split[idx]}` : '');
    }
  }

  for (const child of rest) {
    const renderedChild = serializeBlocks([child]);
    if (renderedChild) {
      lines.push(indentBlock(renderedChild, '  '));
    }
  }

  return lines.join('\n');
}

function serializeBlocks(nodes?: JSONContent[]): string {
  if (!nodes || nodes.length === 0) return '';
  const rendered: string[] = [];

  for (const node of nodes) {
    switch (node.type) {
      case 'heading': {
        const level = Math.min(3, Math.max(1, Number(node.attrs?.level ?? 1)));
        rendered.push(`${'#'.repeat(level)} ${serializeInline(node.content)}`);
        break;
      }
      case 'paragraph': {
        rendered.push(serializeParagraph(node.content));
        break;
      }
      case 'horizontalRule': {
        rendered.push('---');
        break;
      }
      case 'codeBlock': {
        const lang = typeof node.attrs?.language === 'string' ? node.attrs.language : '';
        const text = (node.content ?? []).map((n) => n.text ?? '').join('');
        const longestRun = Math.max(2, ...(text.match(/`{3,}/g) ?? []).map((run) => run.length));
        const fence = '`'.repeat(longestRun + 1);
        rendered.push(`${fence}${lang}\n${text}\n${fence}`);
        break;
      }
      case 'blockquote': {
        const inner = serializeBlocks(node.content);
        const quoted = inner
          .split('\n')
          .map((l) => (l ? `> ${l}` : '>'))
          .join('\n');
        rendered.push(quoted);
        break;
      }
      case 'taskList': {
        const lines = (node.content ?? []).map((item) => {
          const checked = Boolean(item.attrs?.checked);
          return serializeListItem(`- [${checked ? 'x' : ' '}] `, item.content);
        });
        rendered.push(lines.join('\n'));
        break;
      }
      case 'bulletList': {
        const lines = (node.content ?? []).map((item) => serializeListItem('- ', item.content));
        rendered.push(lines.join('\n'));
        break;
      }
      case 'orderedList': {
        const lines = (node.content ?? []).map((item, idx) =>
          serializeListItem(`${idx + 1}. `, item.content)
        );
        rendered.push(lines.join('\n'));
        break;
      }
      case 'details': {
        const isOpen = Boolean(node.attrs?.open);
        const summaryNode = (node.content ?? []).find((c) => c.type === 'detailsSummary');
        const contentNode = (node.content ?? []).find((c) => c.type === 'detailsContent');
        const summary = serializeInline(summaryNode?.content)
          .replace(/[\r\n]+/g, ' ')
          .replace(/<\/summary>/gi, '&lt;/summary&gt;');
        const body = serializeBlocks(contentNode?.content);
        const openTag = isOpen ? '<details open>' : '<details>';
        rendered.push(
          `${openTag}\n<summary>${summary}</summary>\n\n${body ? `${body}\n` : ''}</details>`
        );
        break;
      }
      default:
        break;
    }
  }

  return rendered
    .filter((block) => block !== '')
    .join('\n\n')
    .trim();
}

export function tiptapToMarkdown(doc: JSONContent): string {
  return serializeBlocks(doc.content);
}

// ---------------------------------------------------------------------------
// Daily Reset & Safe Bookmark-to-Task Helpers
// ---------------------------------------------------------------------------

/**
 * Resets completed Markdown checkboxes (- [x] -> - [ ]) outside fenced code blocks.
 */
export function resetCompletedTasks(markdown: string): { markdown: string; resetCount: number } {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const inFence = createFenceTracker();
  let resetCount = 0;

  const updated = lines.map((line) => {
    if (inFence(line)) return line;
    if (/^(\s*[-*]\s+)\[[xX]\]/.test(line)) {
      resetCount += 1;
      return line.replace(/^(\s*[-*]\s+)\[[xX]\]/, '$1[ ]');
    }
    return line;
  });

  return { markdown: updated.join('\n'), resetCount };
}

const DONE_TASK_RE = /^\s*[-*]\s+\[[xX]\]/;
const OPEN_TASK_RE = /^\s*[-*]\s+\[ \]/;

function hasOpenTask(lines: string[]): boolean {
  const inFence = createFenceTracker();
  return lines.some((line) => !inFence(line) && OPEN_TASK_RE.test(line));
}

/**
 * Counts completed Markdown checkboxes (- [x]) outside fenced code blocks.
 */
export function countCompletedTasks(markdown: string): number {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const inFence = createFenceTracker();
  let count = 0;
  for (const line of lines) {
    if (!inFence(line) && DONE_TASK_RE.test(line)) count += 1;
  }
  return count;
}

/**
 * Removes completed tasks together with their nested content. A completed task that still has
 * open subtasks stays, so unfinished work never disappears or moves under another task.
 */
export function clearCompletedTasks(markdown: string): { markdown: string; removedCount: number } {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const inFence = createFenceTracker();
  const kept: string[] = [];
  let removedCount = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (inFence(line) || !DONE_TASK_RE.test(line)) {
      kept.push(line);
      continue;
    }

    const indent = getLeadingIndent(line);
    let end = i + 1;
    for (let j = end; j < lines.length; j += 1) {
      if (lines[j].trim() === '') continue;
      if (getLeadingIndent(lines[j]) <= indent) break;
      end = j + 1;
    }

    const nested = lines.slice(i + 1, end);
    if (hasOpenTask(nested)) {
      kept.push(line);
      continue;
    }
    removedCount += 1 + countCompletedTasks(nested.join('\n'));
    i = end - 1;
  }

  return { markdown: kept.join('\n').trim(), removedCount };
}

/**
 * Safely appends a bookmark as a Markdown task item (- [ ] [Title](url)).
 */
export function appendBookmarkTaskToMarkdown(
  markdown: string,
  rawTitle: string,
  rawUrl: string
): string | null {
  const safeUrl = sanitizeUrl(rawUrl);
  if (!safeUrl) return null;

  const safeTitle = escapeMarkdownLabel(rawTitle || safeUrl);
  const taskLine = `- [ ] [${safeTitle}](${encodeUnbalancedParens(safeUrl)})`;
  const trimmed = markdown.trimEnd();
  if (!trimmed) return taskLine;
  return `${trimmed}\n${taskLine}`;
}

// ---------------------------------------------------------------------------
// Multi-Sheet Markdown Bundle Export / Import
// ---------------------------------------------------------------------------

const SHEET_MARKER_RE = /^<!--\s*(?:puncta-sheet|Sheet):\s*(.+?)\s*-->\s*$/i;

/**
 * Serializes all note sheets into a single portable Markdown bundle separated
 * by `<!-- puncta-sheet: <title> -->` markers.
 */
export function serializeAllSheetsBundle(
  notes: ReadonlyArray<{ id: string; title: string }>,
  contents: Record<string, string>
): string {
  return notes
    .map((note) => {
      const safeTitle =
        (note.title || 'Untitled')
          .replace(/[\r\n]+/g, ' ')
          .replace(/-->/g, '—>')
          .trim() || 'Untitled';
      const body = (contents[note.id] ?? '').trimEnd();
      return body
        ? `<!-- puncta-sheet: ${safeTitle} -->\n\n${body}`
        : `<!-- puncta-sheet: ${safeTitle} -->`;
    })
    .join('\n\n');
}

/**
 * Parses a multi-sheet Markdown bundle delimited by `<!-- puncta-sheet: ... -->`
 * or legacy `<!-- Sheet: ... -->` markers (ignoring markers inside fenced code blocks).
 * Returns an empty array if no sheet markers are present so callers can treat input as a single sheet.
 */
export function parseAllSheetsBundle(markdown: string): ParsedSheetEntry[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const entries: ParsedSheetEntry[] = [];
  let currentTitle: string | null = null;
  let currentLines: string[] = [];
  const inFence = createFenceTracker();

  for (const line of lines) {
    if (!inFence(line)) {
      const match = SHEET_MARKER_RE.exec(line);
      if (match) {
        if (currentTitle !== null) {
          entries.push({
            title: currentTitle,
            markdown: currentLines.join('\n').trim(),
          });
        }
        currentTitle = match[1].trim() || 'Untitled';
        currentLines = [];
        continue;
      }
    }

    if (currentTitle !== null) {
      currentLines.push(line);
    }
  }

  if (currentTitle !== null) {
    entries.push({
      title: currentTitle,
      markdown: currentLines.join('\n').trim(),
    });
  }

  return entries;
}
