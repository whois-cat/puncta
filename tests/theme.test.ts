import { describe, expect, it } from 'vitest';
import {
  computeCustomAccentTokens,
  contrastRatio,
  relativeLuminance,
} from '../src/utils/theme';

function hexLum(hex: string): number {
  return relativeLuminance([
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ]);
}

describe('theme custom accent WCAG contrast', () => {
  it('picks dark contrast ink on bright custom accents and white on dark accents', () => {
    expect(computeCustomAccentTokens('#ffff00', 'light').contrast).toBe('#141416');
    expect(computeCustomAccentTokens('#1a3a8a', 'light').contrast).toBe('#ffffff');
  });

  it('darkens low-contrast custom accents in light mode to meet 4.5:1 on white', () => {
    const { text } = computeCustomAccentTokens('#f2e64c', 'light');
    expect(text).not.toBe('#f2e64c');
    expect(contrastRatio(1, hexLum(text))).toBeGreaterThanOrEqual(4.5);
  });

  it('lightens low-contrast custom accents in dark mode to meet 4.5:1 on #1c1c1f', () => {
    const darkSurfaceLum = hexLum('#1c1c1f');
    const { text } = computeCustomAccentTokens('#223366', 'dark');
    expect(text).not.toBe('#223366');
    expect(contrastRatio(hexLum(text), darkSurfaceLum)).toBeGreaterThanOrEqual(4.5);
  });

  it('preserves custom accent hex unchanged when it already meets 4.5:1', () => {
    expect(computeCustomAccentTokens('#3b6fd4', 'light').text).toBe('#3b6fd4');
    expect(computeCustomAccentTokens('#f2c94c', 'dark').text).toBe('#f2c94c');
  });
});
