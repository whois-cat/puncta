import { describe, expect, it } from 'vitest';
import {
  buildProgressStatsView,
  createEmptyStats,
  isValidStatsDateKey,
  fitStatsForSync,
  mergeStatsRecords,
  pruneOldStats,
  recordTaskCompletionDelta,
} from '../src/storage/statsEngine';
import { estimateItemBytes } from '../src/storage/syncChunker';
import { getLocalDateKey } from '../src/utils/urlGuard';

describe('statsEngine', () => {
  it('records checkbox completion deltas and clamps at zero', () => {
    const now = new Date(2026, 11, 21, 14, 0);
    let stats = createEmptyStats('tab-1');
    stats = recordTaskCompletionDelta(stats, 1, 'tab-1', now);
    stats = recordTaskCompletionDelta(stats, 1, 'tab-1', now);
    expect(stats.byDate['2026-12-21']).toBe(2);

    stats = recordTaskCompletionDelta(stats, -1, 'tab-1', now);
    expect(stats.byDate['2026-12-21']).toBe(1);

    stats = recordTaskCompletionDelta(stats, -5, 'tab-1', now);
    expect(stats.byDate['2026-12-21']).toBeUndefined();
  });

  it('prunes entries older than 400 days to stay safely under Chrome Sync 8 KB key limit', () => {
    const now = new Date(2026, 11, 21);
    const pruned = pruneOldStats(
      {
        '2025-01-01': 9,
        '2026-12-20': 4,
        '2026-12-21': 2,
      },
      now
    );
    expect(pruned['2025-01-01']).toBeUndefined();
    expect(pruned['2026-12-20']).toBe(4);
    expect(pruned['2026-12-21']).toBe(2);
  });

  it('strictly validates YYYY-MM-DD keys in pruneOldStats and rejects __proto__ or garbage keys', () => {
    const now = new Date(2026, 11, 21);
    const hostile = JSON.parse(
      '{"__proto__": 99, "constructor": 5, "prototype": 3, "2026-12-21": 4, "9999-99-99-extra": 8, "not-a-date": 10, "2026/12/21": 2}'
    ) as Record<string, number>;

    const pruned = pruneOldStats(hostile, now);
    expect(Object.keys(pruned)).toEqual(['2026-12-21']);
    expect(pruned['2026-12-21']).toBe(4);
    expect(Object.prototype.hasOwnProperty.call(pruned, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(pruned, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(pruned, 'prototype')).toBe(false);
  });

  it('merges stats across devices without losing counts', () => {
    const a = { version: 1 as const, byDate: { '2026-12-21': 3, '2026-12-20': 5 }, updatedAt: 10, writerId: 'a' };
    const b = { version: 1 as const, byDate: { '2026-12-21': 6, '2026-12-19': 2 }, updatedAt: 20, writerId: 'b' };
    const merged = mergeStatsRecords(a, b);
    expect(merged.byDate['2026-12-21']).toBe(6);
    expect(merged.byDate['2026-12-20']).toBe(5);
    expect(merged.byDate['2026-12-19']).toBe(2);
  });

  it('keeps an unchecked task at 0 after merging with older cloud stats and sums independent devices', () => {
    const today = new Date();
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const checked = recordTaskCompletionDelta(
      { version: 1, byDate: {}, updatedAt: 100, writerId: 'dev-a' },
      1,
      'dev-a',
      today
    );
    expect(checked.byDate[todayKey]).toBe(1);

    const unchecked = recordTaskCompletionDelta(checked, -1, 'dev-a', today);
    expect(unchecked.byDate[todayKey]).toBeUndefined();

    // Merging local uncheck with older remote snapshot that still had 1 must stay 0
    const mergedAfterUncheck = mergeStatsRecords(unchecked, checked);
    expect(mergedAfterUncheck.byDate[todayKey]).toBeUndefined();

    // Two distinct devices checking 1 task each on the same day add up to 2
    const devA = {
      version: 1 as const,
      byDate: { [todayKey]: 1 },
      byDevice: { devA: { updatedAt: 200, byDate: { [todayKey]: 1 } } },
      updatedAt: 200,
      writerId: 'devA',
    };
    const devB = {
      version: 1 as const,
      byDate: { [todayKey]: 1 },
      byDevice: { devB: { updatedAt: 210, byDate: { [todayKey]: 1 } } },
      updatedAt: 210,
      writerId: 'devB',
    };
    expect(mergeStatsRecords(devA, devB).byDate[todayKey]).toBe(2);
  });

  it('does not double-count pre-upgrade legacy completions across two devices on upgrade day', () => {
    const today = new Date();
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    // Both devices start with 5 pre-upgrade completions (no byDevice yet)
    const preUpgrade = {
      version: 1 as const,
      byDate: { [todayKey]: 5 },
      updatedAt: 100,
      writerId: 'old',
    };

    const afterA = recordTaskCompletionDelta(preUpgrade, 1, 'dev-a', today);
    const afterB = recordTaskCompletionDelta(preUpgrade, 1, 'dev-b', today);
    expect(afterA.byDate[todayKey]).toBe(6);
    expect(afterB.byDate[todayKey]).toBe(6);

    // Merging both must yield 5 + 1 + 1 = 7, NOT 12
    const merged = mergeStatsRecords(afterA, afterB);
    expect(merged.byDate[todayKey]).toBe(7);

    // Unchecking one pre-upgrade task on dev-a drops total from 5 to 4 and sticks against old cloud
    const uncheckedLegacy = recordTaskCompletionDelta(preUpgrade, -1, 'dev-a', today);
    expect(uncheckedLegacy.byDate[todayKey]).toBe(4);
    expect(mergeStatsRecords(uncheckedLegacy, preUpgrade).byDate[todayKey]).toBe(4);
  });

  describe('unchecking on a different device', () => {
    const now = new Date();
    const day = getLocalDateKey(now);
    const empty = { version: 1 as const, byDate: {}, updatedAt: 1, writerId: 'a' };
    const total = (stats: { byDate: Record<string, number> }) => stats.byDate[day] ?? 0;

    it('takes the dot back everywhere, and survives storage', () => {
      const onA = recordTaskCompletionDelta(empty, 1, 'dev-a', now);
      const onB = recordTaskCompletionDelta(mergeStatsRecords(empty, onA), -1, 'dev-b', now);
      expect(total(onB)).toBe(0);
      expect(total(mergeStatsRecords(onA, onB))).toBe(0);
      expect(total(mergeStatsRecords(onB, onA))).toBe(0);

      const again = recordTaskCompletionDelta(mergeStatsRecords(onA, onB), 1, 'dev-a', now);
      expect(total(again)).toBe(1);
    });

    it('does not owe dots after both devices uncheck the same task at once', () => {
      const checked = recordTaskCompletionDelta(empty, 1, 'dev-a', now);
      const merged = mergeStatsRecords(
        recordTaskCompletionDelta(checked, -1, 'dev-a', now),
        recordTaskCompletionDelta(checked, -1, 'dev-b', now)
      );
      expect(total(merged)).toBe(0);
      expect(total(recordTaskCompletionDelta(merged, 1, 'dev-a', now))).toBe(1);
    });

    it('ignores unchecking a task finished on an earlier day', () => {
      const unchecked = recordTaskCompletionDelta(empty, -1, 'dev-b', now);
      expect(total(unchecked)).toBe(0);
      expect(total(recordTaskCompletionDelta(unchecked, 1, 'dev-b', now))).toBe(1);
    });
  });

  describe('fitting into one Chrome Sync item', () => {
    const LIMIT = 8_128;
    const dayAgo = (n: number) => {
      const d = new Date();
      return getLocalDateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n));
    };
    /** A year and more of daily use on several devices; every device did `each` tasks a day. */
    function heavy(devices: number, each: number) {
      const byDate = Object.fromEntries(
        Array.from({ length: 400 }, (_, i) => [dayAgo(i), devices * each])
      );
      const recent = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [dayAgo(i), each]));
      const byDevice = Object.fromEntries(
        Array.from({ length: devices }, (_, i) => [
          `dev_mjk3l2ab_x8d9f${i}`,
          { updatedAt: 1000, byDate: { ...recent } },
        ])
      );
      return { version: 1 as const, byDate, byDevice, updatedAt: 1000, writerId: 'w'.repeat(36) };
    }

    it('leaves small stats untouched', () => {
      const small = recordTaskCompletionDelta(
        { version: 1, byDate: {}, updatedAt: 1, writerId: 'a' }, 1, 'dev-a');
      expect(fitStatsForSync(small, LIMIT)).toBe(small);
    });

    it.each([[5, 5], [12, 1], [12, 12]])('fits %i devices with %i tasks a day', (devices, each) => {
      const full = heavy(devices, each);
      expect(estimateItemBytes('stats_v1', full)).toBeGreaterThan(8192);
      const fitted = fitStatsForSync(full, LIMIT);
      expect(estimateItemBytes('stats_v1', fitted)).toBeLessThanOrEqual(LIMIT);
      expect(fitted.byDate[dayAgo(370)]).toBe(devices * each);
      for (const bucket of Object.values(fitted.byDevice ?? {})) {
        expect(bucket.byDate[dayAgo(0)]).toBe(each);
      }
      // The full copy absorbs the trimmed one without changing a single day
      expect(mergeStatsRecords(full, fitted).byDate).toEqual(full.byDate);
      expect(mergeStatsRecords(fitted, full).byDate).toEqual(full.byDate);
    });

    it('keeps old days when a trimmed copy brings a newer bucket', () => {
      const full = heavy(5, 5);
      const fitted = structuredClone(fitStatsForSync(full, LIMIT));
      const [first] = Object.keys(fitted.byDevice!);
      fitted.byDevice![first].updatedAt = 2000;
      expect(mergeStatsRecords(full, fitted).byDate[dayAgo(29)]).toBe(25);
    });

    it('keeps the cloud total for a day this device knows only in part', () => {
      const full = heavy(5, 5);
      const [first] = Object.keys(full.byDevice);
      const partial = {
        ...full,
        byDate: { [dayAgo(29)]: 5 },
        byDevice: { [first]: { updatedAt: 500, byDate: { [dayAgo(29)]: 5 } } },
      };
      expect(mergeStatsRecords(partial, fitStatsForSync(full, LIMIT)).byDate[dayAgo(29)]).toBe(25);
    });
  });

  it('builds Day, Week, Month, and 52-week Year progress models', () => {
    const now = new Date(2026, 11, 21, 14, 0); // Monday, Dec 21, 2026
    const byDate = {
      '2026-12-21': 5,
      '2026-12-18': 3,
      '2026-06-10': 10,
    };

    const day = buildProgressStatsView('day', byDate, now);
    expect(day.dayDotsCount).toBe(5);
    expect(day.headline).toContain('5 dots');

    const week = buildProgressStatsView('week', byDate, now);
    expect(week.weekColumns).toHaveLength(7);
    expect(week.weekColumns[0].count).toBe(5);
    expect(week.weekColumns[0].isToday).toBe(true);

    const month = buildProgressStatsView('month', byDate, now);
    expect(month.gridCells).toHaveLength(31);
    expect(month.headline).toContain('8 dots');

    const year = buildProgressStatsView('year', byDate, now);
    expect(year.githubYear).not.toBeNull();
    expect(year.githubYear?.weeks).toHaveLength(53);
    expect(year.githubYear?.weeks[0]).toHaveLength(7);
    expect(year.githubYear?.totalDots).toBe(18);
    expect(year.githubYear?.activeDays).toBe(3);
    expect(year.headline).toContain('18 dots');
  });

  it('validates real calendar dates and rejects impossible or far-future date keys', () => {
    const now = new Date(2026, 11, 21, 12, 0); // 2026-12-21
    expect(isValidStatsDateKey('2026-12-21', now)).toBe(true); // today
    expect(isValidStatsDateKey('2026-12-22', now)).toBe(true); // tomorrow (tz skew allowed)
    expect(isValidStatsDateKey('2024-02-29', now)).toBe(true); // valid leap day

    // Impossible calendar dates
    expect(isValidStatsDateKey('2026-02-31', now)).toBe(false);
    expect(isValidStatsDateKey('2026-02-29', now)).toBe(false); // 2026 is not leap year
    expect(isValidStatsDateKey('2026-04-31', now)).toBe(false);
    expect(isValidStatsDateKey('2026-99-99', now)).toBe(false);
    expect(isValidStatsDateKey('2026-00-10', now)).toBe(false);
    expect(isValidStatsDateKey('2026-12-00', now)).toBe(false);

    // Dates strictly after tomorrow
    expect(isValidStatsDateKey('2026-12-23', now)).toBe(false);
    expect(isValidStatsDateKey('2099-01-01', now)).toBe(false);
  });
});
