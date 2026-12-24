import type { AccentValue, CanvasTone, EditorFontSize, ThemeMode } from '../types';
import { isAccentPreset, isValidHexColor } from './urlGuard';

type Rgb = [number, number, number];

const DARK_INK_RGB: Rgb = [20, 20, 22]; // #141416
const DARK_SURFACE_RGB: Rgb = [28, 28, 31]; // #1c1c1f
const MIN_TEXT_CONTRAST = 4.5;

function parseHexRgb(hex: string): Rgb {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function rgbToHex([r, g, b]: Rgb): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function channelLuminance(c255: number): number {
  const c = c255 / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(rgb: Rgb): number {
  return (
    0.2126 * channelLuminance(rgb[0]) +
    0.7152 * channelLuminance(rgb[1]) +
    0.0722 * channelLuminance(rgb[2])
  );
}

export function contrastRatio(lum1: number, lum2: number): number {
  const lighter = Math.max(lum1, lum2);
  const darker = Math.min(lum1, lum2);
  return (lighter + 0.05) / (darker + 0.05);
}

const DARK_INK_LUM = relativeLuminance(DARK_INK_RGB);
const DARK_SURFACE_LUM = relativeLuminance(DARK_SURFACE_RGB);

function mixRgb(from: Rgb, to: Rgb, t: number): Rgb {
  return [
    Math.round(from[0] + (to[0] - from[0]) * t),
    Math.round(from[1] + (to[1] - from[1]) * t),
    Math.round(from[2] + (to[2] - from[2]) * t),
  ];
}

/**
 * Computes accessible foreground (`--accent-contrast`) and text (`--accent-text`)
 * tokens for a validated 6-digit hex custom accent color.
 */
export function computeCustomAccentTokens(
  hex: string,
  resolvedTheme: 'light' | 'dark'
): { contrast: '#ffffff' | '#141416'; text: string } {
  const rgb = parseHexRgb(hex);
  const lum = relativeLuminance(rgb);

  const contrastWithWhite = contrastRatio(1, lum);
  const contrastWithDark = contrastRatio(lum, DARK_INK_LUM);
  const contrast: '#ffffff' | '#141416' =
    contrastWithWhite >= contrastWithDark ? '#ffffff' : '#141416';

  const bgLum = resolvedTheme === 'dark' ? DARK_SURFACE_LUM : 1;
  if (contrastRatio(lum, bgLum) >= MIN_TEXT_CONTRAST) {
    return { contrast, text: hex };
  }

  const target: Rgb = resolvedTheme === 'dark' ? [255, 255, 255] : [0, 0, 0];
  let lo = 0;
  let hi = 1;
  let best = target;
  for (let i = 0; i < 12; i += 1) {
    const mid = (lo + hi) / 2;
    const candidate = mixRgb(rgb, target, mid);
    if (contrastRatio(relativeLuminance(candidate), bgLum) >= MIN_TEXT_CONTRAST) {
      best = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }

  return { contrast, text: rgbToHex(best) };
}

export function resolveTheme(theme: ThemeMode): 'light' | 'dark' {
  if (theme === 'light' || theme === 'dark') return theme;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export function applyThemeAndAccent(
  theme: ThemeMode,
  accent: AccentValue,
  canvasTone: CanvasTone = 'crisp',
  fontSize: EditorFontSize = 'md'
): void {
  const root = document.documentElement;
  const resolved = resolveTheme(theme);
  root.dataset.theme = resolved;
  root.dataset.tone = canvasTone === 'soft' ? 'soft' : 'crisp';
  root.dataset.fontSize =
    fontSize === 'sm' || fontSize === 'md' || fontSize === 'lg' || fontSize === 'xl'
      ? fontSize
      : 'md';

  if (isAccentPreset(accent)) {
    root.dataset.accent = accent;
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-contrast');
    root.style.removeProperty('--accent-text');
  } else if (isValidHexColor(accent)) {
    const tokens = computeCustomAccentTokens(accent, resolved);
    root.dataset.accent = 'custom';
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-contrast', tokens.contrast);
    root.style.setProperty('--accent-text', tokens.text);
  } else {
    root.dataset.accent = 'amber';
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-contrast');
    root.style.removeProperty('--accent-text');
  }
}
