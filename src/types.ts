export type ThemeMode = 'light' | 'dark' | 'system';

export type CanvasTone = 'crisp' | 'soft';

export type EditorFontSize = 'sm' | 'md' | 'lg' | 'xl';

export type AccentPreset =
  | 'amber'
  | 'terracotta'
  | 'sage'
  | 'cobalt'
  | 'lavender'
  | 'monochrome';

export type AccentValue = AccentPreset | string;

export type StatsScale = 'day' | 'week' | 'month' | 'year';

export type AppView = 'notes' | 'bookmarks' | 'zen';

export type DefaultViewMode = 'notes' | 'bookmarks' | 'last';

export type DayStartHour = 0 | 3 | 4 | 5;

export type PinnedGroupsStyle = 'rail' | 'pods' | 'dock';

export type PinnedRailSide = 'left' | 'right';

export interface NoteMeta {
  id: string;
  title: string;
  order: number;
  dailyReset: boolean;
  lastResetDate: string; // YYYY-MM-DD local
  updatedAt: number;
  /** When title or dailyReset last changed, tracked apart from content edits */
  titleUpdatedAt?: number;
}

export interface BookmarkGroup {
  id: string;
  name: string;
  itemIds: string[];
}

export interface AppSettings {
  theme: ThemeMode;
  canvasTone?: CanvasTone;
  fontSize?: EditorFontSize;
  accent: AccentValue;
  defaultView?: DefaultViewMode;
  dayStartHour?: DayStartHour;
  hoverSwitchTabs?: boolean;
  zenScale: StatsScale;
  zenAnchor: string;
  zenShowQuoteFallback: boolean;
  pinnedPageIds?: string[];
  /** Bookmark id -> its URL, to find a pinned page again after Chrome gives it a new id */
  pinnedUrls?: Record<string, string>;
  enablePinnedGroups?: boolean;
  pinnedGroupsLayout?: PinnedGroupsStyle;
  pinnedRailSide?: PinnedRailSide;
  pinnedGroups?: BookmarkGroup[];
  hideQuickSitesSection?: boolean;
  showBookmarkToTaskAction?: boolean;
  localOnly?: boolean;
  /** Fresh install that has not answered the sync notice yet: nothing goes to Chrome Sync */
  syncPending?: boolean;
}

export type PunctaSettings = AppSettings;

export interface ParsedSheetEntry {
  title: string;
  markdown: string;
}

export interface MetaRecord {
  version: 1;
  notes: NoteMeta[];
  settings: AppSettings;
  /** When settings last changed, tracked apart from note edits */
  settingsUpdatedAt?: number;
  /** Tombstones: noteId -> deletion time, so a deletion is never confused with a missing note */
  deletedNotes?: Record<string, number>;
  updatedAt: number;
  writerId: string;
}

export interface DeviceStatsBucket {
  updatedAt: number;
  byDate: Record<string, number>;
}

export interface StatsRecord {
  version: 1;
  /** Map of local YYYY-MM-DD -> completed task dots count (pruned to rolling 400 days) */
  byDate: Record<string, number>;
  /** Recent per-device counts (rolling 30 days) so unchecks stick and multi-device counts add accurately */
  byDevice?: Record<string, DeviceStatsBucket>;
  updatedAt: number;
  writerId: string;
}

export interface PunctaState {
  meta: MetaRecord;
  contents: Record<string, string>; // noteId -> raw Markdown
  stats: StatsRecord;
}

export type SyncHealthState = 'synced' | 'saving' | 'quota-warning' | 'local-only';

export interface SyncStatus {
  state: SyncHealthState;
  bytesUsed: number;
  quotaBytes: number;
  message?: string;
}

export const MAX_NOTE_TABS = 7;

export const ACCENT_PRESETS: ReadonlyArray<{
  id: AccentPreset;
  label: string;
  light: string;
  dark: string;
}> = [
  { id: 'amber', label: 'Moment Yellow', light: '#F5C518', dark: '#FAD232' },
  { id: 'terracotta', label: 'Coral', light: '#FF5733', dark: '#FF7152' },
  { id: 'sage', label: 'Emerald', light: '#18B863', dark: '#32D97E' },
  { id: 'cobalt', label: 'Cobalt', light: '#1A73FF', dark: '#4D94FF' },
  { id: 'lavender', label: 'Violet', light: '#8B4DFF', dark: '#AA7DFF' },
  { id: 'monochrome', label: 'Monochrome', light: '#1D1D1F', dark: '#E5E5EA' },
] as const;

export type PomodoroMode = 'focus' | 'break';

export type PomodoroStatus = 'idle' | 'running' | 'paused';

export interface PomodoroState {
  mode: PomodoroMode;
  status: PomodoroStatus;
  focusMinutes: number;
  breakMinutes: number;
  /** Absolute end timestamp (ms since epoch) while running, otherwise null */
  endTimeMs: number | null;
  /** Time left in the current phase (authoritative when not running) */
  remainingMs: number;
  notificationsEnabled: boolean;
  /** Focus sessions completed on completedDateKey */
  completedToday: number;
  /** Local YYYY-MM-DD the completedToday counter belongs to */
  completedDateKey: string;
  /** End timestamp of the last completed phase (guards against duplicate/stale alarm completion) */
  lastCompletedEndTimeMs?: number;
}
