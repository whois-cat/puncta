import { ACCENT_PRESETS, type AccentPreset } from '../types';

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Strictly validates URLs to prevent javascript:, data:, vbscript:, file: injection.
 */
export function isSafeUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return ALLOWED_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

/**
 * Sanitizes an existing URL. Returns null if the protocol is unsafe or malformed.
 */
export function sanitizeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!isSafeUrl(trimmed)) return null;
  try {
    return new URL(trimmed).toString();
  } catch {
    return null;
  }
}

/**
 * Normalizes user-typed URLs in bookmark forms (adds https:// when scheme is omitted),
 * while still rejecting dangerous schemes like javascript: or data:.
 */
export function normalizeBookmarkInputUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Reject explicit non-http(s) schemes immediately
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) {
    return sanitizeUrl(trimmed);
  }

  return sanitizeUrl(`https://${trimmed}`);
}

/**
 * Escapes Markdown link-label metacharacters and line breaks from untrusted page/bookmark titles.
 */
export function escapeMarkdownLabel(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/([[\]()*`~])/g, '\\$1')
    .trim();
}

export function isValidHexColor(value: string): boolean {
  return HEX_COLOR_RE.test(value);
}

export function isAccentPreset(value: string): value is AccentPreset {
  return ACCENT_PRESETS.some((preset) => preset.id === value);
}

/**
 * Returns local logical date key in YYYY-MM-DD (never UTC).
 * When dayStartHour > 0 (e.g. 4 for 04:00 AM), hours before dayStartHour belong to the previous day
 * so night owls don't lose Daily tasks or dots at midnight.
 */
export function getLocalDateKey(date: Date = new Date(), dayStartHour: number = 0): string {
  const effective =
    dayStartHour > 0
      ? new Date(
          date.getFullYear(),
          date.getMonth(),
          date.getDate(),
          date.getHours() - dayStartHour
        )
      : date;
  const year = effective.getFullYear();
  const month = String(effective.getMonth() + 1).padStart(2, '0');
  const day = String(effective.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
