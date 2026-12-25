import type { BookmarkGroup } from '../types';
import type { BookmarkLink } from './chromeBookmarks';

export const MAX_PINNED_GROUPS = 20;
export const MAX_PINNED_GROUP_NAME = 24;

export interface ResolvedPinnedGroup {
  id: string;
  name: string;
  sites: BookmarkLink[];
}

export interface PartitionedPinnedSites {
  groups: ResolvedPinnedGroup[];
  ungrouped: BookmarkLink[];
}

export function normalizeGroupName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, MAX_PINNED_GROUP_NAME);
}

export function createGroupId(existing: readonly BookmarkGroup[]): string {
  const used = new Set(existing.map((g) => g.id));
  for (let i = 0; i < 64; i += 1) {
    const candidate = `pg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    if (!used.has(candidate)) return candidate;
  }
  return `pg_${Date.now().toString(36)}_${existing.length + 1}`;
}

export function createPinnedGroup(
  groups: readonly BookmarkGroup[],
  rawName: string,
  initialPageId?: string
): { groups: BookmarkGroup[]; created: BookmarkGroup | null } {
  const name = normalizeGroupName(rawName);
  if (!name || groups.length >= MAX_PINNED_GROUPS) {
    return { groups: [...groups], created: null };
  }
  const id = createGroupId(groups);
  const cleaned = initialPageId
    ? groups.map((g) => ({
        ...g,
        itemIds: g.itemIds.filter((itemId) => itemId !== initialPageId),
      }))
    : groups.map((g) => ({ ...g, itemIds: [...g.itemIds] }));
  const created: BookmarkGroup = {
    id,
    name,
    itemIds: initialPageId ? [initialPageId] : [],
  };
  return { groups: [...cleaned, created], created };
}

export function assignPinToGroup(
  groups: readonly BookmarkGroup[],
  pageId: string,
  targetGroupId: string | null
): BookmarkGroup[] {
  return groups.map((g) => {
    const without = g.itemIds.filter((id) => id !== pageId);
    if (targetGroupId !== null && g.id === targetGroupId) {
      return { ...g, itemIds: [...without, pageId] };
    }
    return { ...g, itemIds: without };
  });
}

export function renamePinnedGroup(
  groups: readonly BookmarkGroup[],
  groupId: string,
  rawName: string
): BookmarkGroup[] {
  const name = normalizeGroupName(rawName);
  if (!name) return [...groups];
  return groups.map((g) => (g.id === groupId ? { ...g, name } : g));
}

export function deletePinnedGroup(
  groups: readonly BookmarkGroup[],
  groupId: string
): BookmarkGroup[] {
  return groups.filter((g) => g.id !== groupId);
}

export function reorderPinnedGroup(
  groups: readonly BookmarkGroup[],
  groupId: string,
  delta: -1 | 1
): BookmarkGroup[] {
  const index = groups.findIndex((g) => g.id === groupId);
  if (index === -1) return [...groups];
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= groups.length) return [...groups];
  const copy = [...groups];
  const [moved] = copy.splice(index, 1);
  copy.splice(nextIndex, 0, moved);
  return copy;
}

export function removePinFromAllGroups(
  groups: readonly BookmarkGroup[],
  pageId: string
): BookmarkGroup[] {
  return groups.map((g) =>
    g.itemIds.includes(pageId)
      ? { ...g, itemIds: g.itemIds.filter((id) => id !== pageId) }
      : g
  );
}

export function getPinGroupId(
  groups: readonly BookmarkGroup[],
  pageId: string
): string | null {
  for (const g of groups) {
    if (g.itemIds.includes(pageId)) return g.id;
  }
  return null;
}

export function partitionPinnedSites(
  pinnedSites: readonly BookmarkLink[],
  groups: readonly BookmarkGroup[],
  hideEmptyGroups = false
): PartitionedPinnedSites {
  const byId = new Map(pinnedSites.map((s) => [s.id, s]));
  const assigned = new Set<string>();
  const resolved: ResolvedPinnedGroup[] = [];

  for (const g of groups) {
    const sites: BookmarkLink[] = [];
    for (const itemId of g.itemIds) {
      if (assigned.has(itemId)) continue;
      const hit = byId.get(itemId);
      if (hit) {
        sites.push(hit);
        assigned.add(itemId);
      }
    }
    if (!hideEmptyGroups || sites.length > 0) {
      resolved.push({ id: g.id, name: g.name, sites });
    }
  }

  const ungrouped = pinnedSites.filter((s) => !assigned.has(s.id));
  return { groups: resolved, ungrouped };
}

interface StarterRule {
  id: string;
  name: string;
  match: (host: string, pathname: string, titleLower: string) => boolean;
}

/** 100% offline local URL + title heuristic for optional 1-click starter groups. */
const STARTER_RULES: readonly StarterRule[] = [
  {
    id: 'pg_ai',
    name: 'AI',
    match: (host, _path, title) =>
      /(^|\.)(chatgpt\.com|openai\.com|claude\.ai|anthropic\.com|gemini\.google\.com|perplexity\.ai|poe\.com|aistudio\.google\.com|grok\.com|deepseek\.com|huggingface\.co|midjourney\.com)$/i.test(
        host
      ) || /\b(chatgpt|claude|gemini|perplexity|deepseek|copilot)\b/i.test(title),
  },
  {
    id: 'pg_mail',
    name: 'Mail',
    match: (host, _path, title) =>
      /(^|\.)(mail\.google\.com|outlook\.live\.com|outlook\.office\.com|outlook\.office365\.com|mail\.proton\.me|proton\.me|fastmail\.com|mail\.yahoo\.com|mail\.yandex\.[a-z.]+|e\.mail\.ru|mail\.ru|mail\.zoho\.com|icloud\.com|tuta\.com|hey\.com|calendar\.google\.com)$/i.test(
        host
      ) ||
      /^(mail|webmail)\./i.test(host) ||
      /\b(mail|gmail|outlook|inbox|calendar|почта)\b/i.test(title),
  },
  {
    id: 'pg_dev',
    name: 'Dev',
    match: (host) =>
      /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|linear\.app|vercel\.com|cloudflare\.com|console\.aws\.amazon\.com|aws\.amazon\.com|stackoverflow\.com|figma\.com|notion\.so|datadoghq\.com|grafana\.com)$/i.test(
        host
      ),
  },
  {
    id: 'pg_shop',
    name: 'Shop',
    match: (host, path, title) => {
      // Never classify AWS console or Send to Kindle / Kindle reading links as Shopping
      if (/(^|\.)aws\.amazon\.com$/i.test(host)) return false;
      if (/kindle/i.test(path) || /\bkindle\b/i.test(title)) return false;
      return /(^|\.)(amazon\.com|amazon\.[a-z]{2,3}|wholefoodsmarket\.com|instacart\.com|target\.com|walmart\.com|ebay\.com|etsy\.com|aliexpress\.com|ikea\.com|ozon\.ru|wildberries\.ru)$/i.test(
        host
      );
    },
  },
  {
    id: 'pg_social',
    name: 'Social',
    match: (host) =>
      /(^|\.)(linkedin\.com|x\.com|twitter\.com|instagram\.com|pinterest\.com|reddit\.com|threads\.net|facebook\.com|t\.me|telegram\.org|discord\.com)$/i.test(
        host
      ),
  },
  {
    id: 'pg_media',
    name: 'Media',
    match: (host) =>
      /(^|\.)(youtube\.com|music\.youtube\.com|spotify\.com|netflix\.com|twitch\.tv|soundcloud\.com|vimeo\.com)$/i.test(
        host
      ),
  },
];

export function buildStarterPinnedGroups(
  pinnedSites: readonly BookmarkLink[]
): BookmarkGroup[] {
  const buckets = new Map<string, { id: string; name: string; itemIds: string[] }>();

  for (const site of pinnedSites) {
    let host = '';
    let pathname = '';
    try {
      const parsed = new URL(site.url);
      host = parsed.hostname.replace(/^www\./i, '');
      pathname = parsed.pathname.toLowerCase();
    } catch {
      continue;
    }
    const titleLower = site.title.trim().toLowerCase();
    const matched = STARTER_RULES.find((rule) => rule.match(host, pathname, titleLower));
    if (!matched) continue;
    let bucket = buckets.get(matched.id);
    if (!bucket) {
      bucket = { id: matched.id, name: matched.name, itemIds: [] };
      buckets.set(matched.id, bucket);
    }
    bucket.itemIds.push(site.id);
  }

  return STARTER_RULES.map((r) => buckets.get(r.id)).filter(
    (b): b is BookmarkGroup => Boolean(b && b.itemIds.length > 0)
  );
}
