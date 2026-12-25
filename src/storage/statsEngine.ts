import type { DeviceStatsBucket, StatsRecord, StatsScale } from '../types';
import { getLocalDateKey } from '../utils/urlGuard';
import { estimateItemBytes } from './syncChunker';

export const STATS_STORAGE_KEY = 'stats_v1';
export const MAX_STATS_RETENTION_DAYS = 400;
const DEVICE_STATS_RETENTION_DAYS = 30;
const MAX_TRACKED_DEVICES = 12;
const DEVICE_ID_STORAGE_KEY = 'puncta_device_id_v1';
const LEGACY_DEVICE_KEY = 'legacy';

let cachedDeviceId: string | null = null;

export function getStatsDeviceId(fallbackWriterId: string): string {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return fallbackWriterId;
  }
  if (cachedDeviceId) return cachedDeviceId;
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{4,48}$/.test(existing)) {
      cachedDeviceId = existing;
      return existing;
    }
    const created = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    cachedDeviceId = created;
    return created;
  } catch {
    return fallbackWriterId;
  }
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidStatsDateKey(key: string, now: Date = new Date()): boolean {
  if (typeof key !== 'string' || !DATE_KEY_RE.test(key)) return false;

  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(5, 7));
  const day = Number(key.slice(8, 10));
  if (year < 1970 || month < 1 || month > 12 || day < 1 || day > 31) return false;

  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return false;
  }

  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const tomorrowKey = getLocalDateKey(tomorrow);
  if (key > tomorrowKey) return false;

  return true;
}

export type DotIntensity = 0 | 1 | 2 | 3 | 4;

export interface DotCell {
  key: string;
  label: string;
  count: number;
  intensity: DotIntensity;
  isCurrent: boolean;
  isFuture: boolean;
}

export interface WeekColumn {
  dateKey: string;
  shortDay: string;
  count: number;
  isToday: boolean;
  isFuture: boolean;
}

export interface GitHubMonthMarker {
  colIndex: number;
  label: string;
}

export interface GitHubYearGrid {
  /** 53 columns (weeks), each containing 7 daily DotCells (Mon=0 .. Sun=6) */
  weeks: DotCell[][];
  monthMarkers: GitHubMonthMarker[];
  totalDots: number;
  activeDays: number;
}

export interface ProgressStatsViewModel {
  scale: StatsScale;
  headline: string;
  subline: string;
  todayCount: number;
  dayDotsCount: number;
  weekColumns: WeekColumn[];
  monthLeadingBlanks: number;
  gridCells: DotCell[];
  gridColumns: number;
  githubYear: GitHubYearGrid | null;
}

const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const CALM_QUOTES: ReadonlyArray<string> = [
  'Small consistent points build the whole year.',
  'Simplicity is subtracting the obvious and adding the meaningful.',
  'Focus on the next small step, not the whole staircase.',
  'Quiet minds do the clearest work.',
  'Do less, but do it with full attention.',
  'Clarity comes from action, not from clutter.',
];

export function createEmptyStats(writerId: string): StatsRecord {
  return {
    version: 1,
    byDate: {},
    updatedAt: Date.now(),
    writerId,
  };
}

/**
 * Prunes entries older than MAX_STATS_RETENTION_DAYS so stats_v1 cannot grow forever.
 */
export function pruneOldStats(
  byDate: Record<string, number>,
  now: Date = new Date()
): Record<string, number> {
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  cutoff.setDate(cutoff.getDate() - MAX_STATS_RETENTION_DAYS);
  const cutoffKey = getLocalDateKey(cutoff);

  const next: Record<string, number> = {};
  for (const [key, val] of Object.entries(byDate)) {
    if (isValidStatsDateKey(key, now) && key >= cutoffKey && Number.isFinite(val) && val > 0) {
      next[key] = Math.floor(val);
    }
  }
  return next;
}

function pruneDeviceByDate(
  byDate: Record<string, number>,
  now: Date = new Date()
): Record<string, number> {
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  cutoff.setDate(cutoff.getDate() - DEVICE_STATS_RETENTION_DAYS);
  const cutoffKey = getLocalDateKey(cutoff);

  const next: Record<string, number> = {};
  for (const [key, val] of Object.entries(byDate)) {
    if (isValidStatsDateKey(key, now) && key >= cutoffKey && Number.isFinite(val)) {
      next[key] = Math.floor(val);
    }
  }
  return next;
}

