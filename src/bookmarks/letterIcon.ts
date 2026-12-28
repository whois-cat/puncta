/** Dark enough for a white letter to stay readable on every one of them. */
const TILE_COLORS = [
  '#B3261E', '#A23E00', '#7A5200', '#3B6B1F', '#0B6B4F',
  '#00677D', '#1F5FBF', '#4B4FC4', '#7B3FB5', '#A8326F',
];

/** The same site always gets the same letter and color. Nothing is loaded from the network. */
export function letterIconFor(url: string): { letter: string; color: string } {
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    // Not a web address: falls through to the placeholder letter
  }
  let hash = 0;
  for (const ch of host) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return {
    letter: (host.match(/[a-z0-9]/i)?.[0] ?? '?').toUpperCase(),
    color: TILE_COLORS[hash % TILE_COLORS.length],
  };
}
