import {
  MAX_NOTE_TABS,
  type AppSettings,
  type BookmarkGroup,
  type CanvasTone,
  type DefaultViewMode,
  type EditorFontSize,
  type MetaRecord,
  type NoteMeta,
  type PunctaState,
  type StatsRecord,
  type StatsScale,
  type SyncStatus,
  type ThemeMode,
} from '../types';
import { getLocalDateKey, isAccentPreset, isValidHexColor } from '../utils/urlGuard';
import { resetCompletedTasks } from './markdownCodec';
import {
  STATS_STORAGE_KEY,
  createEmptyStats,
  isValidStatsDateKey,
  mergeStatsRecords,
  pruneOldStats,
} from './statsEngine';
import {
  META_STORAGE_KEY,
  NOTE_KEY_PREFIX,
  SYNC_ITEM_MAX_BYTES,
  SYNC_QUOTA_BYTES,
  SYNC_WARNING_RATIO,
  buildNoteChunkRecords,
  estimateItemBytes,
  estimateTotalBytes,
  findStaleChunkKeys,
  parseNoteChunkKey,
  reassembleNoteFromStorage,
} from './syncChunker';

const LOCAL_FALLBACK_KEY = 'puncta_fallback_state_v1';
const SYNC_OVERFLOW_STORAGE_KEY = 'puncta_sync_overflow_v1';
const LOCAL_DEBOUNCE_MS = 250;
const SYNC_DEBOUNCE_MS = 1500;
const MAX_NOTE_TITLE_LENGTH = 80;
const MAX_ZEN_ANCHOR_LENGTH = 240;
const SYNC_MAX_ITEMS = 512;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_THEMES = new Set<ThemeMode>(['light', 'dark', 'system']);
const VALID_CANVAS_TONES = new Set<CanvasTone>(['crisp', 'soft']);
const VALID_FONT_SIZES = new Set<EditorFontSize>(['sm', 'md', 'lg', 'xl']);
const VALID_STATS_SCALES = new Set<StatsScale>(['day', 'week', 'month', 'year']);

export const TAB_WRITER_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

function hasChromeStorage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    Boolean(chrome.storage) &&
    Boolean(chrome.storage.local) &&
    Boolean(chrome.storage.sync)
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeRecordKey(key: string): boolean {
  return typeof key === 'string' && key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

function hasForbiddenOwnKey(obj: Record<string, unknown>): boolean {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
  }
  return false;
}

function sanitizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

function sanitizeBookmarkGroups(raw: unknown): BookmarkGroup[] {
  if (!Array.isArray(raw)) return [];
  const groups: BookmarkGroup[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (groups.length >= 20) break;
    if (!isPlainObject(item)) continue;
    if (typeof item.id !== 'string' || !isSafeRecordKey(item.id) || seenIds.has(item.id)) continue;
    if (typeof item.name !== 'string') continue;
    const trimmedName = item.name.trim().slice(0, 24);
    if (!trimmedName) continue;
    seenIds.add(item.id);
    groups.push({
      id: item.id,
      name: trimmedName,
      itemIds: sanitizeStringArray(item.itemIds),
    });
  }
  return groups;
}

const MAX_NOTE_ID_LENGTH = 64;

function isValidNoteIdLength(id: string): boolean {
  return id.length > 0 && id.length <= MAX_NOTE_ID_LENGTH;
}

function sanitizeSettings(
  raw: unknown,
  fallbackActiveNoteId: string,
  validNoteIds?: Set<string>
): AppSettings {
  const obj = isPlainObject(raw) ? raw : {};

  const theme: ThemeMode =
    typeof obj.theme === 'string' && VALID_THEMES.has(obj.theme as ThemeMode)
      ? (obj.theme as ThemeMode)
      : 'system';

  const canvasTone: CanvasTone =
    typeof obj.canvasTone === 'string' && VALID_CANVAS_TONES.has(obj.canvasTone as CanvasTone)
      ? (obj.canvasTone as CanvasTone)
      : 'crisp';

  const fontSize: EditorFontSize =
    typeof obj.fontSize === 'string' && VALID_FONT_SIZES.has(obj.fontSize as EditorFontSize)
      ? (obj.fontSize as EditorFontSize)
      : 'md';

  const accent =
    typeof obj.accent === 'string' && (isAccentPreset(obj.accent) || isValidHexColor(obj.accent))
      ? obj.accent
      : 'amber';

  const defaultView: DefaultViewMode =
    obj.defaultView === 'bookmarks' || obj.defaultView === 'last'
      ? obj.defaultView
      : 'notes';

  const zenScale: StatsScale =
    typeof obj.zenScale === 'string' && VALID_STATS_SCALES.has(obj.zenScale as StatsScale)
      ? (obj.zenScale as StatsScale)
      : 'year';

  const rawActiveId =
    typeof obj.activeNoteId === 'string' &&
    isValidNoteIdLength(obj.activeNoteId) &&
    isSafeRecordKey(obj.activeNoteId)
      ? obj.activeNoteId
      : fallbackActiveNoteId;
  const activeNoteId =
    validNoteIds && validNoteIds.size > 0 && !validNoteIds.has(rawActiveId)
      ? fallbackActiveNoteId
      : rawActiveId;

  return {
    theme,
    canvasTone,
    fontSize,
    accent,
    defaultView,
    hoverSwitchTabs: Boolean(obj.hoverSwitchTabs),
    zenScale,
    zenAnchor: typeof obj.zenAnchor === 'string' ? obj.zenAnchor.slice(0, MAX_ZEN_ANCHOR_LENGTH) : '',
    zenShowQuoteFallback: Boolean(obj.zenShowQuoteFallback),
    pinnedPageIds: sanitizeStringArray(obj.pinnedPageIds),
    enablePinnedGroups:
      obj.enablePinnedGroups === undefined ? true : Boolean(obj.enablePinnedGroups),
    pinnedGroupsLayout:
      obj.pinnedGroupsLayout === 'pods' || obj.pinnedGroupsLayout === 'dock'
        ? obj.pinnedGroupsLayout
        : 'rail',
    pinnedRailSide: obj.pinnedRailSide === 'right' ? 'right' : 'left',
    pinnedGroups: sanitizeBookmarkGroups(obj.pinnedGroups),
    hiddenFolderIds: sanitizeStringArray(obj.hiddenFolderIds),
    hideQuickSitesSection: Boolean(obj.hideQuickSitesSection),
    showBookmarkToTaskAction: Boolean(obj.showBookmarkToTaskAction),
    localOnly: Boolean(obj.localOnly),
    activeNoteId,
  };
}

