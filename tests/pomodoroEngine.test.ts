import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  POMODORO_ALARM_NAME,
  POMODORO_STORAGE_KEY,
  clampDurationMinutes,
  completePomodoroPhase,
  createDefaultPomodoroState,
  firePomodoroNotification,
  formatTimerMs,
  getEffectiveRemainingMs,
  loadPomodoroState,
  requestNotificationsPermissionDetailed,
  savePomodoroState,
} from '../src/pomodoro/pomodoroEngine';

describe('constants', () => {
  it('exposes storage key and alarm name', () => {
    expect(POMODORO_STORAGE_KEY).toBe('puncta_pomodoro_v1');
    expect(POMODORO_ALARM_NAME).toBe('puncta_pomodoro_end');
  });
});

describe('clampDurationMinutes', () => {
  it('clamps to range', () => {
    expect(clampDurationMinutes(0, 1, 60, 5)).toBe(1);
    expect(clampDurationMinutes(500, 1, 60, 5)).toBe(60);
    expect(clampDurationMinutes(25, 1, 60, 5)).toBe(25);
  });
  it('rounds and falls back on invalid input', () => {
    expect(clampDurationMinutes(24.6, 1, 60, 5)).toBe(25);
    expect(clampDurationMinutes(NaN, 1, 60, 5)).toBe(5);
    expect(clampDurationMinutes(Infinity, 1, 60, 5)).toBe(5);
  });
});

describe('formatTimerMs', () => {
  it('formats MM:SS', () => {
    expect(formatTimerMs(0)).toBe('00:00');
    expect(formatTimerMs(25 * 60_000)).toBe('25:00');
    expect(formatTimerMs(61_000)).toBe('01:01');
    expect(formatTimerMs(100 * 60_000)).toBe('100:00');
  });
  it('rounds partial seconds up and guards negatives', () => {
    expect(formatTimerMs(59_001)).toBe('01:00');
    expect(formatTimerMs(-5)).toBe('00:00');
    expect(formatTimerMs(NaN)).toBe('00:00');
  });
});

describe('createDefaultPomodoroState', () => {
  it('has expected defaults', () => {
    const now = new Date(2026, 11, 22, 10, 0, 0).getTime();
    const s = createDefaultPomodoroState(now);
    expect(s).toMatchObject({
      mode: 'focus',
      status: 'idle',
      focusMinutes: 25,
      breakMinutes: 5,
      endTimeMs: null,
      remainingMs: 25 * 60_000,
      notificationsEnabled: false,
      completedToday: 0,
      completedDateKey: '2026-12-22',
    });
  });
});

describe('getEffectiveRemainingMs', () => {
  it('uses endTimeMs when running', () => {
    const s = { ...createDefaultPomodoroState(0), status: 'running' as const, endTimeMs: 10_000 };
    expect(getEffectiveRemainingMs(s, 4_000)).toBe(6_000);
    expect(getEffectiveRemainingMs(s, 20_000)).toBe(0);
  });
  it('uses remainingMs when idle or paused', () => {
    const s = { ...createDefaultPomodoroState(0), status: 'paused' as const, remainingMs: 42_000 };
    expect(getEffectiveRemainingMs(s, 999_999)).toBe(42_000);
  });
});

describe('completePomodoroPhase', () => {
  it('focus -> break increments counter and records lastCompletedEndTimeMs', () => {
    const now = new Date(2026, 11, 22, 10).getTime();
    const s = { ...createDefaultPomodoroState(now), status: 'running' as const, endTimeMs: now };
    const n = completePomodoroPhase(s, now);
    expect(n).toMatchObject({
      mode: 'break',
      status: 'idle',
      remainingMs: 300_000,
      endTimeMs: null,
      completedToday: 1,
      lastCompletedEndTimeMs: now,
    });
  });
  it('resets counter on a new day and break -> focus', () => {
    const day1 = new Date(2026, 11, 22, 10).getTime();
    const day2 = new Date(2026, 11, 23, 10).getTime();
    const s = { ...createDefaultPomodoroState(day1), completedToday: 4 };
    expect(completePomodoroPhase(s, day2)).toMatchObject({ completedToday: 1, completedDateKey: '2026-12-23' });
    const b = { ...s, mode: 'break' as const, status: 'running' as const };
    expect(completePomodoroPhase(b, day1)).toMatchObject({ mode: 'focus', remainingMs: 25 * 60_000, completedToday: 4 });
  });
});

