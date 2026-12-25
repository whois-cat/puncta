import type { PomodoroMode, PomodoroState, PomodoroStatus } from '../types';

export type { PomodoroMode, PomodoroState, PomodoroStatus };

export interface NotificationPermissionResult {
  granted: boolean;
  denied: boolean;
  error?: string;
}

export const POMODORO_STORAGE_KEY = 'puncta_pomodoro_v1';
export const POMODORO_ALARM_NAME = 'puncta_pomodoro_end';

const DEFAULT_FOCUS_MIN = 25;
const DEFAULT_BREAK_MIN = 5;
const MIN_DURATION = 1;
const MAX_FOCUS = 180;
const MAX_BREAK = 60;
const LATE_ALERT_MAX_MS = 10 * 60_000;

/* eslint-disable @typescript-eslint/no-explicit-any */
const g = globalThis as any;

function hasChromeStorage(): boolean {
  return !!g.chrome?.storage?.local;
}

function localDateKey(nowMs: number): string {
  const d = new Date(nowMs);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function clampDurationMinutes(
  value: number,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function createDefaultPomodoroState(nowMs: number = Date.now()): PomodoroState {
  return {
    mode: 'focus',
    status: 'idle',
    focusMinutes: DEFAULT_FOCUS_MIN,
    breakMinutes: DEFAULT_BREAK_MIN,
    endTimeMs: null,
    remainingMs: DEFAULT_FOCUS_MIN * 60_000,
    notificationsEnabled: false,
    completedToday: 0,
    completedDateKey: localDateKey(nowMs),
  };
}

export function getEffectiveRemainingMs(
  state: PomodoroState,
  nowMs: number = Date.now(),
): number {
  if (state.status === 'running' && state.endTimeMs != null) {
    return Math.max(0, state.endTimeMs - nowMs);
  }
  return Math.max(0, state.remainingMs);
}

export function formatTimerMs(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSec = Math.ceil(safe / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function normalizeState(raw: unknown, nowMs: number): PomodoroState {
  const def = createDefaultPomodoroState(nowMs);
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Partial<PomodoroState>;
  const focusMinutes = clampDurationMinutes(
    r.focusMinutes as number,
    MIN_DURATION,
    MAX_FOCUS,
    def.focusMinutes,
  );
  const breakMinutes = clampDurationMinutes(
    r.breakMinutes as number,
    MIN_DURATION,
    MAX_BREAK,
    def.breakMinutes,
  );
  const mode: PomodoroMode = r.mode === 'break' ? 'break' : 'focus';
  let status: PomodoroStatus =
    r.status === 'running' || r.status === 'paused' ? r.status : 'idle';
  const endTimeMs =
    typeof r.endTimeMs === 'number' && Number.isFinite(r.endTimeMs) ? r.endTimeMs : null;
  if (status === 'running' && endTimeMs == null) status = 'idle';
  const phaseMs = (mode === 'focus' ? focusMinutes : breakMinutes) * 60_000;
  const remainingMs =
    typeof r.remainingMs === 'number' && Number.isFinite(r.remainingMs)
      ? Math.min(phaseMs, Math.max(0, r.remainingMs))
      : phaseMs;
  const key = typeof r.completedDateKey === 'string' ? r.completedDateKey : def.completedDateKey;
  const count =
    typeof r.completedToday === 'number' && Number.isFinite(r.completedToday) && r.completedToday >= 0
      ? Math.floor(r.completedToday)
      : 0;
  const sameDay = key === def.completedDateKey;
  const lastCompletedEndTimeMs =
    typeof r.lastCompletedEndTimeMs === 'number' && Number.isFinite(r.lastCompletedEndTimeMs)
      ? r.lastCompletedEndTimeMs
      : undefined;

  return {
    mode,
    status,
    focusMinutes,
    breakMinutes,
    endTimeMs: status === 'running' ? endTimeMs : null,
    remainingMs: status === 'idle' && remainingMs === 0 ? phaseMs : remainingMs,
    notificationsEnabled: r.notificationsEnabled === true,
    completedToday: sameDay ? count : 0,
    completedDateKey: def.completedDateKey,
    ...(lastCompletedEndTimeMs !== undefined ? { lastCompletedEndTimeMs } : {}),
  };
}

/** Pure phase completion: focus -> break (counts a session), break -> focus. */
export function completePomodoroPhase(
  state: PomodoroState,
  nowMs: number = Date.now(),
): PomodoroState {
  const todayKey = localDateKey(nowMs);
  const base = state.completedDateKey === todayKey ? state.completedToday : 0;
  const completedEnd =
    typeof state.endTimeMs === 'number' && Number.isFinite(state.endTimeMs)
      ? state.endTimeMs
      : state.lastCompletedEndTimeMs;
  const completionMeta =
    completedEnd !== undefined ? { lastCompletedEndTimeMs: completedEnd } : {};

  if (state.mode === 'focus') {
    return {
      ...state,
      ...completionMeta,
      status: 'idle',
      mode: 'break',
      remainingMs: state.breakMinutes * 60_000,
      endTimeMs: null,
      completedToday: base + 1,
      completedDateKey: todayKey,
    };
  }
  return {
    ...state,
    ...completionMeta,
    status: 'idle',
    mode: 'focus',
    remainingMs: state.focusMinutes * 60_000,
    endTimeMs: null,
    completedToday: base,
    completedDateKey: todayKey,
  };
}

async function readRaw(): Promise<unknown> {
  if (hasChromeStorage()) {
    const res = await g.chrome.storage.local.get(POMODORO_STORAGE_KEY);
    return res?.[POMODORO_STORAGE_KEY];
  }
  try {
    const s = g.localStorage?.getItem(POMODORO_STORAGE_KEY);
    return s ? JSON.parse(s) : undefined;
  } catch {
    return undefined;
  }
}

export async function loadPomodoroState(): Promise<PomodoroState> {
  const now = Date.now();
  let state = normalizeState(await readRaw(), now);
  // Give Chrome's background alarm handler a 5s window to fire the OS notification before completing locally
  const graceMs = hasChromeStorage() && g.chrome?.alarms ? 5000 : 0;
  if (
    state.status === 'running' &&
    state.endTimeMs != null &&
    now >= state.endTimeMs + graceMs &&
    state.lastCompletedEndTimeMs !== state.endTimeMs
  ) {
    const finished = state;
    state = completePomodoroPhase(state, now);
    await savePomodoroState(state);
    // Saving cleared an alarm that may not have fired yet, so alert from here. Much later than
    // that, Chrome was most likely closed and the alert would only confuse.
    if (finished.notificationsEnabled && now - finished.endTimeMs! < LATE_ALERT_MAX_MS) {
      const nextMinutes = state.mode === 'focus' ? state.focusMinutes : state.breakMinutes;
      void firePomodoroNotification(finished.mode, nextMinutes, finished.endTimeMs);
    }
  }
  return state;
}

export async function savePomodoroState(state: PomodoroState): Promise<void> {
  if (hasChromeStorage()) {
    // Update/clear alarms BEFORE persisting storage so stale alarms cannot race a fresh write
    const alarms = g.chrome.alarms;
    if (alarms) {
      try {
        if (state.status === 'running' && state.endTimeMs != null) {
          await alarms.clear(POMODORO_ALARM_NAME);
          await alarms.create(POMODORO_ALARM_NAME, { when: state.endTimeMs });
        } else {
          await alarms.clear(POMODORO_ALARM_NAME);
        }
      } catch {
        /* alarms unavailable */
      }
    }
    await g.chrome.storage.local.set({ [POMODORO_STORAGE_KEY]: state });
    return;
  }
  try {
    g.localStorage?.setItem(POMODORO_STORAGE_KEY, JSON.stringify(state));
    g.dispatchEvent?.(new CustomEvent('puncta-pomodoro-local', { detail: state }));
  } catch {
    /* storage unavailable */
  }
}

export function subscribePomodoroChanges(cb: (state: PomodoroState) => void): () => void {
  if (hasChromeStorage() && g.chrome.storage.onChanged) {
    const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'local' || !changes[POMODORO_STORAGE_KEY]) return;
      cb(normalizeState(changes[POMODORO_STORAGE_KEY].newValue, Date.now()));
    };
    g.chrome.storage.onChanged.addListener(listener);
    return () => g.chrome.storage.onChanged.removeListener(listener);
  }
  if (typeof g.addEventListener !== 'function') return () => undefined;
  const onLocal = (e: Event) => cb(normalizeState((e as CustomEvent).detail, Date.now()));
  const onStorage = (e: StorageEvent) => {
    if (e.key !== POMODORO_STORAGE_KEY) return;
    try {
      cb(normalizeState(e.newValue ? JSON.parse(e.newValue) : undefined, Date.now()));
    } catch {
      /* ignore */
    }
  };
  g.addEventListener('puncta-pomodoro-local', onLocal);
  g.addEventListener('storage', onStorage);
  return () => {
    g.removeEventListener('puncta-pomodoro-local', onLocal);
    g.removeEventListener('storage', onStorage);
  };
}

function chromePermissionsContains(
  permissions: string[],
): Promise<{ granted: boolean; error?: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: { granted: boolean; error?: string }) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    try {
      const maybePromise = g.chrome.permissions.contains({ permissions }, (granted: boolean) => {
        const err = g.chrome?.runtime?.lastError?.message;
        if (err) {
          finish({ granted: false, error: err });
        } else {
          finish({ granted: Boolean(granted) });
        }
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(
          (granted: boolean) => finish({ granted: Boolean(granted) }),
          (err: unknown) =>
            finish({ granted: false, error: err instanceof Error ? err.message : String(err) }),
        );
      }
    } catch (err) {
      finish({ granted: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
}

function chromePermissionsRequest(
  permissions: string[],
): Promise<NotificationPermissionResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: NotificationPermissionResult) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    try {
      const maybePromise = g.chrome.permissions.request({ permissions }, (granted: boolean) => {
        const err = g.chrome?.runtime?.lastError?.message;
        if (err) {
          finish({ granted: false, denied: false, error: err });
        } else {
          const ok = Boolean(granted);
          finish({ granted: ok, denied: !ok });
        }
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(
          (granted: boolean) => {
            const ok = Boolean(granted);
            finish({ granted: ok, denied: !ok });
          },
          (err: unknown) =>
            finish({
              granted: false,
              denied: false,
              error: err instanceof Error ? err.message : String(err),
            }),
        );
      }
    } catch (err) {
      finish({
        granted: false,
        denied: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

export async function hasNotificationsPermission(): Promise<boolean> {
  if (g.chrome?.permissions?.contains) {
    const res = await chromePermissionsContains(['notifications']);
    return res.granted;
  }
  return typeof g.Notification === 'function' && g.Notification.permission === 'granted';
}

export async function requestNotificationsPermissionDetailed(): Promise<NotificationPermissionResult> {
  if (g.chrome?.permissions?.request) {
    return chromePermissionsRequest(['notifications']);
  }
  if (typeof g.Notification === 'function') {
    try {
      const perm = await g.Notification.requestPermission();
      if (perm === 'granted') return { granted: true, denied: false };
      return { granted: false, denied: perm === 'denied' };
    } catch (err) {
      return {
        granted: false,
        denied: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
  return { granted: false, denied: false, error: 'Notifications API unavailable' };
}

export async function firePomodoroNotification(
  modeFinished: PomodoroMode,
  nextMinutes: number,
  endTimeMs?: number | null,
): Promise<void> {
  const title = modeFinished === 'focus' ? 'Focus complete' : 'Break over';
  const message =
    modeFinished === 'focus'
      ? `Nice work. Take a ${nextMinutes} min break.`
      : `Ready for the next ${nextMinutes} min focus session?`;
  if (!(await hasNotificationsPermission())) return;

  const idSuffix =
    typeof endTimeMs === 'number' && Number.isFinite(endTimeMs) ? endTimeMs : Date.now();
  const notificationId = `puncta_pomodoro_done_${idSuffix}`;

  if (g.chrome?.notifications?.create) {
    const iconUrl =
      typeof g.chrome?.runtime?.getURL === 'function'
        ? g.chrome.runtime.getURL('icons/icon128.png')
        : 'icons/icon128.png';
    try {
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        const maybePromise = g.chrome.notifications.create(
          notificationId,
          {
            type: 'basic',
            iconUrl,
            title,
            message,
            priority: 2,
          },
          () => {
            void g.chrome?.runtime?.lastError;
            done();
          },
        );
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(done, done);
        }
      });
    } catch {
      /* ignore notification creation errors */
    }
    return;
  }
  if (typeof g.Notification === 'function') {
    try {
      new g.Notification(title, { body: message, tag: notificationId });
    } catch {
      /* ignore */
    }
  }
}