function sanitizeNoteMeta(raw: unknown, fallbackOrder: number): NoteMeta | null {
  if (!isPlainObject(raw)) return null;
  if (
    typeof raw.id !== 'string' ||
    !isValidNoteIdLength(raw.id) ||
    !isSafeRecordKey(raw.id)
  ) {
    return null;
  }
  const title =
    typeof raw.title === 'string' ? raw.title.slice(0, MAX_NOTE_TITLE_LENGTH) : 'Untitled';
  const order =
    typeof raw.order === 'number' && Number.isFinite(raw.order) ? raw.order : fallbackOrder;
  const dailyReset = Boolean(raw.dailyReset);
  const lastResetDate =
    typeof raw.lastResetDate === 'string' && isValidStatsDateKey(raw.lastResetDate)
      ? raw.lastResetDate
      : getLocalDateKey();
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now();

  return {
    id: raw.id,
    title,
    order,
    dailyReset,
    lastResetDate,
    updatedAt,
  };
}

function sanitizeStatsRecord(raw: unknown, pruneByClock: boolean): StatsRecord | null {
  if (!isPlainObject(raw) || raw.version !== 1 || !isPlainObject(raw.byDate)) {
    return null;
  }
  if (hasForbiddenOwnKey(raw.byDate)) {
    return null;
  }

  const cleanByDate: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw.byDate)) {
    if (isValidStatsDateKey(key) && typeof val === 'number' && Number.isFinite(val) && val > 0) {
      cleanByDate[key] = Math.floor(val);
    }
  }

  const finalByDate = pruneByClock ? pruneOldStats(cleanByDate) : cleanByDate;
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now();
  const writerId = typeof raw.writerId === 'string' && raw.writerId ? raw.writerId : TAB_WRITER_ID;

  return {
    version: 1,
    byDate: finalByDate,
    updatedAt,
    writerId,
  };
}

export function createDefaultState(): PunctaState {
  const now = Date.now();
  const today = getLocalDateKey();

  const notes: NoteMeta[] = [
    {
      id: 'today',
      title: 'Today',
      order: 0,
      dailyReset: false,
      lastResetDate: today,
      updatedAt: now,
    },
    {
      id: 'routine',
      title: 'Routine',
      order: 1,
      dailyReset: true,
      lastResetDate: today,
      updatedAt: now,
    },
    {
      id: 'inbox',
      title: 'Inbox',
      order: 2,
      dailyReset: false,
      lastResetDate: today,
      updatedAt: now,
    },
    {
      id: 'ideas',
      title: 'Ideas',
      order: 3,
      dailyReset: false,
      lastResetDate: today,
      updatedAt: now,
    },
  ];

  const settings: AppSettings = {
    theme: 'system',
    canvasTone: 'crisp',
    fontSize: 'md',
    accent: 'amber',
    defaultView: 'notes',
    hoverSwitchTabs: false,
    zenScale: 'year',
    zenAnchor: '',
    zenShowQuoteFallback: false,
    pinnedPageIds: [],
    enablePinnedGroups: true,
    pinnedGroupsLayout: 'rail',
    pinnedRailSide: 'left',
    pinnedGroups: [],
    hiddenFolderIds: [],
    hideQuickSitesSection: false,
    showBookmarkToTaskAction: false,
    localOnly: false,
    activeNoteId: 'today',
  };

  const contents: Record<string, string> = {
    today: [
      '# Today',
      '',
      '- [ ] Pick **one main thing** to finish before noon',
      '- [ ] Run one 25-min Pomodoro sprint in `• Hide all` (`⌘.`)',
      '- [ ] Triage quick notes from **Inbox** at the end of the day',
      '- [x] Open a calm tab instead of a noisy feed',
      '',
      '---',
      '',
      '## Quick tips',
      '',
      '> Keep **Today** short (1–3 real tasks). Dump stray thoughts into **Inbox** so they don’t hijack your focus.',
      '',
      '<details>',
      '<summary>Shortcuts & Markdown blocks</summary>',
      '',
      '- `/` on an empty line — insert a **divider**, **toggle**, **quote**, or **code block**',
      '- `⌘K` — jump across all sheets, tasks, and bookmarks',
      '- `⌘.` — open **Hide all** (Pomodoro timer + circular dot stats)',
      '- `Alt+B` — switch between **Notes** and **Bookmarks**',
      '</details>',
    ].join('\n'),
    routine: [
      '# Daily Routine',
      '',
      '> **Daily** is ON — completed circles reset automatically every morning with zero guilt, while your dot streak stays saved in **Hide all**.',
      '',
      '## Morning reset',
      '- [x] Glass of water & stretch',
      '- [ ] Take meds / vitamins',
      '- [ ] Pick today’s top 1–3 tasks in **Today**',
      '',
      '## Focus & Wind-down',
      '- [ ] 25 min single-task sprint (no tab hopping)',
      '- [ ] Empty **Inbox** & close stray tabs',
    ].join('\n'),
    inbox: [
      '# Inbox',
      '',
      '> Fast zero-friction brain dump. Park stray thoughts, errands, and links here in 2 seconds — then get right back to what you were doing.',
      '',
      '- [ ] Reply to Alex about Friday’s call',
      '- [ ] Order coffee beans before weekend',
      '- [ ] Check flight dates for next month',
      '- [ ] Read that article on local-first software later',
    ].join('\n'),
    ideas: [
      '# Ideas',
      '',
      '- Park side-project sparks, drafts, and code snippets here — everything stays **100% local-first**.',
      '- Export clean `.md` anytime from the bottom-right corner.',
      '',
      '<details>',
      '<summary>Weekend project scratchpad</summary>',
      '',
      '1. Keep scope tiny and shippable',
      '2. Tuck reference notes inside toggles so the page stays quiet',
      '</details>',
      '',
      '```bash',
      '# Code blocks come with 1-click Copy',
      'git status -sb',
      '```',
    ].join('\n'),
  };

  return {
    meta: {
      version: 1,
      notes,
      settings,
      updatedAt: now,
      writerId: TAB_WRITER_ID,
    },
    contents,
    stats: createEmptyStats(TAB_WRITER_ID),
  };
}

