import { describe, expect, it } from 'vitest';
import {
  escapeMarkdownLabel,
  getLocalDateKey,
  isSafeUrl,
  isValidHexColor,
  normalizeBookmarkInputUrl,
  sanitizeUrl,
} from '../src/utils/urlGuard';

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
    expect(normalizeBookmarkInputUrl('github.com/nodejs')).toBe('https://github.com/nodejs');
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
});
