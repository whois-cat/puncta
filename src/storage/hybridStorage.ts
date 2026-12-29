import {
  type AppSettings,
  type BookmarkGroup,
  type CanvasTone,
  type DayStartHour,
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
import { getLocalDateKey, isAccentPreset, isSafeUrl, isValidHexColor } from '../utils/urlGuard';
import { resetCompletedTasks } from './markdownCodec';
import {
  STATS_STORAGE_KEY,
  createEmptyStats,
  fitStatsForSync,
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
import { IS_FIREFOX, SYNC_NAME } from '../utils/browser';

const LOCAL_FALLBACK_KEY = 'puncta_fallback_state_v1';
const SYNC_OVERFLOW_STORAGE_KEY = 'puncta_sync_overflow_v1';
const LOCAL_DEBOUNCE_MS = 250;
const SYNC_DEBOUNCE_MS = 1500;
const MAX_NOTE_TITLE_LENGTH = 80;
const MAX_ZEN_ANCHOR_LENGTH = 240;
const SYNC_MAX_ITEMS = 512;
const SYNC_STATS_MAX_BYTES = SYNC_ITEM_MAX_BYTES - 64;
const MAX_IMPORTED_NOTES = 50;
const MAX_TOMBSTONES = 50;
const INCOMPLETE_CHUNK_GRACE_MS = 60_000;
const INCOMPLETE_SEEN_STORAGE_KEY = 'puncta_sync_incomplete_v1';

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

function sanitizePinnedUrls(raw: unknown, pinnedPageIds: unknown): Record<string, string> {
  if (!isPlainObject(raw)) return {};
  const pins = new Set(sanitizeStringArray(pinnedPageIds));
  return Object.fromEntries(
    Object.entries(raw).filter(
      (entry): entry is [string, string] =>
        isSafeRecordKey(entry[0]) &&
        pins.has(entry[0]) &&
        typeof entry[1] === 'string' &&
        isSafeUrl(entry[1])
    )
  );
}

function sanitizeTombstones(raw: unknown): Record<string, number> {
  if (!isPlainObject(raw)) return {};
  const entries = Object.entries(raw).filter(
    (entry): entry is [string, number] =>
      isSafeRecordKey(entry[0]) &&
      isValidNoteIdLength(entry[0]) &&
      typeof entry[1] === 'number' &&
      Number.isFinite(entry[1])
  );
  // Keep the newest ones: meta has to fit Chrome Sync's 8 KB per-item limit
  return Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, MAX_TOMBSTONES));
}

function mergeTombstones(
  a: Record<string, number> = {},
  b: Record<string, number> = {}
): Record<string, number> {
  const merged = { ...a };
  for (const [id, deletedAt] of Object.entries(b)) {
    merged[id] = Math.max(merged[id] ?? 0, deletedAt);
  }
  return sanitizeTombstones(merged);
}

/** Records deletions for notes that were in `before` and are gone from `after`. */
export function recordDeletedNotes(
  before: MetaRecord,
  after: ReadonlyArray<NoteMeta>,
  now: number = Date.now()
): Record<string, number> {
  const remaining = new Set(after.map((n) => n.id));
  const removed = before.notes.filter((n) => !remaining.has(n.id)).map((n) => [n.id, now]);
  return mergeTombstones(before.deletedNotes, Object.fromEntries(removed));
}

/**
 * Turns a parsed backup into the current state. Restoring is an edit made now, names and Daily
 * switches included; otherwise newer copies in other tabs or devices would undo it.
 */
export function restoreBackup(
  current: PunctaState,
  backup: PunctaState,
  now: number = Date.now()
): PunctaState {
  // A backup without pins, e.g. from another device, is no reason to lose the ones here
  const pins = backup.meta.settings.pinnedPageIds?.length ? backup : current;
  const { pinnedPageIds, pinnedUrls, pinnedGroups } = pins.meta.settings;
  return {
    meta: {
      ...backup.meta,
      notes: backup.meta.notes.map((n) => ({ ...n, updatedAt: now, titleUpdatedAt: now })),
      settings: {
        ...backup.meta.settings,
        pinnedPageIds,
        pinnedUrls,
        pinnedGroups,
        localOnly: current.meta.settings.localOnly,
        syncPending: current.meta.settings.syncPending,
      },
      deletedNotes: recordDeletedNotes(current.meta, backup.meta.notes, now - 1),
      updatedAt: now,
      writerId: TAB_WRITER_ID,
    },
    contents: backup.contents,
    stats: {
      ...backup.stats,
      updatedAt: now,
      writerId: TAB_WRITER_ID,
    },
  };
}

function settingsTimestamp(meta: MetaRecord): number {
  return meta.settingsUpdatedAt ?? meta.updatedAt;
}