/**
 * Persists theme & accent to localStorage so public/theme-init.js prevents FOUC on next tab open.
 */
export function syncThemeCache(
  settings: Pick<AppSettings, 'theme' | 'accent' | 'canvasTone' | 'fontSize'>
): void {
  try {
    localStorage.setItem('puncta_theme', settings.theme);
    localStorage.setItem('puncta_accent', settings.accent);
    localStorage.setItem('puncta_tone', settings.canvasTone ?? 'crisp');
    localStorage.setItem('puncta_font_size', settings.fontSize ?? 'md');
  } catch {
    // Ignore storage errors in restricted environments
  }
}

/**
 * Checks all sheets with dailyReset=true and resets completed checkboxes when local date advances.
 */
export function applyDailyResets(
  state: PunctaState,
  todayKey: string = getLocalDateKey()
): { state: PunctaState; changedNoteIds: string[] } {
  const changedNoteIds: string[] = [];
  const nextNotes = state.meta.notes.map((note) => {
    if (!note.dailyReset || note.lastResetDate === todayKey) {
      return note;
    }
    changedNoteIds.push(note.id);
    return {
      ...note,
      lastResetDate: todayKey,
      updatedAt: Date.now(),
    };
  });

  if (changedNoteIds.length === 0) {
    return { state, changedNoteIds };
  }

  const nextContents: Record<string, string> = {};
  for (const note of nextNotes) {
    if (!isSafeRecordKey(note.id)) continue;
    nextContents[note.id] = Object.prototype.hasOwnProperty.call(state.contents, note.id)
      ? state.contents[note.id]
      : '';
  }
  for (const id of changedNoteIds) {
    if (!isSafeRecordKey(id)) continue;
    const { markdown } = resetCompletedTasks(nextContents[id] ?? '');
    nextContents[id] = markdown;
  }

  return {
    state: {
      meta: {
        ...state.meta,
        notes: nextNotes,
        updatedAt: Date.now(),
        writerId: TAB_WRITER_ID,
      },
      contents: nextContents,
      stats: state.stats,
    },
    changedNoteIds,
  };
}

/**
 * Merges local and synced PunctaState per note using per-note updatedAt timestamps.
 * Prevents a newer remote syncState.meta.updatedAt from wiping local notes when local storage
 * has overflowed Chrome Sync's 100 KB quota or has newer per-note edits.
 */