describe('chrome extension Pomodoro reliability', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const g = globalThis as any;
  const origChrome = g.chrome;

  afterEach(() => {
    g.chrome = origChrome;
  });

  it('updates chrome.alarms before writing chrome.storage.local in savePomodoroState', async () => {
    const order: string[] = [];
    g.chrome = {
      alarms: {
        clear: vi.fn(async () => {
          order.push('alarms.clear');
        }),
        create: vi.fn(async () => {
          order.push('alarms.create');
        }),
      },
      storage: {
        local: {
          set: vi.fn(async () => {
            order.push('storage.set');
          }),
        },
      },
    };

    const state = {
      ...createDefaultPomodoroState(1_000),
      status: 'running' as const,
      endTimeMs: 60_000,
    };
    await savePomodoroState(state);
    expect(order).toEqual(['alarms.clear', 'alarms.create', 'storage.set']);
  });

  it('uses deterministic notification ID and chrome.runtime.getURL for iconUrl', async () => {
    const createMock = vi.fn((_id, _opts, cb) => cb?.('id'));
    g.chrome = {
      runtime: {
        lastError: undefined,
        getURL: (p: string) => `chrome-extension://abc/${p}`,
      },
      permissions: {
        contains: vi.fn((_req, cb) => cb(true)),
      },
      notifications: {
        create: createMock,
      },
    };

    await firePomodoroNotification('focus', 5, 1766400000000);
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][0]).toBe('puncta_pomodoro_done_1766400000000');
    expect(createMock.mock.calls[0][1].iconUrl).toBe('chrome-extension://abc/icons/icon128.png');
  });

  it.each([
    ['leaves a fresh deadline to the alarm', 500, 'running', 0],
    ['alerts itself when the alarm is late', 6_000, 'idle', 1],
    ['stays silent about a timer from hours ago', 5 * 3_600_000, 'idle', 0],
  ])('opening a tab %s', async (_name, late, status, alerts) => {
    const endTimeMs = Date.now() - late;
    const saved = {
      ...createDefaultPomodoroState(),
      status: 'running',
      endTimeMs,
      notificationsEnabled: true,
    };
    const create = vi.fn((_id, _opts, cb) => cb?.('id'));
    g.chrome = {
      runtime: { getURL: (p: string) => p },
      alarms: { clear: vi.fn(async () => true), create: vi.fn() },
      permissions: { contains: vi.fn((_req, cb) => cb(true)) },
      notifications: { create },
      storage: { local: { get: async () => ({ [POMODORO_STORAGE_KEY]: saved }), set: vi.fn() } },
    };

    expect((await loadPomodoroState()).status).toBe(status);
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(create).toHaveBeenCalledTimes(alerts);
    if (alerts) expect(create.mock.calls[0][0]).toBe(`puncta_pomodoro_done_${endTimeMs}`);
  });

  it('surfaces chrome.runtime.lastError in requestNotificationsPermissionDetailed', async () => {
    g.chrome = {
      runtime: {
        lastError: { message: 'Must be called during user gesture' },
      },
      permissions: {
        request: vi.fn((_req, cb) => cb(false)),
      },
    };

    const res = await requestNotificationsPermissionDetailed();
    expect(res).toEqual({
      granted: false,
      denied: false,
      error: 'Must be called during user gesture',
    });
  });
});