function sanitizeSettings(raw: unknown): AppSettings {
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

  const dayStartHour: DayStartHour =
    obj.dayStartHour === 0 || obj.dayStartHour === 3 || obj.dayStartHour === 4 || obj.dayStartHour === 5
      ? obj.dayStartHour
      : 4;

  const zenScale: StatsScale =
    typeof obj.zenScale === 'string' && VALID_STATS_SCALES.has(obj.zenScale as StatsScale)
      ? (obj.zenScale as StatsScale)
      : 'year';

  return {
    theme,
    canvasTone,
    fontSize,
    accent,
    defaultView,
    dayStartHour,
    hoverSwitchTabs: Boolean(obj.hoverSwitchTabs),
    zenScale,
    zenAnchor: typeof obj.zenAnchor === 'string' ? obj.zenAnchor.slice(0, MAX_ZEN_ANCHOR_LENGTH) : '',
    zenShowQuoteFallback: Boolean(obj.zenShowQuoteFallback),
    pinnedPageIds: sanitizeStringArray(obj.pinnedPageIds),
    pinnedUrls: sanitizePinnedUrls(obj.pinnedUrls, obj.pinnedPageIds),
    enablePinnedGroups:
      obj.enablePinnedGroups === undefined ? true : Boolean(obj.enablePinnedGroups),
    pinnedGroupsLayout:
      obj.pinnedGroupsLayout === 'pods' || obj.pinnedGroupsLayout === 'dock'
        ? obj.pinnedGroupsLayout
        : 'rail',
    pinnedRailSide: obj.pinnedRailSide === 'right' ? 'right' : 'left',
    pinnedGroups: sanitizeBookmarkGroups(obj.pinnedGroups),
    hideQuickSitesSection: Boolean(obj.hideQuickSitesSection),
    showBookmarkToTaskAction: Boolean(obj.showBookmarkToTaskAction),
    localOnly: Boolean(obj.localOnly),
    syncPending: Boolean(obj.syncPending),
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
  const titleUpdatedAt =
    typeof raw.titleUpdatedAt === 'number' && Number.isFinite(raw.titleUpdatedAt)
      ? raw.titleUpdatedAt
      : undefined;

  return {
    id: raw.id,
    title,
    order,
    dailyReset,
    lastResetDate,
    updatedAt,
    ...(titleUpdatedAt !== undefined ? { titleUpdatedAt } : {}),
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

  let cleanByDevice: StatsRecord['byDevice'];
  if (isPlainObject(raw.byDevice) && !hasForbiddenOwnKey(raw.byDevice)) {
    const devMap: NonNullable<StatsRecord['byDevice']> = {};
    for (const [devId, rawBucket] of Object.entries(raw.byDevice)) {
      if (!isSafeRecordKey(devId) || devId.length > 64 || !isPlainObject(rawBucket)) continue;
      if (typeof rawBucket.updatedAt !== 'number' || !Number.isFinite(rawBucket.updatedAt)) continue;
      if (!isPlainObject(rawBucket.byDate) || hasForbiddenOwnKey(rawBucket.byDate)) continue;
      const devDates: Record<string, number> = {};
      for (const [dateKey, val] of Object.entries(rawBucket.byDate)) {
        if (isValidStatsDateKey(dateKey) && typeof val === 'number' && Number.isFinite(val)) {
          devDates[dateKey] = Math.floor(val);
        }
      }
      if (Object.keys(devDates).length > 0) {
        devMap[devId] = { updatedAt: rawBucket.updatedAt, byDate: devDates };
      }
    }
    if (Object.keys(devMap).length > 0) {
      cleanByDevice = devMap;
    }
  }

  const finalByDate = pruneByClock ? pruneOldStats(cleanByDate) : cleanByDate;
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now();
  const writerId = typeof raw.writerId === 'string' && raw.writerId ? raw.writerId : TAB_WRITER_ID;

  return {
    version: 1,
    byDate: finalByDate,
    ...(cleanByDevice ? { byDevice: cleanByDevice } : {}),
    updatedAt,
    writerId,
  };
}

/**
 * Starter content for a fresh install. Timestamps are 0 because nobody has edited it yet:
 * any real note arriving later from Chrome Sync must win.
 */
export function createDefaultState(): PunctaState {
  const now = 0;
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
    dayStartHour: 4,
    hoverSwitchTabs: false,
    zenScale: 'year',
    zenAnchor: '',
    zenShowQuoteFallback: false,
    pinnedPageIds: [],
    pinnedUrls: {},
    enablePinnedGroups: true,
    pinnedGroupsLayout: 'rail',
    pinnedRailSide: 'left',
    pinnedGroups: [],
    hideQuickSitesSection: false,
    showBookmarkToTaskAction: false,
    localOnly: false,
    syncPending: true,
  };

  const contents: Record<string, string> = {
    today: [
      '# Today',
      '',
      '> One to three real tasks. The other 14 can wait.',
      '',
      '- [ ] Send the invoice **before** opening youtube',
      '- [ ] Reply to Sam. *Two sentences, not an essay*',
      '- [ ] 25 minutes on the slides, then a break',
      '- [x] Make the bed',
      '',
      '---',
      '',
      '<details>',
      '<summary>If I get stuck</summary>',
      '',
      '1. Drink some water',
      '2. Do the smallest possible step',
      '3. Press `⌘.` or `Ctrl+.` and start the timer',
      '</details>',
      '',
      '<details>',
      '<summary>Handy shortcuts</summary>',
      '',
      '- `/` on an empty line adds a task, toggle, quote, code block or divider',
      '- `⌘K` or `Ctrl+K` searches sheets, tasks and bookmarks',
      '- `⌘.` or `Ctrl+.` hides everything but the timer and your dots',
      '- `Alt+B` switches between **Notes** and **Bookmarks**',
      '</details>',
    ].join('\n'),
    routine: [
      '# Routine',
      '',
      "> **Daily** is on, so this clears itself every morning. Missed a day? Nobody's counting.",
      '',
      '## Morning',
      '- [ ] Meds, *then* coffee',
      '- [ ] Open the curtains',
      '- [ ] Pick **one** main thing for today',
      '',
      '## Evening',
      '- [ ] Empty the inbox sheet',
      '- [ ] Close the tabs I\'m "totally going to read"',
      '- [ ] Phone charges **outside** the bedroom',
    ].join('\n'),
    inbox: [
      '# Inbox',
      '',
      '> Something popped into your head? Write it down, go back. Google it later.',
      '',
      '- [ ] Why do cats hate closed doors?',
      '- [ ] Book the dentist. **Actually** book it',
      '- [ ] That song from the cafe, *something about rain*',
      '- [ ] Return the shoes by friday',
      '- [x] Look up how long bread lasts',
    ].join('\n'),
    ideas: [
      '# Ideas',
      '',
      "> Parking lot for side projects. They'll still be here tomorrow.",
      '',
      '- **Plant app** that sends guilt trips from the plant',
      '- Newsletter about *very* small museums',
      '- ~~Learn the accordion~~ Not this month',
      '- Want these as files? Hit `.md` in the bottom-right corner',
      '',
      '<details>',
      '<summary>Plant app, version 0.1</summary>',
      '',
      '1. One plant',
      '2. One button: `I watered it`',
      '3. Stop there',
      '</details>',
      '',
      '```js',
      'const nextProject = ideas.find((idea) => idea.isTiny);',
      '```',
    ].join('\n'),
  };

  return {
    meta: {
      version: 1,
      notes,
      settings,
      settingsUpdatedAt: now,
      deletedNotes: {},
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
 * updatedAt stays as is: a reset is not a user edit, so it must not beat newer text from
 * another device. Every device runs the same reset after merging, so they still converge.
 */
export function applyDailyResets(
  state: PunctaState,
  todayKey?: string
): { state: PunctaState; changedNoteIds: string[] } {
  const effectiveToday =
    todayKey ?? getLocalDateKey(new Date(), state.meta.settings.dayStartHour ?? 4);
  const changedNoteIds: string[] = [];
  const nextNotes = state.meta.notes.map((note) => {
    if (!note.dailyReset || note.lastResetDate >= effectiveToday) {
      return note;
    }
    changedNoteIds.push(note.id);
    return {
      ...note,
      lastResetDate: effectiveToday,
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
 * A note present on one side only is kept unless a tombstone says it was deleted afterwards.
 * Untouched starter notes (updatedAt 0) are dropped once the other side has notes of its own.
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

  const deletedNotes = mergeTombstones(localState.meta.deletedNotes, syncState.meta.deletedNotes);
  const isDeleted = (note: NoteMeta) =>
    Object.prototype.hasOwnProperty.call(deletedNotes, note.id) &&
    deletedNotes[note.id] >= note.updatedAt;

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
      const useLocalContent =
        !syncHasContent ||
        (localHasContent &&
          (localNote.updatedAt !== syncNote.updatedAt
            ? localNote.updatedAt > syncNote.updatedAt
            : localNote.lastResetDate >= syncNote.lastResetDate));

      const localTitleTs = localNote.titleUpdatedAt ?? 0;
      const syncTitleTs = syncNote.titleUpdatedAt ?? 0;
      const useLocalMeta =
        localTitleTs > 0 || syncTitleTs > 0
          ? localTitleTs >= syncTitleTs
          : useLocalContent;

      const contentNote = useLocalContent ? localNote : syncNote;
      const metaNote = useLocalMeta ? localNote : syncNote;
      const effectiveUpdatedAt = Math.max(contentNote.updatedAt, metaNote.titleUpdatedAt ?? 0);
      if (
        Object.prototype.hasOwnProperty.call(deletedNotes, id) &&
        deletedNotes[id] >= effectiveUpdatedAt
      ) {
        continue;
      }

      // Keep lastResetDate paired with contentNote so a stale titleUpdatedAt never reverts
      // today's reset date and wipes checkboxes checked today, while still allowing overdue
      // edits from last night to reset via applyDailyResets.
      const mergedNote: NoteMeta = {
        ...contentNote,
        title: metaNote.title,
        dailyReset: metaNote.dailyReset,
        // Daily was just turned on elsewhere: its start date applies, or today's checks would be cleared
        lastResetDate:
          metaNote.dailyReset &&
          !contentNote.dailyReset &&
          metaNote.lastResetDate > contentNote.lastResetDate
            ? metaNote.lastResetDate
            : contentNote.lastResetDate,
        ...(metaNote.titleUpdatedAt !== undefined ? { titleUpdatedAt: metaNote.titleUpdatedAt } : {}),
      };
      const chosenContent = useLocalContent
        ? (localHasContent ? localState.contents[id] : '')
        : (syncHasContent ? syncState.contents[id] : '');
      mergedNotes.push(mergedNote);
      mergedContents[id] = chosenContent;
    } else {
      const source = localNote ? localState : syncState;
      // Without content the note is still arriving; it joins once its chunks are complete
      if (!Object.prototype.hasOwnProperty.call(source.contents, id)) continue;
      if (candidate.updatedAt === 0 || isDeleted(candidate)) continue;
      mergedNotes.push(candidate);
      mergedContents[id] = source.contents[id];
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
  const settingsSource =
    settingsTimestamp(localState.meta) >= settingsTimestamp(syncState.meta) ? localState : syncState;

  return {
    meta: {
      version: 1,
      notes: normalizedNotes,
      settings: sanitizeSettings(settingsSource.meta.settings),
      settingsUpdatedAt: settingsTimestamp(settingsSource.meta),
      deletedNotes,
      updatedAt: Math.max(localState.meta.updatedAt, syncState.meta.updatedAt),
      writerId: localMetaIsNewerOrOverflow ? localState.meta.writerId : syncState.meta.writerId,
    },
    contents: mergedContents,
    stats: mergeStatsRecords(localState.stats, syncState.stats),
  };
}

/**
 * Chrome bookmark ids are local to a profile, and Local-only mode is a per-device choice,
 * so these settings never travel through Chrome Sync. Data already in Chrome Sync means the
 * user agreed to it on another device, so there is nothing left to ask here.
 */
function withDeviceSettings(state: PunctaState, device?: AppSettings): PunctaState {
  return {
    ...state,
    meta: {
      ...state.meta,
      settings: {
        ...state.meta.settings,
        pinnedPageIds: device?.pinnedPageIds ?? [],
        pinnedUrls: device?.pinnedUrls ?? {},
        pinnedGroups: device?.pinnedGroups ?? [],
        localOnly: device?.localOnly ?? false,
        syncPending: false,
      },
    },
  };
}

/** Merges a Chrome Sync snapshot into this device's state, then applies any due daily reset. */
export function mergeRemoteState(
  local: PunctaState,
  remote: PunctaState,
  localHasSyncOverflow: boolean
): PunctaState {
  const merged = mergeStatesPerNote(local, remote, localHasSyncOverflow);
  return applyDailyResets(withDeviceSettings(merged, local.meta.settings)).state;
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

  const rawNotes = rawMeta.notes.slice(0, MAX_IMPORTED_NOTES);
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

  const settings = sanitizeSettings(rawMeta.settings);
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
      settingsUpdatedAt:
        typeof rawMeta.settingsUpdatedAt === 'number' && Number.isFinite(rawMeta.settingsUpdatedAt)
          ? rawMeta.settingsUpdatedAt
          : updatedAt,
      deletedNotes: sanitizeTombstones(rawMeta.deletedNotes),
      updatedAt,
      writerId,
    },
    contents,
    stats,
  };
}

interface HydratedStorageResult {
  state: PunctaState;
  hasCompleteNotes: boolean;
  metaNotesById: Map<string, NoteMeta>;
  incompleteNoteIds: Set<string>;
}

function hydrateFromFlatStorageDetailed(raw: Record<string, unknown>): HydratedStorageResult | null {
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
  const metaNotesById = new Map<string, NoteMeta>();
  const contents: Record<string, string> = {};
  const incompleteNoteIds = new Set<string>();
  const settings = sanitizeSettings(rawMeta.settings);
  let intactCount = 0;
  for (const metaNote of notes) {
    const assembled = reassembleNoteFromStorage(metaNote.id, raw);
    let note = metaNote;
    if (assembled && assembled.updatedAt > metaNote.updatedAt) {
      // meta_v1 is one item shared by all writers, so one that had not seen this text yet may
      // have written it last. The text knows its own revision, and the day it belongs to.
      const editedOn = getLocalDateKey(
        new Date(Math.min(assembled.updatedAt, Date.now())),
        settings.dayStartHour ?? 4
      );
      note = {
        ...metaNote,
        updatedAt: assembled.updatedAt,
        lastResetDate:
          editedOn > metaNote.lastResetDate ? editedOn : metaNote.lastResetDate,
      };
    }
    metaNotesById.set(note.id, note);
    if (assembled && assembled.updatedAt === note.updatedAt) {
      intactCount += 1;
      hydratedNotes.push(note);
      contents[note.id] = assembled.content;
    } else {
      // Chunks are missing, mixed across revisions, or still older than meta_v1.
      // Keep the note's real meta timestamp and omit from contents so local content is preserved
      // and flushToChromeSync can protect arriving chunks without blocking healthy notes.
      incompleteNoteIds.add(note.id);
      hydratedNotes.push(note);
    }
  }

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
    settingsUpdatedAt:
      typeof rawMeta.settingsUpdatedAt === 'number' && Number.isFinite(rawMeta.settingsUpdatedAt)
        ? rawMeta.settingsUpdatedAt
        : updatedAt,
    deletedNotes: sanitizeTombstones(rawMeta.deletedNotes),
    updatedAt,
    writerId,
  };

  const stats = sanitizeStatsRecord(raw[STATS_STORAGE_KEY], true) ?? createEmptyStats(TAB_WRITER_ID);

  return {
    state: { meta, contents, stats },
    hasCompleteNotes: intactCount > 0,
    metaNotesById,
    incompleteNoteIds,
  };
}

function hydrateFromFlatStorage(raw: Record<string, unknown>): PunctaState | null {
  const res = hydrateFromFlatStorageDetailed(raw);
  return res && res.hasCompleteNotes ? res.state : null;
}

/** Whether `known` already holds exactly this revision of the note, text included. */
function hasSameText(known: PunctaState | null, state: PunctaState, note: NoteMeta): boolean {
  return (
    known !== null &&
    Object.prototype.hasOwnProperty.call(known.contents, note.id) &&
    known.contents[note.id] === state.contents[note.id] &&
    known.meta.notes.some((n) => n.id === note.id && n.updatedAt === note.updatedAt)
  );
}

/**
 * True if `state` holds a newer edit that `cloud` lacks, e.g. because another device wrote its
 * own list over ours. Strictly newer only, so two devices can never keep answering each other.
 */
function hasNewerThanCloud(state: PunctaState, cloud: PunctaState): boolean {
  const cloudNotes = new Map(cloud.meta.notes.map((n) => [n.id, n]));
  const cloudDeleted = cloud.meta.deletedNotes ?? {};
  // Older buckets may be missing from the cloud on purpose: pruned or trimmed to fit
  const recent = Date.now() - 48 * 3_600_000;
  return (
    settingsTimestamp(state.meta) > settingsTimestamp(cloud.meta) ||
    Object.entries(state.stats.byDevice ?? {}).some(
      ([id, bucket]) =>
        bucket.updatedAt > recent && bucket.updatedAt > (cloud.stats.byDevice?.[id]?.updatedAt ?? 0)
    ) ||
    state.meta.notes.some((note) => {
      const other = cloudNotes.get(note.id);
      if (!other) return note.updatedAt > (cloudDeleted[note.id] ?? 0);
      return (
        note.updatedAt > other.updatedAt ||
        (note.titleUpdatedAt ?? 0) > (other.titleUpdatedAt ?? 0) ||
        (note.updatedAt === other.updatedAt && note.lastResetDate > other.lastResetDate)
      );
    }) ||
    Object.entries(state.meta.deletedNotes ?? {}).some(([id, at]) => {
      const other = cloudNotes.get(id);
      return other !== undefined && at >= other.updatedAt && at > (cloudDeleted[id] ?? 0);
    })
  );
}

/** `known` is what the storage area already holds; notes it has in the same revision are left out. */
function flattenStateToStorage(
  state: PunctaState,
  known: PunctaState | null = null
): Record<string, unknown> {
  // Always sign with this tab's id: a merged state may carry another writer's id, and that
  // writer would then skip the update as its own
  const flat: Record<string, unknown> = {
    [META_STORAGE_KEY]: { ...state.meta, writerId: TAB_WRITER_ID },
    [STATS_STORAGE_KEY]: state.stats,
  };
  for (const note of state.meta.notes) {
    if (!isSafeRecordKey(note.id) || hasSameText(known, state, note)) continue;
    const content = Object.prototype.hasOwnProperty.call(state.contents, note.id)
      ? state.contents[note.id]
      : '';
    const chunks = buildNoteChunkRecords(
      note.id,
      content,
      note.updatedAt,
      TAB_WRITER_ID
    );
    Object.assign(flat, chunks);
  }
  return flat;
}

export class HybridStorageManager {
  private localTimer: number | null = null;
  private syncTimer: number | null = null;
  private repairTimer: number | null = null;
  private latestState: PunctaState | null = null;
  private syncOverflow = false;
  /** What chrome.storage.local held when this tab last read or wrote it. */
  private savedState: PunctaState | null = null;
  /** The newest edit made in this tab that storage has not confirmed yet. */
  private unconfirmedState: PunctaState | null = null;
  private incompleteFirstSeen = new Map<string, number>();
  private localWriteQueue: Promise<void> = Promise.resolve();
  private syncWriteQueue: Promise<void> = Promise.resolve();
  private onRemoteUpdate?: (state: PunctaState) => void;
  private onSyncStatus?: (status: SyncStatus) => void;
  private onLocalSaveFailed?: (failed: boolean) => void;
  private chromeListener:
    | ((changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void)
    | null = null;
  private windowListener: ((ev: StorageEvent) => void) | null = null;
  private pageHideListener: (() => void) | null = null;
  private visibilityListener: (() => void) | null = null;

  constructor(callbacks?: {
    onRemoteUpdate?: (state: PunctaState) => void;
    onSyncStatus?: (status: SyncStatus) => void;
    onLocalSaveFailed?: (failed: boolean) => void;
  }) {
    this.onRemoteUpdate = callbacks?.onRemoteUpdate;
    this.onSyncStatus = callbacks?.onSyncStatus;
    this.onLocalSaveFailed = callbacks?.onLocalSaveFailed;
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
          ? `Local-only mode (${SYNC_NAME} disabled)`
          : 'Local browser preview mode',
      });
      return state;
    }

    const localRaw = await chrome.storage.local.get(null);
    const localState = hydrateFromFlatStorage(localRaw);
    this.savedState = localState;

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
        message: `Local-only mode (${SYNC_NAME} disabled)`,
      });
      return state;
    }

    const seen = localRaw[INCOMPLETE_SEEN_STORAGE_KEY];
    if (isPlainObject(seen)) {
      for (const [key, at] of Object.entries(seen)) {
        if (typeof at === 'number' && Number.isFinite(at)) this.incompleteFirstSeen.set(key, at);
      }
    }

    const syncRaw = await chrome.storage.sync.get(null).catch(() => ({} as Record<string, unknown>));
    const syncState = hydrateFromFlatStorage(syncRaw);

    const localBytes = localState ? estimateTotalBytes(flattenStateToStorage(localState)) : 0;
    this.syncOverflow =
      Boolean(localRaw[SYNC_OVERFLOW_STORAGE_KEY]) || localBytes >= SYNC_QUOTA_BYTES - 1024;

    let chosen: PunctaState;
    let shouldPersistLocal = false;
    if (localState && syncState) {
      chosen = mergeRemoteState(localState, syncState, this.syncOverflow);
      shouldPersistLocal = this.bringsChanges(localState, chosen);
    } else if (syncState) {
      // Sheets whose text has not arrived stay out until it does, rather than showing up empty
      const arrived = syncState.meta.notes.filter((n) =>
        Object.prototype.hasOwnProperty.call(syncState.contents, n.id)
      );
      chosen = withDeviceSettings({ ...syncState, meta: { ...syncState.meta, notes: arrived } });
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
        message: `Local-only mode (${SYNC_NAME} disabled)`,
      });
      return state;
    }

    // Starter content stays off Chrome Sync: the real notes may simply not have arrived yet
    const hasUnsyncedChanges = syncState
      ? this.bringsChanges(syncState, {
          ...state,
          stats: fitStatsForSync(state.stats, SYNC_STATS_MAX_BYTES),
        })
      : localState !== null && localState.meta.updatedAt > 0;
    if (hasUnsyncedChanges || this.syncOverflow || state.meta.settings.syncPending) {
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
        const result = hydrateFromFlatStorageDetailed(raw);
        if (areaName === 'sync' && this.canRepair(result) && this.syncTimer === null) {
          this.scheduleSync();
        }
        const hydrated = result?.hasCompleteNotes ? result.state : null;
        if (!hydrated) return;
        if (areaName === 'local') this.savedState = hydrated;

        if (this.latestState) {
          // Merge per note for both sync and local changes so concurrent edits across tabs never clobber different sheets
          if (areaName === 'sync') {
            this.adoptRemoteState(hydrated);
            if (this.syncTimer === null && hasNewerThanCloud(this.latestState, hydrated)) {
              this.scheduleSync();
            }
          } else {
            this.adoptMergedState(mergeStatesPerNote(this.latestState, hydrated, false));
          }
          return;
        }

        // Still loading: load() reads both areas itself
        if (areaName === 'sync') return;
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
        this.handOverUnconfirmed();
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

  /** Takes a merged state if it brings anything new. Returns whether it did. */
  private adoptMergedState(merged: PunctaState): boolean {
    if (this.latestState && !this.bringsChanges(this.latestState, merged)) return false;
    this.latestState = merged;
    syncThemeCache(merged.meta.settings);
    this.onRemoteUpdate?.(merged);
    return true;
  }

  private adoptRemoteState(remote: PunctaState): void {
    if (!this.latestState) return;
    if (this.adoptMergedState(mergeRemoteState(this.latestState, remote, this.syncOverflow))) {
      void this.flushToLocal(this.latestState);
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
        // Only this tab's own edits: another tab may have saved other sheets we have not heard about
        const edit = this.unconfirmedState;
        chrome.storage.local.set(flattenStateToStorage(state, this.savedState)).then(
          () => {
            this.savedState = state;
            this.confirmSaved(edit);
            this.onLocalSaveFailed?.(false);
          },
          () => this.onLocalSaveFailed?.(true)
        );
      } else {
        this.saveImmediateFallback(state);
      }
    }
    if (
      hadPendingSync &&
      hasChromeStorage() &&
      !state.meta.settings.localOnly &&
      !state.meta.settings.syncPending
    ) {
      void this.flushToChromeSync(state);
    }
  }

  /** `edit` is what was waiting when the write began; anything typed since then is still waiting. */
  private confirmSaved(edit: PunctaState | null): void {
    if (this.unconfirmedState === edit) this.unconfirmedState = null;
  }

  /**
   * Firefox drops storage writes of a page that is going away, so the last words typed before
   * closing a tab would be lost. The background script outlives the page and saves them instead.
   */
  private handOverUnconfirmed(): void {
    if (!IS_FIREFOX || !this.unconfirmedState || !this.latestState || !hasChromeStorage()) return;
    const items = flattenStateToStorage(this.latestState, this.savedState);
    chrome.runtime.sendMessage({ type: 'puncta-save', items }).catch(() => {});
  }

  unsubscribe(): void {
    this.flushNow();
    this.scheduleRepair(null);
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
    const settingsChanged = nextState.meta.settings !== this.latestState?.meta.settings;
    const stamped: PunctaState = {
      ...nextState,
      meta: {
        ...nextState.meta,
        settingsUpdatedAt: settingsChanged ? Date.now() : settingsTimestamp(nextState.meta),
        updatedAt: Date.now(),
        writerId: TAB_WRITER_ID,
      },
    };
    this.latestState = stamped;
    this.unconfirmedState = stamped;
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
        message: `Local-only mode (${SYNC_NAME} disabled)`,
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
      this.scheduleSync();
    }
  }

  private scheduleSync(): void {
    if (this.syncTimer !== null) window.clearTimeout(this.syncTimer);
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = null;
      if (this.latestState) void this.flushToChromeSync(this.latestState);
    }, SYNC_DEBOUNCE_MS);
  }

  /** Whether the cloud holds a broken copy of a sheet this device has in the same revision. */
  private canRepair(remote: HydratedStorageResult | null): boolean {
    const state = this.latestState;
    if (!state || !remote) return false;
    return state.meta.notes.some(
      (note) =>
        note.updatedAt > 0 &&
        remote.incompleteNoteIds.has(note.id) &&
        remote.metaNotesById.get(note.id)?.updatedAt === note.updatedAt &&
        Boolean(state.contents[note.id])
    );
  }

  /** Looks again once the wait for a broken sheet is over; nothing else may wake this tab up. */
  private scheduleRepair(delayMs: number | null): void {
    if (this.repairTimer !== null) window.clearTimeout(this.repairTimer);
    this.repairTimer = null;
    if (delayMs === null || !this.chromeListener) return;
    this.repairTimer = window.setTimeout(() => {
      this.repairTimer = null;
      if (this.latestState && this.maySync()) void this.flushToChromeSync(this.latestState);
    }, delayMs);
  }

  /** The mode may change while a request is in flight, so ask right before every Sync call. */
  private maySync(): boolean {
    const settings = this.latestState?.meta.settings;
    return !settings?.localOnly && !settings?.syncPending;
  }

  async retryLocalSave(): Promise<void> {
    if (this.latestState) await this.flushToLocal(this.latestState);
  }

  /** Never rejects: a failed write is reported so the UI can warn, and the state stays in memory. */
  private flushToLocal(state: PunctaState): Promise<void> {
    const edit = this.unconfirmedState;
    return this.enqueueLocalWrite(async () => {
      if (!hasChromeStorage()) {
        this.saveImmediateFallback(state);
        return;
      }
      // If a newer state was already written (e.g. via flushNow), skip stale write/cleanup
      if (this.latestState && this.latestState.meta.updatedAt > state.meta.updatedAt) {
        return;
      }
      const known = this.savedState;
      const flat = flattenStateToStorage(state, known);
      // Write new chunks first so an interrupted write never leaves meta pointing to deleted chunks
      await chrome.storage.local.set(flat);
      this.savedState = state;
      this.confirmSaved(edit);
      this.onLocalSaveFailed?.(false);
      if (this.latestState && this.latestState.meta.updatedAt > state.meta.updatedAt) {
        return;
      }
      const existing = await chrome.storage.local.get(null).catch(() => ({}));
      // Sheets left out above may have grown in another tab; their chunks are not ours to trim
      const untouched = new Set(
        state.meta.notes.filter((n) => hasSameText(known, state, n)).map((n) => n.id)
      );
      const staleKeys = this.collectStaleKeys(state, Object.keys(existing), untouched);
      if (staleKeys.length > 0) {
        await chrome.storage.local.remove(staleKeys).catch(() => {});
      }
    }).catch(() => this.onLocalSaveFailed?.(true));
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
    }).catch(() => {});
  }

  private flushToChromeSync(state: PunctaState): Promise<void> {
    return this.enqueueSyncWrite(async () => {
      if (!hasChromeStorage()) return;

      if (state.meta.settings.localOnly) {
        this.emitStatus({
          state: 'local-only',
          bytesUsed: estimateTotalBytes(flattenStateToStorage(state)),
          quotaBytes: SYNC_QUOTA_BYTES,
          message: `Local-only mode (${SYNC_NAME} disabled)`,
        });
        return;
      }

      if (state.meta.settings.syncPending) {
        this.emitStatus({
          state: 'local-only',
          bytesUsed: estimateTotalBytes(flattenStateToStorage(state)),
          quotaBytes: SYNC_QUOTA_BYTES,
          message: 'Saved on this device. Syncing starts once you agree to it',
        });
        return;
      }

      // Read before write: another device may have changed notes this one has not seen yet
      const existing = await chrome.storage.sync.get(null).catch(() => null);
      // Re-check latest mode after await: user may have enabled Local-only while reading sync
      const latestSettings = this.latestState?.meta.settings;
      if (latestSettings?.localOnly || latestSettings?.syncPending) {
        this.emitStatus({
          state: 'local-only',
          bytesUsed: estimateTotalBytes(flattenStateToStorage(this.latestState ?? state)),
          quotaBytes: SYNC_QUOTA_BYTES,
          message: latestSettings.localOnly
            ? `Local-only mode (${SYNC_NAME} disabled)`
            : 'Saved on this device. Syncing starts once you agree to it',
        });
        return;
      }
      if (!existing) {
        this.emitStatus({
          state: 'local-only',
          bytesUsed: estimateTotalBytes(flattenStateToStorage(state)),
          quotaBytes: SYNC_QUOTA_BYTES,
          message: `Saved on this device. ${SYNC_NAME} is paused and will retry`,
        });
        return;
      }
      const remoteResult = hydrateFromFlatStorageDetailed(existing);
      const remote = remoteResult?.state ?? null;
      const protectedNoteIds = await this.findArrivingNotes(state, remoteResult);

      if (!remoteResult?.hasCompleteNotes && state.meta.notes.every((n) => n.updatedAt === 0)) {
        // Only starter content so far: the real notes may simply not have arrived yet
        this.emitStatus({
          state: 'synced',
          bytesUsed: estimateTotalBytes(flattenStateToStorage(state)),
          quotaBytes: SYNC_QUOTA_BYTES,
        });
        return;
      }

      const outgoing = remote ? mergeRemoteState(state, remote, this.syncOverflow) : state;
      if (remoteResult?.hasCompleteNotes && remote) {
        this.adoptRemoteState(remote);
      }

      // Build cloud payload, preserving meta & chunks of any freshly arriving protected notes
      const cloudState = withDeviceSettings(outgoing);
      const cloudStats = fitStatsForSync(cloudState.stats, SYNC_STATS_MAX_BYTES);
      const cloudNotes: NoteMeta[] = cloudState.meta.notes.map((n) => {
        if (protectedNoteIds.has(n.id)) {
          return remoteResult?.metaNotesById.get(n.id) ?? n;
        }
        return n;
      });
      const cloudNoteIdSet = new Set(cloudNotes.map((n) => n.id));
      for (const noteId of protectedNoteIds) {
        if (!cloudNoteIdSet.has(noteId)) {
          const rNote = remoteResult?.metaNotesById.get(noteId);
          if (rNote) {
            cloudNotes.push(rNote);
            cloudNoteIdSet.add(noteId);
          }
        }
      }

      const cloudMeta: MetaRecord = {
        ...cloudState.meta,
        notes: cloudNotes.map((n, idx) => ({ ...n, order: idx })),
        writerId: TAB_WRITER_ID,
      };

      // If every single sheet is currently protected and neither settings, tombstones, nor stats changed, skip writing
      if (protectedNoteIds.size > 0 && remote) {
        const hasWritableNoteChange = cloudNotes.some((n) => {
          if (protectedNoteIds.has(n.id)) return false;
          const rNote = remoteResult?.metaNotesById.get(n.id);
          if (!rNote) return true;
          if (remoteResult?.incompleteNoteIds.has(n.id)) return true; // stale corrupt note ready to heal
          return (
            rNote.title !== n.title ||
            rNote.updatedAt !== n.updatedAt ||
            rNote.dailyReset !== n.dailyReset ||
            rNote.lastResetDate !== n.lastResetDate ||
            (rNote.titleUpdatedAt ?? 0) !== (n.titleUpdatedAt ?? 0) ||
            (remote.contents[n.id] ?? '') !== (cloudState.contents[n.id] ?? '')
          );
        });
        const cloudDel = cloudMeta.deletedNotes ?? {};
        const remoteDel = remote.meta.deletedNotes ?? {};
        const hasTombstoneChange = Object.entries(cloudDel).some(
          ([k, v]) => remoteDel[k] !== v
        );
        const hasMetaOrStatsChange =
          settingsTimestamp(cloudMeta) > settingsTimestamp(remote.meta) ||
          hasTombstoneChange ||
          this.hasStatsDiff(remote.stats, cloudStats);

        if (!hasWritableNoteChange && !hasMetaOrStatsChange) {
          this.emitStatus({
            state: 'saving',
            bytesUsed: estimateTotalBytes(flattenStateToStorage(state)),
            quotaBytes: SYNC_QUOTA_BYTES,
            message: `Waiting for incoming ${SYNC_NAME} note chunks`,
          });
          return;
        }
      }

      const flat: Record<string, unknown> = {
        [META_STORAGE_KEY]: cloudMeta,
        [STATS_STORAGE_KEY]: cloudStats,
      };
      for (const note of cloudMeta.notes) {
        if (!isSafeRecordKey(note.id) || protectedNoteIds.has(note.id)) continue;
        // Rewriting unchanged text could undo an edit another device is sending right now
        if (hasSameText(remote, cloudState, note)) continue;
        const content = Object.prototype.hasOwnProperty.call(cloudState.contents, note.id)
          ? cloudState.contents[note.id]
          : '';
        Object.assign(flat, buildNoteChunkRecords(note.id, content, note.updatedAt, TAB_WRITER_ID));
      }

      const staleKeys = this.collectStaleKeys(
        { ...cloudState, meta: cloudMeta },
        Object.keys(existing),
        protectedNoteIds
      );
      const afterWrite: Record<string, unknown> = { ...existing, ...flat };
      for (const key of staleKeys) delete afterWrite[key];
      const bytesUsed = estimateTotalBytes(afterWrite);
      const flatEntries = Object.entries(flat);
      const exceedsItemBytes = flatEntries.some(
        ([k, v]) => estimateItemBytes(k, v) > SYNC_ITEM_MAX_BYTES
      );
      const exceedsKeyCount = Object.keys(afterWrite).length > SYNC_MAX_ITEMS;

      if (bytesUsed >= SYNC_QUOTA_BYTES - 1024 || exceedsItemBytes || exceedsKeyCount) {
        await this.setSyncOverflowFlag(true);
        this.emitStatus({
          state: 'local-only',
          bytesUsed,
          quotaBytes: SYNC_QUOTA_BYTES,
          message: exceedsItemBytes
            ? `Too much for one ${SYNC_NAME} item. Saved on this device only`
            : exceedsKeyCount
              ? `${SYNC_NAME} is out of slots. Saved on this device only`
              : `${SYNC_NAME} is full (100 KB). Saved on this device. Export old notes to free up space`,
        });
        return;
      }

      // Final mode check immediately before writing to Chrome Sync
      if (!this.maySync()) return;

      try {
        // Write new chunks first; on byte-quota error only, retry once atomically shrinking stale keys to null
        // so Chromium computes net bytes in the same set(). Never call remove() before set() succeeds.
        try {
          await chrome.storage.sync.set(flat);
        } catch (firstErr) {
          if (!this.maySync()) return;
          const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
          const isByteQuotaError =
            /quota_bytes|quota exceeded/i.test(errMsg) && !/max_items/i.test(errMsg);
          if (isByteQuotaError && staleKeys.length > 0) {
            const shrinkPayload: Record<string, unknown> = { ...flat };
            for (const key of staleKeys) {
              if (!Object.prototype.hasOwnProperty.call(shrinkPayload, key)) {
                shrinkPayload[key] = null;
              }
            }
            await chrome.storage.sync.set(shrinkPayload);
          } else {
            throw firstErr;
          }
        }
        if (!this.maySync()) return;
        if (staleKeys.length > 0) {
          await chrome.storage.sync.remove(staleKeys);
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
              ? `Approaching ${SYNC_NAME} 100 KB limit`
              : undefined,
        });
      } catch {
        // Rate limit or transient quota failure: data is already safely in chrome.storage.local
        await this.setSyncOverflowFlag(true);
        this.emitStatus({
          state: 'local-only',
          bytesUsed,
          quotaBytes: SYNC_QUOTA_BYTES,
          message: `Saved on this device. ${SYNC_NAME} is paused and will retry`,
        });
      }
    });
  }

  /**
   * Finds incomplete cloud notes that must not be overwritten. Only a device that holds the same
   * or a newer revision may repair one: slow delivery and damage look alike from here, and an
   * older copy must never replace a newer edit. With the same revision, wait until the gap has
   * lasted INCOMPLETE_CHUNK_GRACE_MS. The countdown is stored, since tabs are short-lived.
   */
  private async findArrivingNotes(
    state: PunctaState,
    remote: HydratedStorageResult | null
  ): Promise<Set<string>> {
    const arriving = new Set<string>();
    const now = Date.now();
    const seen = new Map<string, number>();
    let repairIn: number | null = null;

    for (const noteId of remote?.incompleteNoteIds ?? []) {
      const remoteNote = remote?.metaNotesById.get(noteId);
      if (!remoteNote || remoteNote.updatedAt === 0) continue;
      if ((state.meta.deletedNotes?.[noteId] ?? 0) >= remoteNote.updatedAt) continue;

      const localNote = state.meta.notes.find((n) => n.id === noteId);
      if (localNote && localNote.updatedAt > remoteNote.updatedAt) continue;
      if (!localNote || localNote.updatedAt < remoteNote.updatedAt || !state.contents[noteId]) {
        arriving.add(noteId);
        continue;
      }

      const seenKey = `${noteId}:${remoteNote.updatedAt}`;
      const firstSeen = Math.min(this.incompleteFirstSeen.get(seenKey) ?? now, now);
      seen.set(seenKey, firstSeen);
      if (now - firstSeen < INCOMPLETE_CHUNK_GRACE_MS) {
        arriving.add(noteId);
        const left = firstSeen + INCOMPLETE_CHUNK_GRACE_MS - now;
        repairIn = repairIn === null ? left : Math.min(repairIn, left);
      }
    }
    this.scheduleRepair(repairIn);

    const changed =
      seen.size !== this.incompleteFirstSeen.size ||
      Array.from(seen).some(([key, at]) => this.incompleteFirstSeen.get(key) !== at);
    this.incompleteFirstSeen = seen;
    if (changed) {
      await this.enqueueLocalWrite(() =>
        seen.size > 0
          ? chrome.storage.local.set({ [INCOMPLETE_SEEN_STORAGE_KEY]: Object.fromEntries(seen) })
          : chrome.storage.local.remove(INCOMPLETE_SEEN_STORAGE_KEY)
      ).catch(() => {});
    }
    return arriving;
  }

  private collectStaleKeys(
    state: PunctaState,
    existingKeys: string[],
    protectedNoteIds?: Set<string>
  ): string[] {
    const activeIds = new Set(state.meta.notes.map((n) => n.id));
    const stale: string[] = [];

    for (const note of state.meta.notes) {
      if (!isSafeRecordKey(note.id) || protectedNoteIds?.has(note.id)) continue;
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

    // Remove chunks only of notes known to be deleted; an unknown note may still be arriving
    const deletedNotes = state.meta.deletedNotes ?? {};
    for (const key of existingKeys) {
      const parsed = parseNoteChunkKey(key);
      if (
        parsed &&
        !activeIds.has(parsed.noteId) &&
        !protectedNoteIds?.has(parsed.noteId) &&
        Object.prototype.hasOwnProperty.call(deletedNotes, parsed.noteId)
      ) {
        stale.push(key);
      }
    }

    return stale;
  }

  private hasStatsDiff(prev: StatsRecord, next: StatsRecord): boolean {
    const prevKeys = Object.keys(prev.byDate);
    if (prevKeys.length !== Object.keys(next.byDate).length) return true;
    for (const k of prevKeys) {
      if (prev.byDate[k] !== next.byDate[k]) return true;
    }
    return false;
  }

  private bringsChanges(base: PunctaState, next: PunctaState): boolean {
    return (
      next.meta.updatedAt > base.meta.updatedAt ||
      settingsTimestamp(next.meta) > settingsTimestamp(base.meta) ||
      this.hasStateDiff(base, next)
    );
  }

  private hasStateDiff(prev: PunctaState, next: PunctaState): boolean {
    if (prev.meta.notes.length !== next.meta.notes.length) return true;
    for (let i = 0; i < prev.meta.notes.length; i += 1) {
      const a = prev.meta.notes[i];
      const b = next.meta.notes[i];
      if (
        a.id !== b.id ||
        a.title !== b.title ||
        a.updatedAt !== b.updatedAt ||
        a.dailyReset !== b.dailyReset ||
        a.lastResetDate !== b.lastResetDate ||
        (a.titleUpdatedAt ?? a.updatedAt) !== (b.titleUpdatedAt ?? b.updatedAt)
      ) {
        return true;
      }
      if ((prev.contents[a.id] ?? '') !== (next.contents[b.id] ?? '')) return true;
    }
    const prevDel = prev.meta.deletedNotes ?? {};
    const nextDel = next.meta.deletedNotes ?? {};
    const prevDelKeys = Object.keys(prevDel);
    if (prevDelKeys.length !== Object.keys(nextDel).length) return true;
    for (const k of prevDelKeys) {
      if (prevDel[k] !== nextDel[k]) return true;
    }
    const prevStatsKeys = Object.keys(prev.stats.byDate);
    if (prevStatsKeys.length !== Object.keys(next.stats.byDate).length) return true;
    for (const k of prevStatsKeys) {
      if (prev.stats.byDate[k] !== next.stats.byDate[k]) return true;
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