export function mergeStatesPerNote(
  localState: PunctaState,
  syncState: PunctaState,
  localHasSyncOverflow: boolean
): PunctaState {
  const localNotesById = new Map<string, NoteMeta>();
  for (const n of localState.meta.notes) {
    if (isSafeRecordKey(n.id)) localNotesById.set(n.id, n);
  }
  const syncNotesById = new Map<string, NoteMeta>();
  for (const n of syncState.meta.notes) {
    if (isSafeRecordKey(n.id)) syncNotesById.set(n.id, n);
  }

  const localMetaIsNewerOrOverflow =
    localHasSyncOverflow || localState.meta.updatedAt >= syncState.meta.updatedAt;

  const mergedNotes: NoteMeta[] = [];
  const mergedContents: Record<string, string> = {};
  const seenIds = new Set<string>();

  const primaryOrder = localMetaIsNewerOrOverflow
    ? [...localState.meta.notes, ...syncState.meta.notes]
    : [...syncState.meta.notes, ...localState.meta.notes];

  for (const candidate of primaryOrder) {
    const id = candidate.id;
    if (!isSafeRecordKey(id) || seenIds.has(id)) continue;
    seenIds.add(id);

    const localNote = localNotesById.get(id);
    const syncNote = syncNotesById.get(id);

    if (localNote && syncNote) {
      const localHasContent = Object.prototype.hasOwnProperty.call(localState.contents, id);
      const syncHasContent = Object.prototype.hasOwnProperty.call(syncState.contents, id);
      const useLocal =
        !syncHasContent || (localHasContent && localNote.updatedAt >= syncNote.updatedAt);
      const chosenNote = useLocal ? localNote : syncNote;
      const chosenContent = useLocal
        ? (localHasContent ? localState.contents[id] : '')
        : (syncHasContent ? syncState.contents[id] : '');
      mergedNotes.push(chosenNote);
      mergedContents[id] = chosenContent;
    } else if (localNote) {
      // Keep local-only note if local overflowed sync quota, local meta is newer, or note itself is newer than sync
      if (
        localHasSyncOverflow ||
        localState.meta.updatedAt >= syncState.meta.updatedAt ||
        localNote.updatedAt > syncState.meta.updatedAt
      ) {
        mergedNotes.push(localNote);
        mergedContents[id] = Object.prototype.hasOwnProperty.call(localState.contents, id)
          ? localState.contents[id]
          : '';
      }
    } else if (syncNote) {
      // Include sync-only note if sync meta is newer or the note itself is newer than local
      if (
        syncState.meta.updatedAt > localState.meta.updatedAt ||
        syncNote.updatedAt > localState.meta.updatedAt
      ) {
        mergedNotes.push(syncNote);
        mergedContents[id] = Object.prototype.hasOwnProperty.call(syncState.contents, id)
          ? syncState.contents[id]
          : '';
      }
    }
  }

  // Fallback safeguard: never return zero notes if local had notes
  if (mergedNotes.length === 0 && localState.meta.notes.length > 0) {
    for (const n of localState.meta.notes) {
      if (!isSafeRecordKey(n.id)) continue;
      mergedNotes.push(n);
      mergedContents[n.id] = Object.prototype.hasOwnProperty.call(localState.contents, n.id)
        ? localState.contents[n.id]
        : '';
    }
  }

  const normalizedNotes = mergedNotes.map((note, idx) => ({ ...note, order: idx }));
  const validIds = new Set(normalizedNotes.map((n) => n.id));
  const baseSettings = localMetaIsNewerOrOverflow
    ? localState.meta.settings
    : syncState.meta.settings;

  const settings = sanitizeSettings(
    baseSettings,
    normalizedNotes[0]?.id ?? 'today',
    validIds
  );

  return {
    meta: {
      version: 1,
      notes: normalizedNotes,
      settings,
      updatedAt: Math.max(localState.meta.updatedAt, syncState.meta.updatedAt),
      writerId: localMetaIsNewerOrOverflow ? localState.meta.writerId : syncState.meta.writerId,
    },
    contents: mergedContents,
    stats: mergeStatsRecords(localState.stats, syncState.stats),
  };
}

/**
 * Serializes the full PunctaState (notes, contents, settings, stats) into a portable JSON backup.
 */
export function serializeFullBackupJson(state: PunctaState): string {
  const safeContents: Record<string, string> = {};
  for (const note of state.meta.notes) {
    if (!isSafeRecordKey(note.id)) continue;
    safeContents[note.id] = Object.prototype.hasOwnProperty.call(state.contents, note.id)
      ? state.contents[note.id]
      : '';
  }

  const payload = {
    format: 'puncta-backup' as const,
    version: 1 as const,
    exportedAt: new Date().toISOString(),
    meta: state.meta,
    contents: safeContents,
    stats: state.stats,
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Strictly parses and validates a full Puncta JSON backup string.
 * Returns null if the JSON is malformed, fails schema validation, or contains unsafe keys.
 */
export function parseFullBackupJson(raw: string): PunctaState | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isPlainObject(parsed)) return null;
  if (parsed.format !== undefined && parsed.format !== 'puncta-backup') return null;
  if (parsed.version !== undefined && parsed.version !== 1) return null;

  const container = isPlainObject(parsed.state) ? parsed.state : parsed;

  const rawMeta = container.meta;
  const rawContents = container.contents;
  const rawStats = container.stats;

  if (!isPlainObject(rawMeta) || rawMeta.version !== 1) return null;
  if (!Array.isArray(rawMeta.notes) || rawMeta.notes.length === 0) return null;
  if (!isPlainObject(rawMeta.settings)) return null;
  if (!isPlainObject(rawContents) || hasForbiddenOwnKey(rawContents)) return null;

  const rawNotes = rawMeta.notes.slice(0, MAX_NOTE_TABS);
  const notes: NoteMeta[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < rawNotes.length; i += 1) {
    const sanitized = sanitizeNoteMeta(rawNotes[i], i);
    if (!sanitized || seenIds.has(sanitized.id)) {
      return null;
    }
    seenIds.add(sanitized.id);
    notes.push(sanitized);
  }

  for (const [k, v] of Object.entries(rawContents)) {
    if (!isSafeRecordKey(k) || typeof v !== 'string') {
      return null;
    }
  }

  const contents: Record<string, string> = {};
  for (const note of notes) {
    contents[note.id] = Object.prototype.hasOwnProperty.call(rawContents, note.id)
      ? (rawContents[note.id] as string)
      : '';
  }

  const stats = sanitizeStatsRecord(rawStats, false);
  if (!stats) return null;

  const settings = sanitizeSettings(rawMeta.settings, notes[0].id, seenIds);
  const updatedAt =
    typeof rawMeta.updatedAt === 'number' && Number.isFinite(rawMeta.updatedAt)
      ? rawMeta.updatedAt
      : Date.now();
  const writerId =
    typeof rawMeta.writerId === 'string' && rawMeta.writerId ? rawMeta.writerId : TAB_WRITER_ID;

  return {
    meta: {
      version: 1,
      notes,
      settings,
      updatedAt,
      writerId,
    },
    contents,
    stats,
  };
}

