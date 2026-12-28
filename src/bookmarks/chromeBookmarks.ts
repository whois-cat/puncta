import { IS_FIREFOX } from '../utils/browser';
import { isSafeUrl, normalizeBookmarkInputUrl } from '../utils/urlGuard';

/** Firefox has no local favicon API, so there is nothing to ask for */
const BOOKMARK_PERMISSIONS = (
  IS_FIREFOX ? ['bookmarks'] : ['bookmarks', 'favicon']
) as chrome.runtime.ManifestPermissions[];

/** Firefox gives its root folders fixed ids and lists the menu before the toolbar */
const FIREFOX_BAR_ID = 'toolbar_____';
const FIREFOX_OTHER_ID = 'unfiled_____';
const FIREFOX_ROOT_IDS = new Set([FIREFOX_BAR_ID, FIREFOX_OTHER_ID, 'menu________', 'mobile______']);

function isSeparator(node: chrome.bookmarks.BookmarkTreeNode): boolean {
  return (node as { type?: string }).type === 'separator';
}

export interface BookmarkLink {
  id: string;
  parentId: string;
  index: number;
  title: string;
  url: string;
  onBookmarksBar: boolean;
}

export interface BookmarkSubfolder {
  id: string;
  parentId: string;
  title: string;
  links: BookmarkLink[];
  subfolders: BookmarkSubfolder[];
  /** Bookmarklets, local files and browser pages Puncta does not show, nested ones included */
  hiddenLinkCount?: number;
}

export interface BookmarkBoardFolder {
  id: string;
  parentId: string;
  title: string;
  sourceLabel: string;
  onBookmarksBar: boolean;
  /** Chrome 134+: true = Account synced bookmarks, false = local device bookmarks */
  syncing?: boolean;
  links: BookmarkLink[];
  subfolders: BookmarkSubfolder[];
  hiddenLinkCount?: number;
}

export interface BookmarkWorkspace {
  quickSites: BookmarkLink[];
  bookmarksBarId: string;
  otherBookmarksId: string;
  folders: BookmarkBoardFolder[];
}

export interface DeletedBookmarkSnapshot {
  oldId: string;
  parentId: string;
  index: number;
  title: string;
  url: string;
}

export function isExtensionEnvironment(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id) && Boolean(chrome.permissions);
}

export async function hasBookmarksPermission(): Promise<boolean> {
  if (!isExtensionEnvironment()) return true;
  return new Promise((resolve) => {
    chrome.permissions.contains({ permissions: BOOKMARK_PERMISSIONS }, (granted) => {
      if (chrome.runtime?.lastError) {
        resolve(false);
        return;
      }
      resolve(Boolean(granted));
    });
  });
}

export async function requestBookmarksPermission(): Promise<boolean> {
  if (!isExtensionEnvironment()) return true;
  return new Promise((resolve) => {
    chrome.permissions.request({ permissions: BOOKMARK_PERMISSIONS }, (granted) => {
      if (chrome.runtime?.lastError) {
        resolve(false);
        return;
      }
      resolve(Boolean(granted));
    });
  });
}

/**
 * Returns Chrome's local _favicon URL at 64px (crisp on Retina displays, zero outbound requests).
 * Null in Firefox, which has no such API.
 */
export function getLocalFaviconUrl(pageUrl: string, size: 32 | 64 = 64): string | null {
  if (IS_FIREFOX || !isSafeUrl(pageUrl)) return null;
  if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime.getURL) {
    return `${chrome.runtime.getURL('/_favicon/')}?pageUrl=${encodeURIComponent(pageUrl)}&size=${size}`;
  }
  return null;
}

function readableTitleFromUrl(rawTitle: string | undefined, url: string): string {
  const trimmed = (rawTitle ?? '').trim();
  if (trimmed) return trimmed;
  try {
    const host = new URL(url).hostname.replace(/^www\./i, '');
    const base = host.split('.')[0] || host;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return url;
  }
}

