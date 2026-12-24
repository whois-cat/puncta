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

function parseInlineMarks(text: string): JSONContent[] {
  if (!text) return [];
  const nodes: JSONContent[] = [];
  let i = 0;

  const pushText = (str: string, marks?: Array<{ type: string; attrs?: Record<string, unknown> }>) => {
    if (!str) return;
    if (marks && marks.length > 0) {
      nodes.push({ type: 'text', text: str, marks });
    } else {
      nodes.push({ type: 'text', text: str });
    }
  };

  let plainBuf = '';
  const flushPlain = () => {
    if (plainBuf) {
      pushText(plainBuf);
      plainBuf = '';
    }
  };

  while (i < text.length) {
    // Escaped character
    if (text[i] === '\\' && i + 1 < text.length) {
      plainBuf += text[i + 1];
      i += 2;
      continue;
    }

    // Inline code: `code`
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        flushPlain();
        pushText(text.slice(i + 1, end), [{ type: 'code' }]);
        i = end + 1;
        continue;
      }
    }

    // Link: [label](url)
    if (text[i] === '[') {
      let closeBracket = -1;
      for (let j = i + 1; j < text.length; j += 1) {
        if (text[j] === '\\') {
          j += 1;
          continue;
        }
        if (text[j] === ']') {
          closeBracket = j;
          break;
        }
      }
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
          const rawLabel = text.slice(i + 1, closeBracket).replace(/\\([[\]()\\])/g, '$1');
          const rawUrl = text.slice(closeBracket + 2, closeParen).trim();
          const safe = sanitizeUrl(rawUrl);
          if (rawLabel) {
            flushPlain();
            if (safe) {
              pushText(rawLabel, [
                {
                  type: 'link',
                  attrs: {
                    href: safe,
                    target: '_blank',
                    rel: 'noopener noreferrer nofollow',
                  },
                },
              ]);
            } else {
              // Degrade unsafe URL schemes (e.g. javascript:, data:) to inert plain text
              pushText(rawLabel);
            }
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // Bold: **text**
    if (text.startsWith('**', i)) {
      const end = text.indexOf('**', i + 2);
      if (end > i + 2) {
        flushPlain();
        pushText(text.slice(i + 2, end), [{ type: 'bold' }]);
        i = end + 2;
        continue;
      }
    }

    // Strikethrough: ~~text~~
    if (text.startsWith('~~', i)) {
      const end = text.indexOf('~~', i + 2);
      if (end > i + 2) {
        flushPlain();
        pushText(text.slice(i + 2, end), [{ type: 'strike' }]);
        i = end + 2;
        continue;
      }
    }

    // Italic: *text*
    if (text[i] === '*' && text[i + 1] !== '*') {
      const end = text.indexOf('*', i + 1);
      if (end > i + 1) {
        flushPlain();
        pushText(text.slice(i + 1, end), [{ type: 'italic' }]);
        i = end + 1;
        continue;
      }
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
    const fenceMatch = /^```([a-zA-Z0-9_-]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const lang = fenceMatch[1] || null;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing ```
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

        const childLines: string[] = [];
        while (i < lines.length && lines[i].trim() !== '' && getLeadingIndent(lines[i]) > 0) {
          childLines.push(lines[i]);
          i += 1;
        }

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

        const childLines: string[] = [];
        while (i < lines.length && lines[i].trim() !== '' && getLeadingIndent(lines[i]) > 0) {
          childLines.push(lines[i]);
          i += 1;
        }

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

        const childLines: string[] = [];
        while (i < lines.length && lines[i].trim() !== '' && getLeadingIndent(lines[i]) > 0) {
          childLines.push(lines[i]);
          i += 1;
        }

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
        text = `\`${text.replace(/`/g, '\\`')}\``;
      } else {
        if (hasBold) text = `**${text}**`;
        if (hasItalic) text = `*${text}*`;
        if (hasStrike) text = `~~${text}~~`;
      }

      if (linkMark && typeof linkMark.attrs?.href === 'string') {
        const safeHref = sanitizeUrl(linkMark.attrs.href);
        if (safeHref) {
          const label = escapeMarkdownLabel(text);
          text = `[${label}](${encodeUnbalancedParens(safeHref)})`;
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
    const firstText = serializeInline(first.content);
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
        rendered.push(serializeInline(node.content));
        break;
      }
      case 'horizontalRule': {
        rendered.push('---');
        break;
      }
      case 'codeBlock': {
        const lang = typeof node.attrs?.language === 'string' ? node.attrs.language : '';
        const text = (node.content ?? []).map((n) => n.text ?? '').join('');
        rendered.push(`\`\`\`${lang}\n${text}\n\`\`\``);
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
        rendered.push(`${openTag}\n<summary>${summary}</summary>\n\n${body}\n</details>`);
        break;
      }
      default:
        break;
    }
  }

  return rendered.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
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
  let inCodeFence = false;
  let resetCount = 0;

  const updated = lines.map((line) => {
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
      return line;
    }
    if (!inCodeFence && /^(\s*[-*]\s+)\[[xX]\]/.test(line)) {
      resetCount += 1;
      return line.replace(/^(\s*[-*]\s+)\[[xX]\]/, '$1[ ]');
    }
    return line;
  });

  return { markdown: updated.join('\n'), resetCount };
}

/**
 * Counts completed Markdown checkboxes (- [x]) outside fenced code blocks.
 */
export function countCompletedTasks(markdown: string): number {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let inCodeFence = false;
  let count = 0;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (!inCodeFence && /^\s*[-*]\s+\[[xX]\]/.test(line)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Removes completed Markdown task lines (- [x]) outside fenced code blocks,
 * keeping sheets tidy while preserving completed counts in stats_v1.
 */
export function clearCompletedTasks(markdown: string): { markdown: string; removedCount: number } {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let inCodeFence = false;
  let removedCount = 0;
  const kept: string[] = [];

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
      kept.push(line);
      continue;
    }
    if (!inCodeFence && /^\s*[-*]\s+\[[xX]\]/.test(line)) {
      removedCount += 1;
      continue;
    }
    kept.push(line);
  }

  return {
    markdown: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    removedCount,
  };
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
  let inCodeFence = false;

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
      if (currentTitle !== null) {
        currentLines.push(line);
      }
      continue;
    }

    if (!inCodeFence) {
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
