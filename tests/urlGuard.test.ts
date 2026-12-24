import { describe, expect, it } from 'vitest';
import {
  escapeMarkdownLabel,
  getLocalDateKey,
  isSafeUrl,
  isValidHexColor,
  normalizeBookmarkInputUrl,
  sanitizeUrl,
} from '../src/utils/urlGuard';
import {
  exportBookmarksToMarkdown,
  type BookmarkBoardFolder,
  type BookmarkLink,
} from '../src/bookmarks/chromeBookmarks';

describe('urlGuard', () => {
  it('allows only http, https, and mailto URLs', () => {
    expect(isSafeUrl('https://example.com/path?a=1')).toBe(true);
    expect(isSafeUrl('http://localhost:3000')).toBe(true);
    expect(isSafeUrl('mailto:hello@example.com')).toBe(true);

    expect(isSafeUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeUrl('JAVASCRIPT:alert(1)')).toBe(false);
    expect(isSafeUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeUrl('vbscript:msgbox(1)')).toBe(false);
    expect(isSafeUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeUrl('')).toBe(false);
  });

  it('normalizes bookmark input URLs while rejecting dangerous schemes', () => {
    expect(normalizeBookmarkInputUrl('github.com/openai')).toBe('https://github.com/openai');
    expect(normalizeBookmarkInputUrl('https://aws.amazon.com')).toBe('https://aws.amazon.com/');
    expect(normalizeBookmarkInputUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeBookmarkInputUrl('data:text/html,hi')).toBeNull();
    expect(sanitizeUrl('javascript:void(0)')).toBeNull();
  });

  it('escapes Markdown link metacharacters and newlines in untrusted titles', () => {
    const hostile = 'AWS [Docs](javascript:alert(1))\n- [x] injected';
    const escaped = escapeMarkdownLabel(hostile);
    expect(escaped).not.toContain('\n');
    expect(escaped).toBe('AWS \\[Docs\\]\\(javascript:alert\\(1\\)\\) - \\[x\\] injected');
  });

  it('strictly validates 6-digit hex colors to prevent CSS injection', () => {
    expect(isValidHexColor('#F2C94C')).toBe(true);
    expect(isValidHexColor('#1a2b3c')).toBe(true);
    expect(isValidHexColor('#fff')).toBe(false);
    expect(isValidHexColor('#123456; background: url(https://evil.test)')).toBe(false);
    expect(isValidHexColor('red')).toBe(false);
  });

  it('formats local date keys as YYYY-MM-DD', () => {
    const dt = new Date(2026, 11, 21, 9, 30);
    expect(getLocalDateKey(dt)).toBe('2026-12-21');
  });

  it('exports bookmarks workspace to clean Markdown with Pinned, Pages, and nested Folders', () => {
    const quickSites: BookmarkLink[] = [
      { id: 'q1', parentId: '1', index: 0, title: 'GitHub', url: 'https://github.com/', onBookmarksBar: true },
      { id: 'q2', parentId: '1', index: 1, title: 'Evil', url: 'javascript:alert(1)', onBookmarksBar: true },
    ];
    const folders: BookmarkBoardFolder[] = [
      {
        id: 'f1',
        parentId: '1',
        title: 'AWS',
        sourceLabel: 'Bookmarks Bar',
        onBookmarksBar: true,
        links: [
          { id: 'l1', parentId: 'f1', index: 0, title: 'AWS [Console]', url: 'https://console.aws.amazon.com/', onBookmarksBar: true },
        ],
        subfolders: [
          {
            id: 'sf1',
            parentId: 'f1',
            title: 'IAM',
            links: [
              { id: 'l2', parentId: 'sf1', index: 0, title: 'Policy Sim', url: 'https://policysim.aws.amazon.com/', onBookmarksBar: true },
            ],
            subfolders: [],
          },
        ],
      },
    ];

    const md = exportBookmarksToMarkdown(quickSites, folders, ['q1']);
    expect(md).toBe(
      [
        '# Bookmarks',
        '',
        '## Pinned',
        '',
        '- [GitHub](https://github.com/)',
        '',
        '## Pages',
        '',
        '- [GitHub](https://github.com/)',
        '',
        '## Folders',
        '',
        '### AWS',
        '',
        '- [AWS \\[Console\\]](https://console.aws.amazon.com/)',
        '',
        '#### IAM',
        '',
        '- [Policy Sim](https://policysim.aws.amazon.com/)',
      ].join('\n')
    );
    expect(md).not.toContain('javascript:');
  });
});