function collectSubfolder(
  node: chrome.bookmarks.BookmarkTreeNode,
  onBookmarksBar: boolean
): BookmarkSubfolder {
  const links: BookmarkLink[] = [];
  const subfolders: BookmarkSubfolder[] = [];
  let hiddenLinkCount = 0;

  for (const child of node.children ?? []) {
    if (child.unmodifiable || child.folderType === 'managed' || isSeparator(child)) continue;
    if (child.url) {
      if (isSafeUrl(child.url)) {
        links.push({
          id: child.id,
          parentId: child.parentId ?? node.id,
          index: child.index ?? links.length,
          title: readableTitleFromUrl(child.title, child.url),
          url: child.url,
          onBookmarksBar,
        });
      } else {
        hiddenLinkCount += 1;
      }
    } else if (child.children) {
      const subfolder = collectSubfolder(child, onBookmarksBar);
      hiddenLinkCount += subfolder.hiddenLinkCount ?? 0;
      subfolders.push(subfolder);
    }
  }

  return {
    id: node.id,
    parentId: node.parentId ?? '',
    title: node.title || 'Untitled',
    links,
    subfolders,
    hiddenLinkCount,
  };
}

function isBarRootNode(node: chrome.bookmarks.BookmarkTreeNode, index: number): boolean {
  if (node.folderType === 'managed' || node.unmodifiable) return false;
  if (node.folderType === 'bookmarks-bar') return true;
  if (node.folderType === 'other' || node.folderType === 'mobile') return false;
  if (FIREFOX_ROOT_IDS.has(node.id)) return node.id === FIREFOX_BAR_ID;
  if (node.id === '1') return true;
  if (/bookmarks?\s*bar|панель\s*закладок/i.test(node.title || '')) return true;
  return index === 0;
}

function isOtherRootNode(node: chrome.bookmarks.BookmarkTreeNode, index: number): boolean {
  if (node.folderType === 'managed' || node.unmodifiable) return false;
  if (node.folderType === 'other') return true;
  if (node.folderType === 'bookmarks-bar' || node.folderType === 'mobile') return false;
  if (FIREFOX_ROOT_IDS.has(node.id)) return node.id === FIREFOX_OTHER_ID;
  if (node.id === '2') return true;
  if (/other\s*bookmarks?|другие\s*закладки/i.test(node.title || '')) return true;
  return index === 1;
}

/**
 * Finds the best matching target root ("other" or "bookmarks-bar") in the same
 * Chrome storage scope (syncing: account vs local) when available.
 * Never crosses storage scopes: if a boolean syncing scope is known and no candidate
 * shares that scope, returns null instead of leaking local bookmarks into account sync.
 */
export function resolvePairedRootId(
  topFolders: chrome.bookmarks.BookmarkTreeNode[],
  sourceParentId: string,
  targetKind: 'bar' | 'other',
  sourceSyncing?: boolean
): string | null {
  const sourceNode = topFolders.find((n) => n.id === sourceParentId);
  const candidates = topFolders.filter((n, idx) =>
    targetKind === 'bar' ? isBarRootNode(n, idx) : isOtherRootNode(n, idx)
  );
  if (candidates.length === 0) return null;

  const effectiveSyncing =
    typeof sourceSyncing === 'boolean'
      ? sourceSyncing
      : sourceNode && typeof sourceNode.syncing === 'boolean'
        ? sourceNode.syncing
        : undefined;

  if (typeof effectiveSyncing === 'boolean') {
    const sameScope = candidates.find(
      (c) => typeof c.syncing === 'boolean' && c.syncing === effectiveSyncing
    );
    return sameScope ? sameScope.id : null;
  }

  return candidates[0].id;
}

/**
 * Separates Chrome's bookmark tree into:
 * 1) quickSites — loose top-level bookmarks
 * 2) folders — actual thematic folders, annotated with whether they currently sit on ANY Chrome Bookmarks Bar
 */