function pruneByDevice(
  byDevice: Record<string, DeviceStatsBucket> | undefined,
  now: Date = new Date()
): Record<string, DeviceStatsBucket> | undefined {
  if (!byDevice) return undefined;
  const validEntries = Object.entries(byDevice).filter(
    ([devId, bucket]) =>
      devId.length > 0 && devId.length <= 64 && bucket && typeof bucket.updatedAt === 'number'
  );
  // Always keep the shared 'legacy' upgrade bucket when present so it is never evicted by device caps
  const legacyEntry = validEntries.find(([id]) => id === LEGACY_DEVICE_KEY);
  const deviceEntries = validEntries
    .filter(([id]) => id !== LEGACY_DEVICE_KEY)
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_TRACKED_DEVICES);
  const kept = legacyEntry ? [legacyEntry, ...deviceEntries] : deviceEntries;

  const next: Record<string, DeviceStatsBucket> = {};
  for (const [devId, bucket] of kept) {
    const pruned = pruneDeviceByDate(bucket.byDate, now);
    if (Object.keys(pruned).length > 0) {
      next[devId] = { updatedAt: bucket.updatedAt, byDate: pruned };
    }
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

/** May be negative when two devices unchecked the same task at once; callers clamp the total. */
function sumDeviceDate(
  byDevice: Record<string, DeviceStatsBucket> | undefined,
  dateKey: string
): number | null {
  if (!byDevice) return null;
  let found = false;
  let sum = 0;
  for (const bucket of Object.values(byDevice)) {
    if (Object.prototype.hasOwnProperty.call(bucket.byDate, dateKey)) {
      found = true;
      sum += Math.floor(bucket.byDate[dateKey]);
    }
  }
  return found ? sum : null;
}

/**
 * Applies a checkbox completion delta (+1 on check, -1 on uncheck) for today's local date.
 */
export function recordTaskCompletionDelta(
  stats: StatsRecord,
  delta: number,
  writerId: string,
  now: Date = new Date()
): StatsRecord {
  if (delta === 0) return stats;
  const today = getLocalDateKey(now);
  const deviceId = getStatsDeviceId(writerId);
  const ts = Date.now();

  const existingByDevice = pruneByDevice(stats.byDevice, now) ?? {};
  const nextByDevice: Record<string, DeviceStatsBucket> = { ...existingByDevice };
  const prevTotal = stats.byDate[today] ?? 0;

  // Carry any pre-upgrade total (not yet accounted for in byDevice) into a shared 'legacy' bucket
  // so two devices upgrading on the same day never double-count the old total.
  const knownSum = Math.max(0, sumDeviceDate(existingByDevice, today) ?? 0);
  const unaccounted = Math.max(0, prevTotal - knownSum);
  if (unaccounted > 0) {
    const prevLegacy = nextByDevice[LEGACY_DEVICE_KEY];
    const prevLegacyVal = prevLegacy?.byDate[today] ?? 0;
    nextByDevice[LEGACY_DEVICE_KEY] = {
      updatedAt: prevLegacy?.updatedAt ?? 1,
      byDate: pruneDeviceByDate(
        { ...(prevLegacy?.byDate ?? {}), [today]: prevLegacyVal + unaccounted },
        now
      ),
    };
  }

  // Each device writes only its own bucket, so unchecking a task that was checked elsewhere makes
  // this one negative. Aiming at the total also absorbs a sum that had dropped below zero.
  const selfBucket = nextByDevice[deviceId];
  const sum = sumDeviceDate(nextByDevice, today) ?? 0;
  const nextTotal = Math.max(0, Math.max(0, sum) + delta);
  const nextSelf = (selfBucket?.byDate[today] ?? 0) + nextTotal - sum;

  nextByDevice[deviceId] = {
    updatedAt: Math.max(ts, (selfBucket?.updatedAt ?? 0) + 1),
    byDate: pruneDeviceByDate({ ...(selfBucket?.byDate ?? {}), [today]: nextSelf }, now),
  };

  const nextByDate = pruneOldStats({ ...stats.byDate, [today]: nextTotal }, now);

  return {
    version: 1,
    byDate: nextByDate,
    byDevice: pruneByDevice(nextByDevice, now),
    updatedAt: Math.max(ts, stats.updatedAt + 1),
    writerId,
  };
}

/**
 * Shrinks stats to one Chrome Sync item. Per-device details of the oldest days go first: their
 * totals stay in byDate. Whole days go only if that is not enough. Local stats keep everything.
 */
export function fitStatsForSync(stats: StatsRecord, maxBytes: number): StatsRecord {
  const fits = (record: StatsRecord) => estimateItemBytes(STATS_STORAGE_KEY, record) <= maxBytes;
  if (fits(stats)) return stats;

  const { byDevice = {}, ...rest } = stats;
  const deviceDays = Array.from(
    new Set(Object.values(byDevice).flatMap((bucket) => Object.keys(bucket.byDate)))
  ).sort();
  let fitted = stats;
  for (let i = 1; i < deviceDays.length && !fits(fitted); i += 1) {
    const buckets = Object.entries(byDevice)
      .map(([id, bucket]): [string, DeviceStatsBucket] => [
        id,
        {
          ...bucket,
          byDate: Object.fromEntries(
            Object.entries(bucket.byDate).filter(([day]) => day >= deviceDays[i])
          ),
        },
      ])
      .filter(([, bucket]) => Object.keys(bucket.byDate).length > 0);
    fitted = { ...rest, byDevice: Object.fromEntries(buckets) };
  }

  const days = Object.entries(fitted.byDate).sort(([a], [b]) => a.localeCompare(b));
  while (days.length > 1 && !fits(fitted)) {
    days.shift();
    fitted = { ...fitted, byDate: Object.fromEntries(days) };
  }
  return fitted;
}

/** The total of a day whose per-device details were trimmed: older than every day it details. */
function trimmedTotal(stats: StatsRecord, dateKey: string): number {
  const detailed = Object.values(stats.byDevice ?? {}).flatMap((b) => Object.keys(b.byDate));
  return detailed.length > 0 && detailed.every((day) => day > dateKey)
    ? (stats.byDate[dateKey] ?? 0)
    : 0;
}

/**
 * Merges two StatsRecord maps safely:
 * - For recent dates tracked per device (byDevice), each device's latest bucket wins and
 *   counts are summed across devices so unchecks stick on a single device while multi-device
 *   completions add accurately.
 * - For older/legacy dates without byDevice, takes the higher count per date.
 */
export function mergeStatsRecords(a: StatsRecord, b: StatsRecord): StatsRecord {
  const mergedByDevice: Record<string, DeviceStatsBucket> = {};
  const deviceIds = new Set([
    ...Object.keys(a.byDevice ?? {}),
    ...Object.keys(b.byDevice ?? {}),
  ]);

  for (const devId of deviceIds) {
    const ba = a.byDevice?.[devId];
    const bb = b.byDevice?.[devId];
    if (ba && bb) {
      if (devId === LEGACY_DEVICE_KEY && ba.updatedAt === bb.updatedAt) {
        // Both devices auto-seeded the shared legacy bucket on upgrade day: take max per date once
        const legacyDates: Record<string, number> = { ...ba.byDate };
        for (const [d, v] of Object.entries(bb.byDate)) {
          legacyDates[d] = Math.max(legacyDates[d] ?? 0, v);
        }
        mergedByDevice[devId] = { updatedAt: ba.updatedAt, byDate: legacyDates };
      } else {
        // A day missing from the newer copy was trimmed to fit Chrome Sync, not cleared
        const [older, newer] = bb.updatedAt > ba.updatedAt ? [ba, bb] : [bb, ba];
        mergedByDevice[devId] = {
          updatedAt: newer.updatedAt,
          byDate: { ...older.byDate, ...newer.byDate },
        };
      }
    } else if (ba) {
      mergedByDevice[devId] = ba;
    } else if (bb) {
      mergedByDevice[devId] = bb;
    }
  }

  const cleanByDevice = pruneByDevice(mergedByDevice);
  const deviceCoveredDates = new Set<string>();
  if (cleanByDevice) {
    for (const bucket of Object.values(cleanByDevice)) {
      for (const dateKey of Object.keys(bucket.byDate)) {
        deviceCoveredDates.add(dateKey);
      }
    }
  }

  const merged: Record<string, number> = {};
  for (const [dateKey, count] of Object.entries(a.byDate)) {
    if (!deviceCoveredDates.has(dateKey) && isValidStatsDateKey(dateKey) && Number.isFinite(count) && count > 0) {
      merged[dateKey] = Math.floor(count);
    }
  }
  for (const [dateKey, count] of Object.entries(b.byDate)) {
    if (!deviceCoveredDates.has(dateKey) && isValidStatsDateKey(dateKey) && Number.isFinite(count) && count > 0) {
      merged[dateKey] = Math.max(merged[dateKey] ?? 0, Math.floor(count));
    }
  }
  for (const dateKey of deviceCoveredDates) {
    const summed = Math.max(
      sumDeviceDate(cleanByDevice, dateKey) ?? 0,
      trimmedTotal(a, dateKey),
      trimmedTotal(b, dateKey)
    );
    if (summed > 0) {
      merged[dateKey] = summed;
    }
  }

  return {
    version: 1,
    byDate: pruneOldStats(merged),
    ...(cleanByDevice ? { byDevice: cleanByDevice } : {}),
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
    writerId: b.updatedAt >= a.updatedAt ? b.writerId : a.writerId,
  };
}

export function intensityForDailyCount(count: number): DotIntensity {
  if (count <= 0) return 0;
  if (count <= 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

function getMondayOfWeek(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (d.getDay() + 6) % 7; // Mon=0..Sun=6
  d.setDate(d.getDate() - offset);
  return d;
}

function getDaysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/**
 * Builds a true GitHub-style rolling 53-week x 7-day (Mon..Sun) contribution matrix.
 */
export function buildGitHubYearGrid(
  byDate: Record<string, number>,
  now: Date = new Date()
): GitHubYearGrid {
  const todayKey = getLocalDateKey(now);
  const currentWeekMonday = getMondayOfWeek(now);
  const startMonday = new Date(currentWeekMonday);
  startMonday.setDate(currentWeekMonday.getDate() - 52 * 7);

  const weeks: DotCell[][] = [];
  const monthMarkers: GitHubMonthMarker[] = [];
  let lastMarkedMonth = -1;
  let totalDots = 0;
  let activeDays = 0;

  for (let col = 0; col < 53; col += 1) {
    const colCells: DotCell[] = [];
    const colStart = new Date(startMonday);
    colStart.setDate(startMonday.getDate() + col * 7);

    // Place month marker when a new month starts within this column (with spacing >= 3 cols)
    const monthInCol = colStart.getMonth();
    const prevMarkerCol = monthMarkers.length > 0 ? monthMarkers[monthMarkers.length - 1].colIndex : -4;
    if (monthInCol !== lastMarkedMonth && col - prevMarkerCol >= 3) {
      monthMarkers.push({ colIndex: col, label: MONTH_SHORT[monthInCol] });
      lastMarkedMonth = monthInCol;
    }

    for (let row = 0; row < 7; row += 1) {
      const d = new Date(colStart);
      d.setDate(colStart.getDate() + row);
      const key = getLocalDateKey(d);
      const isFuture = key > todayKey;
      const count = isFuture ? 0 : (byDate[key] ?? 0);

      if (!isFuture && count > 0) {
        totalDots += count;
        activeDays += 1;
      }

      colCells.push({
        key,
        label: `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} · ${count} ${count === 1 ? 'dot' : 'dots'}`,
        count,
        intensity: intensityForDailyCount(count),
        isCurrent: key === todayKey,
        isFuture,
      });
    }

    weeks.push(colCells);
  }

  return { weeks, monthMarkers, totalDots, activeDays };
}

export function buildProgressStatsView(
  scale: StatsScale,
  byDate: Record<string, number>,
  now: Date = new Date()
): ProgressStatsViewModel {
  const todayKey = getLocalDateKey(now);
  const todayCount = byDate[todayKey] ?? 0;

  if (scale === 'day') {
    const plural = todayCount === 1 ? 'dot' : 'dots';
    return {
      scale: 'day',
      headline: todayCount > 0 ? `${todayCount} ${plural} closed today` : 'Fresh slate today',
      subline:
        todayCount > 0
          ? `${MONTH_NAMES[now.getMonth()]} ${now.getDate()}`
          : 'Check off a circle on your notes to light up today',
      todayCount,
      dayDotsCount: todayCount,
      weekColumns: [],
      monthLeadingBlanks: 0,
      gridCells: [],
      gridColumns: 1,
      githubYear: null,
    };
  }

  if (scale === 'week') {
    const monday = getMondayOfWeek(now);
    const weekColumns: WeekColumn[] = [];
    let weekTotal = 0;
    let activeDays = 0;

    for (let i = 0; i < 7; i += 1) {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const key = getLocalDateKey(d);
      const count = byDate[key] ?? 0;
      weekTotal += count;
      if (count > 0) activeDays += 1;
      weekColumns.push({
        dateKey: key,
        shortDay: WEEKDAY_SHORT[i],
        count,
        isToday: key === todayKey,
        isFuture: key > todayKey,
      });
    }

    return {
      scale: 'week',
      headline: `${weekTotal} ${weekTotal === 1 ? 'dot' : 'dots'} this week`,
      subline: `${activeDays} active ${activeDays === 1 ? 'day' : 'days'} · Mon–Sun`,
      todayCount,
      dayDotsCount: todayCount,
      weekColumns,
      monthLeadingBlanks: 0,
      gridCells: [],
      gridColumns: 7,
      githubYear: null,
    };
  }

  if (scale === 'month') {
    const year = now.getFullYear();
    const month = now.getMonth();
    const totalDays = getDaysInMonth(year, month);
    const monthName = MONTH_NAMES[month];
    const gridCells: DotCell[] = [];
    let monthTotal = 0;
    let activeDays = 0;

    for (let day = 1; day <= totalDays; day += 1) {
      const d = new Date(year, month, day);
      const key = getLocalDateKey(d);
      const count = byDate[key] ?? 0;
      monthTotal += count;
      if (count > 0) activeDays += 1;
      gridCells.push({
        key,
        label: `${monthName} ${day} · ${count} ${count === 1 ? 'dot' : 'dots'}`,
        count,
        intensity: intensityForDailyCount(count),
        isCurrent: key === todayKey,
        isFuture: key > todayKey,
      });
    }

    const firstWeekdayOffset = (new Date(year, month, 1).getDay() + 6) % 7;

    return {
      scale: 'month',
      headline: `${monthTotal} ${monthTotal === 1 ? 'dot' : 'dots'} in ${monthName}`,
      subline: `${activeDays} active ${activeDays === 1 ? 'day' : 'days'}`,
      todayCount,
      dayDotsCount: todayCount,
      weekColumns: [],
      monthLeadingBlanks: firstWeekdayOffset,
      gridCells,
      gridColumns: 7,
      githubYear: null,
    };
  }

  // Year: authentic GitHub-style 7 rows x 53 weeks circular contribution heatmap
  const githubYear = buildGitHubYearGrid(byDate, now);

  return {
    scale: 'year',
    headline: `${githubYear.totalDots} ${githubYear.totalDots === 1 ? 'dot' : 'dots'} in the last year`,
    subline: `${githubYear.activeDays} active ${githubYear.activeDays === 1 ? 'day' : 'days'}`,
    todayCount,
    dayDotsCount: todayCount,
    weekColumns: [],
    monthLeadingBlanks: 0,
    gridCells: [],
    gridColumns: 53,
    githubYear,
  };
}

export function getDailyQuote(date: Date = new Date()): string {
  const start = new Date(date.getFullYear(), 0, 1);
  const dayOfYear = Math.floor((date.getTime() - start.getTime()) / 86_400_000);
  return CALM_QUOTES[dayOfYear % CALM_QUOTES.length];
}