function hydrateFromFlatStorage(raw: Record<string, unknown>): PunctaState | null {
  const rawMeta = raw[META_STORAGE_KEY];
  if (!isPlainObject(rawMeta) || rawMeta.version !== 1 || !Array.isArray(rawMeta.notes)) {
    return null;
  }

  const notes: NoteMeta[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < rawMeta.notes.length; i += 1) {
    const note = sanitizeNoteMeta(rawMeta.notes[i], i);
    if (!note || seenIds.has(note.id)) continue;
    seenIds.add(note.id);
    notes.push(note);
  }

  if (notes.length === 0) {
    return null;
  }

  const hydratedNotes: NoteMeta[] = [];
  const contents: Record<string, string> = {};
  let intactCount = 0;
  for (const note of notes) {
    const assembled = reassembleNoteFromStorage(note.id, raw);
    if (assembled) {
      intactCount += 1;
      hydratedNotes.push(note);
      contents[note.id] = assembled.content;
    } else {
      // Keep note entry in meta with updatedAt=0 and omit from contents so mergeStatesPerNote
      // preserves valid local content instead of treating a missing sync chunk as a remote deletion.
      hydratedNotes.push({ ...note, updatedAt: 0 });
    }
  }

  if (intactCount === 0) {
    return null;
  }

  const settings = sanitizeSettings(rawMeta.settings, hydratedNotes[0].id, seenIds);
  const updatedAt =
    typeof rawMeta.updatedAt === 'number' && Number.isFinite(rawMeta.updatedAt)
      ? rawMeta.updatedAt
      : Date.now();
  const writerId =
    typeof rawMeta.writerId === 'string' && rawMeta.writerId ? rawMeta.writerId : TAB_WRITER_ID;

  const meta: MetaRecord = {
    version: 1,
    notes: hydratedNotes,
    settings,
    updatedAt,
    writerId,
  };

  const stats = sanitizeStatsRecord(raw[STATS_STORAGE_KEY], true) ?? createEmptyStats(TAB_WRITER_ID);

  return { meta, contents, stats };
}

function flattenStateToStorage(state: PunctaState): Record<string, unknown> {
  const flat: Record<string, unknown> = {
    [META_STORAGE_KEY]: state.meta,
    [STATS_STORAGE_KEY]: state.stats,
  };
  for (const note of state.meta.notes) {
    if (!isSafeRecordKey(note.id)) continue;
    const content = Object.prototype.hasOwnProperty.call(state.contents, note.id)
      ? state.contents[note.id]
      : '';
    const chunks = buildNoteChunkRecords(
      note.id,
      content,
      note.updatedAt,
      state.meta.writerId
    );
    Object.assign(flat, chunks);
  }
  return flat;
}