export function extractBookmarkWorkspace(
  tree: chrome.bookmarks.BookmarkTreeNode[]
): BookmarkWorkspace {
  const root = tree[0];
  if (!root?.children || root.children.length === 0) {
    return { quickSites: [], bookmarksBarId: '1', otherBookmarksId: '2', folders: [] };
  }

  const topNodes = root.children;
  const barRoots = topNodes.filter((n, idx) => isBarRootNode(n, idx));
  const otherRoots = topNodes.filter((n, idx) => isOtherRootNode(n, idx));

  const primaryBar = barRoots.find((n) => (n.children?.length ?? 0) > 0) ?? barRoots[0] ?? topNodes[0];
  const primaryOther =
    otherRoots.find((n) => typeof primaryBar?.syncing === 'boolean' && n.syncing === primaryBar.syncing) ??
    otherRoots[0] ??
    topNodes[1] ??
    primaryBar;

  const bookmarksBarId = primaryBar?.id ?? '1';
  const otherBookmarksId = primaryOther?.id ?? '2';
  const barRootIds = new Set(barRoots.map((n) => n.id));
  const quickSites: BookmarkLink[] = [];
  const folders: BookmarkBoardFolder[] = [];

  for (const topFolder of topNodes) {
    if (topFolder.folderType === 'managed' || topFolder.unmodifiable) continue;
    const isBar = barRootIds.has(topFolder.id);
    const sourceLabel = topFolder.title || 'Bookmarks';

    for (const child of topFolder.children ?? []) {
      if (child.unmodifiable || child.folderType === 'managed' || isSeparator(child)) continue;
      if (child.url) {
        if (isSafeUrl(child.url)) {
          quickSites.push({
            id: child.id,
            parentId: topFolder.id,
            index: child.index ?? quickSites.length,
            title: readableTitleFromUrl(child.title, child.url),
            url: child.url,
            onBookmarksBar: isBar,
          });
        }
      } else {
        const sub = collectSubfolder(child, isBar);
        const syncing =
          typeof child.syncing === 'boolean'
            ? child.syncing
            : typeof topFolder.syncing === 'boolean'
              ? topFolder.syncing
              : undefined;
        folders.push({
          id: sub.id,
          parentId: topFolder.id,
          title: sub.title,
          sourceLabel,
          onBookmarksBar: isBar,
          ...(typeof syncing === 'boolean' ? { syncing } : {}),
          links: sub.links,
          subfolders: sub.subfolders,
          hiddenLinkCount: sub.hiddenLinkCount,
        });
      }
    }
  }

  return { quickSites, bookmarksBarId, otherBookmarksId, folders };
}

export function flattenFolderLinks(folder: BookmarkBoardFolder): BookmarkLink[] {
  const all: BookmarkLink[] = [...folder.links];
  const walk = (sub: BookmarkSubfolder) => {
    all.push(...sub.links);
    for (const child of sub.subfolders) walk(child);
  };
  for (const sub of folder.subfolders) walk(sub);
  return all;
}

// ---------------------------------------------------------------------------
// Local preview mock data (used ONLY outside Chrome Extension runtime)
// ---------------------------------------------------------------------------

const PREVIEW_WS_KEY = 'puncta_preview_workspace_v3';

