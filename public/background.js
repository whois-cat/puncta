// Puncta MV3 background service worker — local Pomodoro timer completion.
// Plain JS (copied verbatim into dist/). Keep keys in sync with src/pomodoro/pomodoroEngine.ts.
const POMODORO_STORAGE_KEY = 'puncta_pomodoro_v1';
const POMODORO_ALARM_NAME = 'puncta_pomodoro_end';
const DEFAULT_FOCUS_MIN = 25;
const DEFAULT_BREAK_MIN = 5;

function localDateKey(ms) {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() + '-' + mm + '-' + dd;
}

function clampInt(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function sanitizeCount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

function hasNotificationsPermission() {
  if (!chrome.permissions || typeof chrome.permissions.contains !== 'function') {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (granted) => {
      if (settled) return;
      settled = true;
      resolve(Boolean(granted));
    };
    try {
      const maybePromise = chrome.permissions.contains({ permissions: ['notifications'] }, (granted) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          finish(false);
          return;
        }
        finish(granted);
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(finish, () => finish(false));
      }
    } catch {
      finish(false);
    }
  });
}

function createNotificationSafe(notificationId, options) {
  if (!chrome.notifications || typeof chrome.notifications.create !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    try {
      const maybePromise = chrome.notifications.create(notificationId, options, () => {
        void (chrome.runtime && chrome.runtime.lastError);
        done();
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(done, done);
      }
    } catch {
      done();
    }
  });
}

async function completeStoredPomodoro(state, now, shouldNotify) {
  const focusMinutes = clampInt(state.focusMinutes, 1, 180, DEFAULT_FOCUS_MIN);
  const breakMinutes = clampInt(state.breakMinutes, 1, 60, DEFAULT_BREAK_MIN);
  const todayKey = localDateKey(now);
  const base = state.completedDateKey === todayKey ? sanitizeCount(state.completedToday) : 0;
  const finished = state.mode === 'break' ? 'break' : 'focus';
  const endTimeMs = state.endTimeMs;

  let next;
  let nextMinutes;
  if (finished === 'focus') {
    nextMinutes = breakMinutes;
    next = {
      ...state,
      focusMinutes,
      breakMinutes,
      status: 'idle',
      mode: 'break',
      remainingMs: breakMinutes * 60000,
      endTimeMs: null,
      completedToday: base + 1,
      completedDateKey: todayKey,
      lastCompletedEndTimeMs: endTimeMs,
    };
  } else {
    nextMinutes = focusMinutes;
    next = {
      ...state,
      focusMinutes,
      breakMinutes,
      status: 'idle',
      mode: 'focus',
      remainingMs: focusMinutes * 60000,
      endTimeMs: null,
      completedToday: base,
      completedDateKey: todayKey,
      lastCompletedEndTimeMs: endTimeMs,
    };
  }

  await chrome.storage.local.set({ [POMODORO_STORAGE_KEY]: next });

  if (shouldNotify && state.notificationsEnabled === true) {
    try {
      const granted = await hasNotificationsPermission();
      if (granted && chrome.notifications) {
        const focusDone = finished === 'focus';
        const iconUrl =
          chrome.runtime && typeof chrome.runtime.getURL === 'function'
            ? chrome.runtime.getURL('icons/icon128.png')
            : 'icons/icon128.png';
        await createNotificationSafe('puncta_pomodoro_done_' + endTimeMs, {
          type: 'basic',
          iconUrl,
          title: focusDone ? 'Focus complete' : 'Break over',
          message: focusDone
            ? 'Nice work. Take a ' + nextMinutes + ' min break.'
            : 'Ready for the next ' + nextMinutes + ' min focus session?',
          priority: 2,
        });
      }
    } catch {
      // Notification failure must never break timer state transition
    }
  }
}

async function handlePomodoroEnd() {
  const res = await chrome.storage.local.get(POMODORO_STORAGE_KEY);
  const state = res[POMODORO_STORAGE_KEY];
  if (!state || state.status !== 'running') return;

  const now = Date.now();
  // Verify alarm actually corresponds to an expired (or imminent <= 2s) timer and hasn't already completed
  if (
    typeof state.endTimeMs !== 'number' ||
    !Number.isFinite(state.endTimeMs) ||
    now + 2000 < state.endTimeMs ||
    state.lastCompletedEndTimeMs === state.endTimeMs
  ) {
    return;
  }

  await completeStoredPomodoro(state, now, true);
}

async function reconcilePomodoroOnStartup() {
  const res = await chrome.storage.local.get(POMODORO_STORAGE_KEY);
  const state = res[POMODORO_STORAGE_KEY];
  if (!state || state.status !== 'running') return;

  const now = Date.now();
  if (typeof state.endTimeMs !== 'number' || !Number.isFinite(state.endTimeMs)) {
    const focusMinutes = clampInt(state.focusMinutes, 1, 180, DEFAULT_FOCUS_MIN);
    const breakMinutes = clampInt(state.breakMinutes, 1, 60, DEFAULT_BREAK_MIN);
    const mode = state.mode === 'break' ? 'break' : 'focus';
    await chrome.alarms.clear(POMODORO_ALARM_NAME);
    await chrome.storage.local.set({
      [POMODORO_STORAGE_KEY]: {
        ...state,
        focusMinutes,
        breakMinutes,
        mode,
        status: 'idle',
        endTimeMs: null,
        remainingMs: (mode === 'focus' ? focusMinutes : breakMinutes) * 60000,
      },
    });
    return;
  }

  if (state.endTimeMs > now) {
    await chrome.alarms.create(POMODORO_ALARM_NAME, { when: state.endTimeMs });
  } else if (state.lastCompletedEndTimeMs !== state.endTimeMs) {
    await chrome.alarms.clear(POMODORO_ALARM_NAME);
    await completeStoredPomodoro(state, now, false);
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === POMODORO_ALARM_NAME) {
    handlePomodoroEnd().catch(() => {});
  }
});

if (chrome.runtime && chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    reconcilePomodoroOnStartup().catch(() => {});
  });
}

// Firefox only: a closing tab hands over its last edit here, see handOverUnconfirmed().
// Only Puncta's own pages can send this message.
if (chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message && message.type === 'puncta-save' && message.items) {
      chrome.storage.local
        .set(message.items)
        .catch(() => {})
        .finally(() => sendResponse());
      return true; // keeps the background script awake until the write is done
    }
    return false;
  });
}