export class HybridStorageManager {
  private localTimer: number | null = null;
  private syncTimer: number | null = null;
  private latestState: PunctaState | null = null;
  private syncOverflow = false;
  private localWriteQueue: Promise<void> = Promise.resolve();
  private syncWriteQueue: Promise<void> = Promise.resolve();
  private onRemoteUpdate?: (state: PunctaState) => void;
  private onSyncStatus?: (status: SyncStatus) => void;
  private chromeListener:
    | ((changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void)
    | null = null;
  private windowListener: ((ev: StorageEvent) => void) | null = null;
  private pageHideListener: (() => void) | null = null;
  private visibilityListener: (() => void) | null = null;

  constructor(callbacks?: {
    onRemoteUpdate?: (state: PunctaState) => void;
    onSyncStatus?: (status: SyncStatus) => void;
  }) {
    this.onRemoteUpdate = callbacks?.onRemoteUpdate;
    this.onSyncStatus = callbacks?.onSyncStatus;
  }

  private enqueueLocalWrite(task: () => Promise<void>): Promise<void> {
    const next = this.localWriteQueue.then(task, task);
    this.localWriteQueue = next.catch(() => {});
    return next;
  }

  private enqueueSyncWrite(task: () => Promise<void>): Promise<void> {
    const next = this.syncWriteQueue.then(task, task);
    this.syncWriteQueue = next.catch(() => {});
    return next;
  }

  async load(): Promise<PunctaState> {
    if (!hasChromeStorage()) {
      const loaded = this.loadFromLocalFallback();
      const { state, changedNoteIds } = applyDailyResets(loaded);
      this.latestState = state;
      syncThemeCache(state.meta.settings);
      if (changedNoteIds.length > 0) {
        this.saveImmediateFallback(state);
      }
      this.emitStatus({
        state: 'local-only',
        bytesUsed: estimateTotalBytes(flattenStateToStorage(state)),
        quotaBytes: SYNC_QUOTA_BYTES,
        message: state.meta.settings.localOnly
          ? 'Local-only mode (Chrome Sync disabled)'
          : 'Local browser preview mode',
      });
      return state;
    }

    const localRaw = await chrome.storage.local.get(null);
    const localState = hydrateFromFlatStorage(localRaw);

    // If local-only mode is enabled, never read from or overwrite from chrome.storage.sync
    if (localState?.meta.settings.localOnly) {
      const { state, changedNoteIds } = applyDailyResets(localState);
      this.latestState = state;
      syncThemeCache(state.meta.settings);
      if (changedNoteIds.length > 0) {
        await this.flushToLocal(state);
      }
      const bytesUsed = estimateTotalBytes(flattenStateToStorage(state));
      this.emitStatus({
        state: 'local-only',
        bytesUsed,
        quotaBytes: SYNC_QUOTA_BYTES,
        message: 'Local-only mode (Chrome Sync disabled)',
      });
      return state;
    }

    const syncRaw = await chrome.storage.sync.get(null).catch(() => ({} as Record<string, unknown>));
    const syncState = hydrateFromFlatStorage(syncRaw);

    const localBytes = localState ? estimateTotalBytes(flattenStateToStorage(localState)) : 0;
    this.syncOverflow =
      Boolean(localRaw[SYNC_OVERFLOW_STORAGE_KEY]) || localBytes >= SYNC_QUOTA_BYTES - 1024;

    let chosen: PunctaState;
    let shouldPersistLocal = false;
    if (localState && syncState) {
      chosen = mergeStatesPerNote(localState, syncState, this.syncOverflow);
      shouldPersistLocal = true;
    } else if (syncState) {
      chosen = syncState;
      shouldPersistLocal = true;
    } else if (localState) {
      chosen = localState;
    } else {
      chosen = createDefaultState();
      shouldPersistLocal = true;
    }

    const { state, changedNoteIds } = applyDailyResets(chosen);
    this.latestState = state;
    syncThemeCache(state.meta.settings);

    const flat = flattenStateToStorage(state);
    const bytesUsed = estimateTotalBytes(flat);

    if (shouldPersistLocal || changedNoteIds.length > 0) {
      await this.flushToLocal(state);
    }

    if (state.meta.settings.localOnly) {
      this.emitStatus({
        state: 'local-only',
        bytesUsed,
        quotaBytes: SYNC_QUOTA_BYTES,
        message: 'Local-only mode (Chrome Sync disabled)',
      });
      return state;
    }

    if (!syncState || changedNoteIds.length > 0 || this.syncOverflow) {
      await this.flushToChromeSync(state);
    } else {
      this.emitStatus({
        state: bytesUsed >= SYNC_QUOTA_BYTES * SYNC_WARNING_RATIO ? 'quota-warning' : 'synced',
        bytesUsed,
        quotaBytes: SYNC_QUOTA_BYTES,
      });
    }

    return state;
  }

  subscribe(): void {
    if (hasChromeStorage()) {
      this.chromeListener = async (changes, areaName) => {
        if (areaName !== 'sync' && areaName !== 'local') return;
        // Ignore unrelated storage keys (e.g. puncta_pomodoro_v1)
        const relevantEntries = Object.entries(changes).filter(
          ([k]) =>
            k === META_STORAGE_KEY || k === STATS_STORAGE_KEY || k.startsWith(NOTE_KEY_PREFIX)
        );
        if (relevantEntries.length === 0) return;

        // Never apply remote sync updates when Local-only mode is active
        if (areaName === 'sync' && this.latestState?.meta.settings.localOnly) return;

        // Ignore our own writes by checking writerId in changed meta/chunks
        const values = relevantEntries.map(([, c]) => c.newValue);
        const allFromSelf =
          values.length > 0 &&
          values.every((v) => {
            if (!v || typeof v !== 'object') return false;
            const obj = v as Record<string, unknown>;
            return obj.writerId === TAB_WRITER_ID || obj.w === TAB_WRITER_ID;
          });
        if (allFromSelf) return;

        const raw =
          areaName === 'sync'
            ? await chrome.storage.sync.get(null)
            : await chrome.storage.local.get(null);
        const hydrated = hydrateFromFlatStorage(raw);
        if (!hydrated) return;

        if (this.latestState) {
          // Merge per note for both sync and local changes so concurrent edits across tabs never clobber different sheets
          const merged = mergeStatesPerNote(
            this.latestState,
            hydrated,
            areaName === 'sync' ? this.syncOverflow : false
          );
          if (
            merged.meta.updatedAt > this.latestState.meta.updatedAt ||
            this.hasStateDiff(this.latestState, merged)
          ) {
            this.latestState = merged;
            syncThemeCache(merged.meta.settings);
            if (areaName === 'sync') {
              void this.flushToLocal(merged);
            }
            this.onRemoteUpdate?.(merged);
          }
          return;
        }

        this.latestState = hydrated;
        syncThemeCache(hydrated.meta.settings);
        this.onRemoteUpdate?.(hydrated);
      };
      chrome.storage.onChanged.addListener(this.chromeListener);
    } else {
      this.windowListener = (ev: StorageEvent) => {
        if (ev.key !== LOCAL_FALLBACK_KEY || !ev.newValue) return;
        const parsed = parseFullBackupJson(ev.newValue);
        if (!parsed) return;
        if (parsed.meta.writerId === TAB_WRITER_ID) return;
        if (!this.latestState || parsed.meta.updatedAt > this.latestState.meta.updatedAt) {
          this.latestState = parsed;
          syncThemeCache(parsed.meta.settings);
          this.onRemoteUpdate?.(parsed);
        }
      };
      window.addEventListener('storage', this.windowListener);
    }

    if (typeof window !== 'undefined') {
      this.pageHideListener = () => {
        this.flushNow();
      };
      window.addEventListener('pagehide', this.pageHideListener);
    }
    if (typeof document !== 'undefined') {
      this.visibilityListener = () => {
        if (document.visibilityState === 'hidden') {
          this.flushNow();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }
  }

  flushNow(): void {
    if (!this.latestState) return;
    const state = this.latestState;

    const hadPendingLocal = this.localTimer !== null;
    if (this.localTimer !== null) {
      window.clearTimeout(this.localTimer);
      this.localTimer = null;
    }

    const hadPendingSync = this.syncTimer !== null;
    if (this.syncTimer !== null) {
      window.clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }

    if (hadPendingLocal) {
      if (hasChromeStorage()) {
        // Dispatch chrome.storage.local.set immediately on tab hide/close so the latest edit isn't dropped behind an async get()
        void chrome.storage.local.set(flattenStateToStorage(state));
      } else {
        this.saveImmediateFallback(state);
      }
    }
    if (hadPendingSync && hasChromeStorage() && !state.meta.settings.localOnly) {
      void this.flushToChromeSync(state);
    }
  }

  unsubscribe(): void {
    this.flushNow();
    if (this.chromeListener && hasChromeStorage()) {
      chrome.storage.onChanged.removeListener(this.chromeListener);
      this.chromeListener = null;
    }
    if (this.windowListener && typeof window !== 'undefined') {
      window.removeEventListener('storage', this.windowListener);
      this.windowListener = null;
    }
    if (this.pageHideListener && typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.pageHideListener);
      this.pageHideListener = null;
    }
    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
  }

  scheduleSave(nextState: PunctaState): void {
    const stamped: PunctaState = {
      ...nextState,
      meta: {
        ...nextState.meta,
        updatedAt: Date.now(),
        writerId: TAB_WRITER_ID,
      },
    };
    this.latestState = stamped;
    syncThemeCache(stamped.meta.settings);

    const bytesUsed = estimateTotalBytes(flattenStateToStorage(stamped));
    const isLocalOnly = Boolean(stamped.meta.settings.localOnly);

    if (isLocalOnly) {
      if (this.syncTimer !== null) {
        window.clearTimeout(this.syncTimer);
        this.syncTimer = null;
      }
      this.emitStatus({
        state: 'local-only',
        bytesUsed,
        quotaBytes: SYNC_QUOTA_BYTES,
        message: 'Local-only mode (Chrome Sync disabled)',
      });
    } else {
      this.emitStatus({
        state: hasChromeStorage() ? 'saving' : 'local-only',
        bytesUsed,
        quotaBytes: SYNC_QUOTA_BYTES,
      });
    }

    if (this.localTimer !== null) window.clearTimeout(this.localTimer);
    this.localTimer = window.setTimeout(() => {
      this.localTimer = null;
      void this.flushToLocal(this.latestState ?? stamped);
    }, LOCAL_DEBOUNCE_MS);

    if (hasChromeStorage() && !isLocalOnly) {
      if (this.syncTimer !== null) window.clearTimeout(this.syncTimer);
      this.syncTimer = window.setTimeout(() => {
        this.syncTimer = null;
        void this.flushToChromeSync(this.latestState ?? stamped);
      }, SYNC_DEBOUNCE_MS);
    }
  }

  private flushToLocal(state: PunctaState): Promise<void> {
    return this.enqueueLocalWrite(async () => {
      if (!hasChromeStorage()) {
        this.saveImmediateFallback(state);
        return;
      }
      // If a newer state was already written (e.g. via flushNow), skip stale write/cleanup
      if (this.latestState && this.latestState.meta.updatedAt > state.meta.updatedAt) {
        return;
      }
      const flat = flattenStateToStorage(state);
      // Write new chunks first so an interrupted write never leaves meta pointing to deleted chunks
      await chrome.storage.local.set(flat);
      if (this.latestState && this.latestState.meta.updatedAt > state.meta.updatedAt) {
        return;
      }
      const existing = await chrome.storage.local.get(null);
      const staleKeys = this.collectStaleKeys(state, Object.keys(existing));
      if (staleKeys.length > 0) {
        await chrome.storage.local.remove(staleKeys);
      }
    });
  }

  private setSyncOverflowFlag(overflow: boolean): Promise<void> {
    this.syncOverflow = overflow;
    if (!hasChromeStorage()) return Promise.resolve();
    return this.enqueueLocalWrite(async () => {
      if (overflow) {
        await chrome.storage.local.set({ [SYNC_OVERFLOW_STORAGE_KEY]: true });
      } else {
        await chrome.storage.local.remove(SYNC_OVERFLOW_STORAGE_KEY);
      }
    });
  }

  private flushToChromeSync(state: PunctaState): Promise<void> {
    return this.enqueueSyncWrite(async () => {
      if (!hasChromeStorage()) return;
      const flat = flattenStateToStorage(state);
      const bytesUsed = estimateTotalBytes(flat);

      if (state.meta.settings.localOnly) {
        this.emitStatus({
          state: 'local-only',
          bytesUsed,
          quotaBytes: SYNC_QUOTA_BYTES,
          message: 'Local-only mode (Chrome Sync disabled)',
        });
        return;
      }

      const flatEntries = Object.entries(flat);
      const exceedsItemBytes = flatEntries.some(
        ([k, v]) => estimateItemBytes(k, v) > SYNC_ITEM_MAX_BYTES
      );
      const exceedsKeyCount = flatEntries.length > SYNC_MAX_ITEMS;

      if (bytesUsed >= SYNC_QUOTA_BYTES - 1024 || exceedsItemBytes || exceedsKeyCount) {
        await this.setSyncOverflowFlag(true);
        this.emitStatus({
          state: 'local-only',
          bytesUsed,
          quotaBytes: SYNC_QUOTA_BYTES,
          message: exceedsItemBytes
            ? 'Chrome Sync per-item 8 KB limit reached. Saved locally — export .md to archive old notes.'
            : exceedsKeyCount
              ? 'Chrome Sync 512-item limit reached. Saved locally — export .md to archive old notes.'
              : 'Chrome Sync 100 KB limit reached. Saved locally — export .md to archive old notes.',
        });
        return;
      }

      try {
        const existing = await chrome.storage.sync.get(null);
        const staleKeys = this.collectStaleKeys(state, Object.keys(existing));
        // Write new chunks BEFORE removing stale keys so a failed set() never leaves meta pointing to missing chunks.
        // If set() hits transient quota while shrinking, remove stale keys and retry once.
        try {
          await chrome.storage.sync.set(flat);
          if (staleKeys.length > 0) {
            await chrome.storage.sync.remove(staleKeys);
          }
        } catch (firstErr) {
          const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
          const isQuotaError = /quota|bytes|max_items/i.test(errMsg);
          if (isQuotaError && staleKeys.length > 0) {
            await chrome.storage.sync.remove(staleKeys);
            await chrome.storage.sync.set(flat);
          } else {
            throw firstErr;
          }
        }

        if (this.syncOverflow) {
          await this.setSyncOverflowFlag(false);
        }

        this.emitStatus({
          state: bytesUsed >= SYNC_QUOTA_BYTES * SYNC_WARNING_RATIO ? 'quota-warning' : 'synced',
          bytesUsed,
          quotaBytes: SYNC_QUOTA_BYTES,
          message:
            bytesUsed >= SYNC_QUOTA_BYTES * SYNC_WARNING_RATIO
              ? 'Approaching Chrome Sync 100 KB limit'
              : undefined,
        });
      } catch {
        // Rate limit or transient quota failure: data is already safely in chrome.storage.local
        await this.setSyncOverflowFlag(true);
        this.emitStatus({
          state: 'local-only',
          bytesUsed,
          quotaBytes: SYNC_QUOTA_BYTES,
          message: 'Saved locally (Chrome Sync paused temporarily)',
        });
      }
    });
  }

  private collectStaleKeys(state: PunctaState, existingKeys: string[]): string[] {
    const activeIds = new Set(state.meta.notes.map((n) => n.id));
    const stale: string[] = [];

    for (const note of state.meta.notes) {
      if (!isSafeRecordKey(note.id)) continue;
      const content = Object.prototype.hasOwnProperty.call(state.contents, note.id)
        ? state.contents[note.id]
        : '';
      const chunks = buildNoteChunkRecords(
        note.id,
        content,
        note.updatedAt,
        state.meta.writerId
      );
      stale.push(...findStaleChunkKeys(note.id, existingKeys, Object.keys(chunks).length));
    }

    // Remove chunks belonging to deleted notes
    for (const key of existingKeys) {
      const parsed = parseNoteChunkKey(key);
      if (parsed && !activeIds.has(parsed.noteId)) {
        stale.push(key);
      }
    }

    return stale;
  }

  private hasStateDiff(prev: PunctaState, next: PunctaState): boolean {
    if (prev.meta.notes.length !== next.meta.notes.length) return true;
    for (let i = 0; i < prev.meta.notes.length; i += 1) {
      const a = prev.meta.notes[i];
      const b = next.meta.notes[i];
      if (a.id !== b.id || a.title !== b.title || a.updatedAt !== b.updatedAt) return true;
      if ((prev.contents[a.id] ?? '') !== (next.contents[b.id] ?? '')) return true;
    }
    return false;
  }

  private loadFromLocalFallback(): PunctaState {
    try {
      const raw = localStorage.getItem(LOCAL_FALLBACK_KEY);
      if (raw) {
        const parsed = parseFullBackupJson(raw);
        if (parsed) return parsed;
        // Gracefully migrate legacy fallback payloads that predate stats_v1
        const obj = JSON.parse(raw);
        if (isPlainObject(obj) && isPlainObject(obj.meta) && isPlainObject(obj.contents)) {
          const migrated = parseFullBackupJson(
            JSON.stringify({
              meta: obj.meta,
              contents: obj.contents,
              stats: createEmptyStats(TAB_WRITER_ID),
            })
          );
          if (migrated) return migrated;
        }
      }
    } catch {
      // Fall through to default state
    }
    const def = createDefaultState();
    this.saveImmediateFallback(def);
    return def;
  }

  private saveImmediateFallback(state: PunctaState): void {
    try {
      localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors in fallback mode
    }
  }

  private emitStatus(status: SyncStatus): void {
    this.onSyncStatus?.(status);
  }
}