function createPreviewWorkspace(): BookmarkWorkspace {
  return {
    bookmarksBarId: '1',
    otherBookmarksId: '2',
    quickSites: [
      { id: 'qs-gh', parentId: '1', index: 0, title: 'GitHub', url: 'https://github.com/', onBookmarksBar: true },
      { id: 'qs-mdn', parentId: '1', index: 1, title: 'MDN Web Docs', url: 'https://developer.mozilla.org/', onBookmarksBar: true },
      { id: 'qs-gmail', parentId: '1', index: 2, title: 'Mail', url: 'https://mail.google.com/', onBookmarksBar: true },
      { id: 'qs-yt', parentId: '1', index: 3, title: 'YouTube', url: 'https://www.youtube.com/', onBookmarksBar: true },
      { id: 'qs-hn', parentId: '1', index: 4, title: 'Hacker News', url: 'https://news.ycombinator.com/', onBookmarksBar: true },
    ],
    folders: [
      {
        id: 'demo-docs',
        parentId: '1',
        title: 'Docs',
        sourceLabel: 'Bookmarks Bar',
        onBookmarksBar: true,
        links: [
          { id: 'l1', parentId: 'demo-docs', index: 0, title: 'TypeScript Handbook', url: 'https://www.typescriptlang.org/docs/', onBookmarksBar: true },
          { id: 'l2', parentId: 'demo-docs', index: 1, title: 'Vite Guide', url: 'https://vite.dev/guide/', onBookmarksBar: true },
          { id: 'l3', parentId: 'demo-docs', index: 2, title: 'Chrome Extensions MV3', url: 'https://developer.chrome.com/docs/extensions/', onBookmarksBar: true },
        ],
        subfolders: [
          {
            id: 'demo-docs-css',
            parentId: 'demo-docs',
            title: 'CSS & Layout',
            links: [
              { id: 'l4', parentId: 'demo-docs-css', index: 0, title: 'MDN CSS Grid Guide', url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout', onBookmarksBar: true },
            ],
            subfolders: [],
          },
        ],
      },
      {
        id: 'demo-reading',
        parentId: '1',
        title: 'Reading',
        sourceLabel: 'Bookmarks Bar',
        onBookmarksBar: true,
        links: [
          { id: 'l5', parentId: 'demo-reading', index: 0, title: 'Wikipedia', url: 'https://en.wikipedia.org/', onBookmarksBar: true },
          { id: 'l6', parentId: 'demo-reading', index: 1, title: 'CommonMark Spec', url: 'https://commonmark.org/', onBookmarksBar: true },
        ],
        subfolders: [],
      },
      {
        id: 'demo-tools',
        parentId: '2',
        title: 'Tools',
        sourceLabel: 'Other Bookmarks',
        onBookmarksBar: false,
        links: [
          { id: 'l7', parentId: 'demo-tools', index: 0, title: 'Can I Use', url: 'https://caniuse.com/', onBookmarksBar: false },
        ],
        subfolders: [],
      },
    ],
  };
}

function sanitizeBookmarkLinks(links: unknown): BookmarkLink[] {
  if (!Array.isArray(links)) return [];
  const safe: BookmarkLink[] = [];
  for (const item of links) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<BookmarkLink>;
    if (typeof rec.id !== 'string' || typeof rec.url !== 'string' || !isSafeUrl(rec.url)) {
      continue;
    }
    safe.push({
      id: rec.id,
      parentId: typeof rec.parentId === 'string' ? rec.parentId : '',
      index: typeof rec.index === 'number' && Number.isFinite(rec.index) ? rec.index : safe.length,
      title: readableTitleFromUrl(typeof rec.title === 'string' ? rec.title : '', rec.url),
      url: rec.url,
      onBookmarksBar: Boolean(rec.onBookmarksBar),
    });
  }
  return safe;
}

function sanitizeSubfolders(subfolders: unknown): BookmarkSubfolder[] {
  if (!Array.isArray(subfolders)) return [];
  const safe: BookmarkSubfolder[] = [];
  for (const item of subfolders) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<BookmarkSubfolder>;
    if (typeof rec.id !== 'string') continue;
    safe.push({
      id: rec.id,
      parentId: typeof rec.parentId === 'string' ? rec.parentId : '',
      title: typeof rec.title === 'string' && rec.title.trim() ? rec.title : 'Untitled',
      links: sanitizeBookmarkLinks(rec.links),
      subfolders: sanitizeSubfolders(rec.subfolders),
    });
  }
  return safe;
}

function sanitizePreviewWorkspace(raw: unknown): BookmarkWorkspace | null {
  if (!raw || typeof raw !== 'object') return null;
  const ws = raw as Partial<BookmarkWorkspace>;
  if (!Array.isArray(ws.quickSites) || !Array.isArray(ws.folders)) return null;

  const folders: BookmarkBoardFolder[] = [];
  for (const item of ws.folders) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<BookmarkBoardFolder>;
    if (typeof rec.id !== 'string') continue;
    folders.push({
      id: rec.id,
      parentId: typeof rec.parentId === 'string' ? rec.parentId : '',
      title: typeof rec.title === 'string' && rec.title.trim() ? rec.title : 'Untitled',
      sourceLabel: typeof rec.sourceLabel === 'string' ? rec.sourceLabel : 'Bookmarks',
      onBookmarksBar: Boolean(rec.onBookmarksBar),
      links: sanitizeBookmarkLinks(rec.links),
      subfolders: sanitizeSubfolders(rec.subfolders),
    });
  }

  return {
    quickSites: sanitizeBookmarkLinks(ws.quickSites),
    bookmarksBarId: typeof ws.bookmarksBarId === 'string' ? ws.bookmarksBarId : '1',
    otherBookmarksId: typeof ws.otherBookmarksId === 'string' ? ws.otherBookmarksId : '2',
    folders,
  };
}

