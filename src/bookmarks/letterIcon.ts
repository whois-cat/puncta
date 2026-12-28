/** Dark enough for a white letter to stay readable on every one of them. */
const TILE_COLORS = [
  '#B3261E', '#A23E00', '#7A5200', '#3B6B1F', '#0B6B4F',
  '#00677D', '#1F5FBF', '#4B4FC4', '#7B3FB5', '#A8326F',
];

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/**
 * Letter from the bookmark's title (Gmail lives on mail.google.com, but people look for a G),
 * color from its site. Nothing is loaded from the network.
 */
export function letterIconFor(url: string, title: string): { letter: string; color: string } {
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    // Not a web address: the title alone will do
  }
  let hash = 0;
  for (const ch of host) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return {
    letter: (title.match(LETTER_OR_DIGIT)?.[0] ?? host.match(LETTER_OR_DIGIT)?.[0] ?? '?').toUpperCase(),
    color: TILE_COLORS[hash % TILE_COLORS.length],
  };
}