function loadPreviewWorkspace(): BookmarkWorkspace {
  try {
    const raw = localStorage.getItem(PREVIEW_WS_KEY);
    if (raw) {
      const sanitized = sanitizePreviewWorkspace(JSON.parse(raw));
      if (sanitized) return sanitized;
    }
  } catch {
    // ignore
  }
  const initial = createPreviewWorkspace();
  localStorage.setItem(PREVIEW_WS_KEY, JSON.stringify(initial));
  return initial;
}

function savePreviewWorkspace(ws: BookmarkWorkspace): void {
  try {
    localStorage.setItem(PREVIEW_WS_KEY, JSON.stringify(ws));
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Public API (Chrome Bookmarks in extension, local mock in dev preview)
// ---------------------------------------------------------------------------

export async function loadBookmarkWorkspace(): Promise<BookmarkWorkspace> {
  if (!isExtensionEnvironment()) {
    return loadPreviewWorkspace();
  }
  const tree = await chrome.bookmarks.getTree();
  return extractBookmarkWorkspace(tree);
}

/** Calls back once per burst of changes, so a bulk move triggers a single reload. */
export function subscribeBookmarkChanges(onChange: () => void): () => void {
  if (!isExtensionEnvironment() || !chrome.bookmarks) return () => {};

  let timer: number | null = null;
  const schedule = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(onChange, 150);
  };
  const events = [
    chrome.bookmarks.onCreated,
    chrome.bookmarks.onRemoved,
    chrome.bookmarks.onChanged,
    chrome.bookmarks.onMoved,
    chrome.bookmarks.onChildrenReordered,
    chrome.permissions.onRemoved,
    // Firefox has no onChildrenReordered
  ].filter(Boolean) as unknown as chrome.events.Event<() => void>[];
  for (const event of events) event.addListener(schedule);

  return () => {
    if (timer !== null) window.clearTimeout(timer);
    for (const event of events) event.removeListener(schedule);
  };
}

export async function moveBookmarkToParent(id: string, targetParentId: string): Promise<void> {
  if (!isExtensionEnvironment()) {
    const ws = loadPreviewWorkspace();
    const isBar = targetParentId === ws.bookmarksBarId;
    for (const f of ws.folders) {
      if (f.id === id) {
        f.parentId = targetParentId;
        f.onBookmarksBar = isBar;
        f.sourceLabel = isBar ? 'Bookmarks Bar' : 'Other Bookmarks';
      }
    }
    for (const s of ws.quickSites) {
      if (s.id === id) {
        s.parentId = targetParentId;
        s.onBookmarksBar = isBar;
      }
    }
    savePreviewWorkspace(ws);
    return;
  }

  await chrome.bookmarks.move(id, { parentId: targetParentId });
}

/**
 * Moves a single bookmark or folder cleanly onto or off Chrome's Bookmarks Bar,
 * matching the node's own Chrome storage scope (Account vs Local in Chrome 134+).
 */
export async function moveBookmarkBarState(id: string, toBar: boolean): Promise<boolean> {
  if (!isExtensionEnvironment()) {
    const ws = loadPreviewWorkspace();
    await moveBookmarkToParent(id, toBar ? ws.bookmarksBarId : ws.otherBookmarksId);
    return true;
  }

  const [tree, nodes] = await Promise.all([chrome.bookmarks.getTree(), chrome.bookmarks.get(id)]);
  const topFolders = tree[0]?.children ?? [];
  const node = nodes[0];
  if (!node || node.unmodifiable) return false;

  const targetId = resolvePairedRootId(
    topFolders,
    node.parentId ?? '',
    toBar ? 'bar' : 'other',
    typeof node.syncing === 'boolean' ? node.syncing : undefined
  );
  if (!targetId || targetId === node.parentId) return false;

  await chrome.bookmarks.move(id, { parentId: targetId });
  return true;
}

export interface DeclutterResult {
  movedFolders: number;
  movedSites: number;
  failed: number;
}

/**
 * Moves items currently on ANY Chrome Bookmarks Bar (Account and/or Local)
 * into their matching Other Bookmarks folder without deleting anything.
 */
export async function moveAllBarItemsToOther(
  mode: 'all' | 'folders' = 'all'
): Promise<DeclutterResult> {
  if (!isExtensionEnvironment()) {
    const ws = loadPreviewWorkspace();
    let movedFolders = 0;
    let movedSites = 0;
    for (const f of ws.folders) {
      if (f.onBookmarksBar) {
        f.parentId = ws.otherBookmarksId;
        f.onBookmarksBar = false;
        f.sourceLabel = 'Other Bookmarks';
        movedFolders += 1;
      }
    }
    if (mode === 'all') {
      for (const s of ws.quickSites) {
        if (s.onBookmarksBar) {
          s.parentId = ws.otherBookmarksId;
          s.onBookmarksBar = false;
          movedSites += 1;
        }
      }
    }
    savePreviewWorkspace(ws);
    return { movedFolders, movedSites, failed: 0 };
  }

  const tree = await chrome.bookmarks.getTree();
  const topFolders = tree[0]?.children ?? [];
  const barRoots = topFolders.filter((n, idx) => isBarRootNode(n, idx));

  let movedFolders = 0;
  let movedSites = 0;
  let failed = 0;

  for (const barRoot of barRoots) {
    const targetOtherId = resolvePairedRootId(topFolders, barRoot.id, 'other');
    if (!targetOtherId || targetOtherId === barRoot.id) continue;

    const children = [...(barRoot.children ?? [])];
    for (const child of children) {
      if (child.unmodifiable || isSeparator(child)) continue;
      const isLink = Boolean(child.url);
      if (mode === 'folders' && isLink) continue;

      try {
        await chrome.bookmarks.move(child.id, { parentId: targetOtherId });
        if (isLink) movedSites += 1;
        else movedFolders += 1;
      } catch {
        failed += 1;
      }
    }
  }

  return { movedFolders, movedSites, failed };
}

export async function createBookmarkLink(
  parentId: string,
  title: string,
  rawUrl: string
): Promise<boolean> {
  const safeUrl = normalizeBookmarkInputUrl(rawUrl);
  if (!safeUrl) return false;
  const cleanTitle = title.trim() || safeUrl;

  if (!isExtensionEnvironment()) {
    const ws = loadPreviewWorkspace();
    if (parentId === ws.bookmarksBarId || parentId === ws.otherBookmarksId) {
      ws.quickSites.push({
        id: `demo_${Date.now()}`,
        parentId,
        index: ws.quickSites.length,
        title: cleanTitle,
        url: safeUrl,
        onBookmarksBar: parentId === ws.bookmarksBarId,
      });
      savePreviewWorkspace(ws);
      return true;
    }
    const target = ws.folders.find((f) => f.id === parentId);
    if (!target) return false;
    target.links.push({
      id: `demo_${Date.now()}`,
      parentId,
      index: target.links.length,
      title: cleanTitle,
      url: safeUrl,
      onBookmarksBar: target.onBookmarksBar,
    });
    savePreviewWorkspace(ws);
    return true;
  }

  await chrome.bookmarks.create({ parentId, title: cleanTitle, url: safeUrl });
  return true;
}

export async function createBookmarkFolder(title: string, targetParentId?: string): Promise<boolean> {
  const cleanTitle = title.trim();
  if (!cleanTitle) return false;

  if (!isExtensionEnvironment()) {
    const ws = loadPreviewWorkspace();
    const parentId = targetParentId ?? ws.otherBookmarksId;
    ws.folders.unshift({
      id: `demo_folder_${Date.now()}`,
      parentId,
      title: cleanTitle,
      sourceLabel: parentId === ws.bookmarksBarId ? 'Bookmarks Bar' : 'Other Bookmarks',
      onBookmarksBar: parentId === ws.bookmarksBarId,
      links: [],
      subfolders: [],
    });
    savePreviewWorkspace(ws);
    return true;
  }

  const tree = await chrome.bookmarks.getTree();
  const children = tree[0]?.children ?? [];
  const otherRoot = children.find((c) => c.folderType === 'other');
  const resolvedParentId =
    targetParentId ??
    otherRoot?.id ??
    resolvePairedRootId(children, children[0]?.id ?? '', 'other') ??
    children[1]?.id ??
    children[0]?.id;
  if (!resolvedParentId) return false;
  await chrome.bookmarks.create({
    parentId: resolvedParentId,
    title: cleanTitle,
  });
  return true;
}

function findSubfolderById(
  subfolders: BookmarkSubfolder[],
  targetId: string
): BookmarkSubfolder | null {
  for (const sub of subfolders) {
    if (sub.id === targetId) return sub;
    const nested = findSubfolderById(sub.subfolders, targetId);
    if (nested) return nested;
  }
  return null;
}

function updateNodeInSubfolders(
  subfolders: BookmarkSubfolder[],
  id: string,
  next: { title?: string; url?: string }
): boolean {
  for (const sub of subfolders) {
    if (sub.id === id && next.title) {
      sub.title = next.title;
      return true;
    }
    const link = sub.links.find((l) => l.id === id);
    if (link) {
      if (next.title) link.title = next.title;
      if (next.url) link.url = next.url;
      return true;
    }
    if (updateNodeInSubfolders(sub.subfolders, id, next)) {
      return true;
    }
  }
  return false;
}

function removeLinkInSubfolders(subfolders: BookmarkSubfolder[], linkId: string): void {
  for (const sub of subfolders) {
    sub.links = sub.links.filter((l) => l.id !== linkId);
    removeLinkInSubfolders(sub.subfolders, linkId);
  }
}

export async function updateBookmarkNode(
  id: string,
  changes: { title?: string; url?: string }
): Promise<boolean> {
  const next: { title?: string; url?: string } = {};
  if (typeof changes.title === 'string') {
    const t = changes.title.trim();
    if (!t) return false;
    next.title = t;
  }
  if (typeof changes.url === 'string') {
    const safeUrl = normalizeBookmarkInputUrl(changes.url);
    if (!safeUrl) return false;
    next.url = safeUrl;
  }

  if (!isExtensionEnvironment()) {
    const ws = loadPreviewWorkspace();
    const qs = ws.quickSites.find((l) => l.id === id);
    if (qs) {
      if (next.title) qs.title = next.title;
      if (next.url) qs.url = next.url;
      savePreviewWorkspace(ws);
      return true;
    }
    for (const f of ws.folders) {
      if (f.id === id && next.title) {
        f.title = next.title;
        savePreviewWorkspace(ws);
        return true;
      }
      const link = f.links.find((l) => l.id === id);
      if (link) {
        if (next.title) link.title = next.title;
        if (next.url) link.url = next.url;
        savePreviewWorkspace(ws);
        return true;
      }
      if (updateNodeInSubfolders(f.subfolders, id, next)) {
        savePreviewWorkspace(ws);
        return true;
      }
    }
    return false;
  }

  await chrome.bookmarks.update(id, next);
  return true;
}

export async function removeBookmarkLink(link: BookmarkLink): Promise<DeletedBookmarkSnapshot> {
  const snapshot: DeletedBookmarkSnapshot = {
    oldId: link.id,
    parentId: link.parentId,
    index: link.index,
    title: link.title,
    url: link.url,
  };

  if (!isExtensionEnvironment()) {
    const ws = loadPreviewWorkspace();
    ws.quickSites = ws.quickSites.filter((l) => l.id !== link.id);
    for (const f of ws.folders) {
      f.links = f.links.filter((l) => l.id !== link.id);
      removeLinkInSubfolders(f.subfolders, link.id);
    }
    savePreviewWorkspace(ws);
    return snapshot;
  }

  await chrome.bookmarks.remove(link.id);
  return snapshot;
}

export async function restoreBookmarkLink(snapshot: DeletedBookmarkSnapshot): Promise<string | null> {
  if (!isSafeUrl(snapshot.url)) return null;

  if (!isExtensionEnvironment()) {
    const ws = loadPreviewWorkspace();
    const newId = `demo_${Date.now()}`;
    if (snapshot.parentId === ws.bookmarksBarId || snapshot.parentId === ws.otherBookmarksId) {
      const insertAt = Math.max(0, Math.min(snapshot.index, ws.quickSites.length));
      ws.quickSites.splice(insertAt, 0, {
        id: newId,
        parentId: snapshot.parentId,
        index: insertAt,
        title: snapshot.title,
        url: snapshot.url,
        onBookmarksBar: snapshot.parentId === ws.bookmarksBarId,
      });
      savePreviewWorkspace(ws);
      return newId;
    }
    for (const folder of ws.folders) {
      if (folder.id === snapshot.parentId) {
        const insertAt = Math.max(0, Math.min(snapshot.index, folder.links.length));
        folder.links.splice(insertAt, 0, {
          id: newId,
          parentId: snapshot.parentId,
          index: insertAt,
          title: snapshot.title,
          url: snapshot.url,
          onBookmarksBar: folder.onBookmarksBar,
        });
        savePreviewWorkspace(ws);
        return newId;
      }
      const nestedTarget = findSubfolderById(folder.subfolders, snapshot.parentId);
      if (nestedTarget) {
        const insertAt = Math.max(0, Math.min(snapshot.index, nestedTarget.links.length));
        nestedTarget.links.splice(insertAt, 0, {
          id: newId,
          parentId: snapshot.parentId,
          index: insertAt,
          title: snapshot.title,
          url: snapshot.url,
          onBookmarksBar: folder.onBookmarksBar,
        });
        savePreviewWorkspace(ws);
        return newId;
      }
    }
    return null;
  }

  try {
    const created = await chrome.bookmarks.create({
      parentId: snapshot.parentId,
      index: snapshot.index,
      title: snapshot.title,
      url: snapshot.url,
    });
    return created?.id ?? null;
  } catch {
    // Fallback omitting index if index is now out of range
    const created = await chrome.bookmarks.create({
      parentId: snapshot.parentId,
      title: snapshot.title,
      url: snapshot.url,
    });
    return created?.id ?? null;
  }
}

export async function removeBookmarkFolder(folderId: string): Promise<void> {
  if (!isExtensionEnvironment()) {
    const ws = loadPreviewWorkspace();
    ws.folders = ws.folders.filter((f) => f.id !== folderId);
    savePreviewWorkspace(ws);
    return;
  }
  await chrome.bookmarks.removeTree(folderId);
}

const MAX_BATCH_OPEN_TABS = 20;

function isOpenableTabUrl(raw: string): boolean {
  if (!isSafeUrl(raw)) return false;
  try {
    return new URL(raw.trim()).protocol !== 'mailto:';
  } catch {
    return false;
  }
}

/**
 * Opens a folder's safe http(s) links in background tabs.
 * Note: chrome.tabs.create does NOT require the "tabs" permission in Manifest V3.
 */
export async function openLinksInBackground(links: BookmarkLink[]): Promise<number> {
  const safeUrls = links
    .map((l) => l.url)
    .filter(isOpenableTabUrl)
    .slice(0, MAX_BATCH_OPEN_TABS);

  if (safeUrls.length === 0) return 0;

  if (typeof chrome !== 'undefined' && chrome.tabs && typeof chrome.tabs.create === 'function') {
    for (const url of safeUrls) {
      await chrome.tabs.create({ url, active: false });
    }
    return safeUrls.length;
  }

  // Local browser preview fallback: open first URL cleanly without triggering popup blockers
  window.open(safeUrls[0], '_blank', 'noopener,noreferrer');
  return safeUrls.length;
}
