import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MAX_NOTE_TABS,
  type AccentValue,
  type AppView,
  type BookmarkGroup,
  type CanvasTone,
  type DayStartHour,
  type DefaultViewMode,
  type EditorFontSize,
  type NoteMeta,
  type PinnedGroupsStyle,
  type PunctaState,
  type StatsScale,
  type SyncStatus,
  type ThemeMode,
} from './types';
import { reconcilePins, removePinFromAllGroups } from './bookmarks/pinnedGroups';
import {
  HybridStorageManager,
  TAB_WRITER_ID,
  createDefaultState,
  recordDeletedNotes,
  restoreBackup,
  parseFullBackupJson,
  serializeFullBackupJson,
} from './storage/hybridStorage';
import {
  appendBookmarkTaskToMarkdown,
  clearCompletedTasks,
  countCompletedTasks,
  parseAllSheetsBundle,
  resetCompletedTasks,
  serializeAllSheetsBundle,
} from './storage/markdownCodec';
import { recordTaskCompletionDelta } from './storage/statsEngine';
import { SYNC_QUOTA_BYTES } from './storage/syncChunker';
import { getLocalDateKey } from './utils/urlGuard';
import { applyThemeAndAccent } from './utils/theme';
import { NoteTabs } from './components/NoteTabs';
import { BookmarksBoard } from './bookmarks/BookmarksBoard';

const PunctaEditor = lazy(() =>
  import('./editor/PunctaEditor').then((m) => ({ default: m.PunctaEditor }))
);
const ZenOverlay = lazy(() =>
  import('./zen/ZenOverlay').then((m) => ({ default: m.ZenOverlay }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const CommandSearch = lazy(() =>
  import('./components/CommandSearch').then((m) => ({ default: m.CommandSearch }))
);

const LAST_VIEW_STORAGE_KEY = 'puncta_last_view_v1';
const ACTIVE_NOTE_STORAGE_KEY = 'puncta_active_note_v1';

function readActiveNoteId(): string {
  try {
    return localStorage.getItem(ACTIVE_NOTE_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveActiveNoteId(noteId: string): void {
  try {
    localStorage.setItem(ACTIVE_NOTE_STORAGE_KEY, noteId);
  } catch {
    // Ignore storage errors
  }
}

function readLastWorkspaceView(): 'notes' | 'bookmarks' {
  try {
    return localStorage.getItem(LAST_VIEW_STORAGE_KEY) === 'bookmarks' ? 'bookmarks' : 'notes';
  } catch {
    return 'notes';
  }
}

function saveLastWorkspaceView(view: 'notes' | 'bookmarks'): void {
  try {
    localStorage.setItem(LAST_VIEW_STORAGE_KEY, view);
  } catch {
    // Ignore storage errors
  }
}

function supportsFineHover(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches;
}
import {
  hasBookmarksPermission,
  loadBookmarkWorkspace,
  requestBookmarksPermission,
  flattenFolderLinks,
  subscribeBookmarkChanges,
  type BookmarkBoardFolder,
  type BookmarkLink,
} from './bookmarks/chromeBookmarks';
import {
  completePomodoroPhase,
  firePomodoroNotification,
  formatTimerMs,
  getEffectiveRemainingMs,
  loadPomodoroState,
  savePomodoroState,
  subscribePomodoroChanges,
  type PomodoroState,
} from './pomodoro/pomodoroEngine';
import { BROWSER_NAME, SYNC_ACCOUNT, SYNC_NAME } from './utils/browser';

function hasChromeAlarms(): boolean {
  const g = globalThis as unknown as { chrome?: { alarms?: unknown } };
  return Boolean(g.chrome?.alarms);
}

function downloadTextFile(
  filename: string,
  content: string,
  mimeType: string = 'text/markdown;charset=utf-8'
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const App: React.FC = () => {
  const [state, setState] = useState<PunctaState | null>(null);
  const [view, setView] = useState<AppView>('notes');
  // Kept per tab: switching sheets here must not switch them in other tabs or devices
  const [activeNoteId, setActiveNoteId] = useState(readActiveNoteId);
  const [externalVersion, setExternalVersion] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [dueDailyNoteIds, setDueDailyNoteIds] = useState<string[]>([]);

  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    state: 'synced',
    bytesUsed: 0,
    quotaBytes: SYNC_QUOTA_BYTES,
  });

  const [bmPermission, setBmPermission] = useState(false);
  const bookmarksRunRef = useRef(0);
  const [bmQuickSites, setBmQuickSites] = useState<BookmarkLink[]>([]);
  const [bmQuickSitesParentId, setBmQuickSitesParentId] = useState('1');
  const [bmOtherBookmarksId, setBmOtherBookmarksId] = useState('2');
  const [bmFolders, setBmFolders] = useState<BookmarkBoardFolder[]>([]);
  const [pomo, setPomo] = useState<PomodoroState | null>(null);
  const [pomoNowMs, setPomoNowMs] = useState(() => Date.now());

  const storageRef = useRef<HybridStorageManager | null>(null);
  const stateRef = useRef<PunctaState | null>(null);
  stateRef.current = state;
  const pomoRef = useRef<PomodoroState | null>(null);
  pomoRef.current = pomo;
  const handledPomoEndTimeRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const lastWorkspaceViewRef = useRef<'notes' | 'bookmarks'>('notes');
  const viewHoverTimerRef = useRef<number | null>(null);

  const selectWorkspaceView = useCallback((next: 'notes' | 'bookmarks') => {
    if (viewHoverTimerRef.current !== null) {
      window.clearTimeout(viewHoverTimerRef.current);
      viewHoverTimerRef.current = null;
    }
    lastWorkspaceViewRef.current = next;
    saveLastWorkspaceView(next);
    setView(next);
  }, []);

  const selectNote = useCallback((noteId: string) => {
    saveActiveNoteId(noteId);
    setActiveNoteId(noteId);
  }, []);

  const scheduleViewHover = useCallback(
    (next: 'notes' | 'bookmarks') => {
      if (!stateRef.current?.meta.settings.hoverSwitchTabs || !supportsFineHover()) return;
      if (viewHoverTimerRef.current !== null) {
        window.clearTimeout(viewHoverTimerRef.current);
      }
      viewHoverTimerRef.current = window.setTimeout(() => {
        lastWorkspaceViewRef.current = next;
        saveLastWorkspaceView(next);
        setView(next);
        viewHoverTimerRef.current = null;
      }, 90);
    },
    []
  );

  const cancelViewHover = useCallback(() => {
    if (viewHoverTimerRef.current !== null) {
      window.clearTimeout(viewHoverTimerRef.current);
      viewHoverTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (viewHoverTimerRef.current !== null) {
        window.clearTimeout(viewHoverTimerRef.current);
      }
    };
  }, []);

  const showNotice = useCallback((msg: string) => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    setNotice(msg);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2600);
  }, []);

  const refreshBookmarks = useCallback(async () => {
    const run = ++bookmarksRunRef.current;
    const granted = await hasBookmarksPermission();
    const ws = granted ? await loadBookmarkWorkspace() : null;
    // A newer refresh has started meanwhile; this answer may already be old
    if (run !== bookmarksRunRef.current) return;
    setBmPermission(granted);
    if (ws) {
      setBmQuickSites(ws.quickSites);
      setBmQuickSitesParentId(ws.bookmarksBarId);
      setBmOtherBookmarksId(ws.otherBookmarksId);
      setBmFolders(ws.folders);
    } else {
      setBmQuickSites([]);
      setBmFolders([]);
    }
  }, []);

  // Bootstrap storage & subscriptions
  useEffect(() => {
    const manager = new HybridStorageManager({
      onRemoteUpdate: (remoteState) => {
        stateRef.current = remoteState;
        setState(remoteState);
        setExternalVersion((v) => v + 1);
      },
      onSyncStatus: (status) => {
        setSyncStatus(status);
      },
      onLocalSaveFailed: setSaveFailed,
    });
    storageRef.current = manager;

    void manager.load().then((loaded) => {
      stateRef.current = loaded;
      setState(loaded);
      const pref = loaded.meta.settings.defaultView ?? 'notes';
      const initialView: 'notes' | 'bookmarks' =
        pref === 'bookmarks'
          ? 'bookmarks'
          : pref === 'last'
            ? readLastWorkspaceView()
            : 'notes';
      lastWorkspaceViewRef.current = initialView;
      setView(initialView);
      applyThemeAndAccent(
        loaded.meta.settings.theme,
        loaded.meta.settings.accent,
        loaded.meta.settings.canvasTone ?? 'crisp',
        loaded.meta.settings.fontSize ?? 'md'
      );
    }).catch(() => setLoadFailed(true));
    manager.subscribe();
    void refreshBookmarks();

    return () => {
      manager.unsubscribe();
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, [refreshBookmarks]);

  // Follow bookmark edits made in Chrome itself or in another tab
  useEffect(() => {
    if (!bmPermission) return;
    const unsubscribe = subscribeBookmarkChanges(() => void refreshBookmarks());
    // Chrome may freeze a background tab, and a frozen tab can miss changes
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshBookmarks();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [bmPermission, refreshBookmarks]);

  // Subscribe to live Pomodoro state for the topbar Hide all indicator
  useEffect(() => {
    let active = true;
    void loadPomodoroState().then((loaded) => {
      if (!active) return;
      pomoRef.current = loaded;
      setPomo(loaded);
      setPomoNowMs(Date.now());
    });
    const unsubscribe = subscribePomodoroChanges((updated) => {
      if (!active) return;
      pomoRef.current = updated;
      setPomo(updated);
      setPomoNowMs(Date.now());
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // 1-second interval ONLY while the Pomodoro timer is actively running;
  // also expires running timers when on Notes/Bookmarks so topbar never freezes on 00:00.
  useEffect(() => {
    if (pomo?.status !== 'running' || pomo.endTimeMs == null) return;

    const endTime = pomo.endTimeMs;
    const isExtensionMode = hasChromeAlarms();
    const graceMs = isExtensionMode ? 5000 : 0;

    const tick = () => {
      const now = Date.now();
      setPomoNowMs(now);

      if (view === 'zen') return;
      const latest = pomoRef.current;
      if (
        latest &&
        latest.status === 'running' &&
        latest.endTimeMs === endTime &&
        now >= endTime + graceMs &&
        handledPomoEndTimeRef.current !== endTime
      ) {
        handledPomoEndTimeRef.current = endTime;
        const finishedMode = latest.mode;
        const nextState = completePomodoroPhase(latest, now);
        const nextMinutes =
          nextState.mode === 'focus' ? nextState.focusMinutes : nextState.breakMinutes;

        pomoRef.current = nextState;
        setPomo(nextState);
        void savePomodoroState(nextState);
        // The notification id is the same as in background.js, so the two never show up twice
        if (latest.notificationsEnabled) {
          void firePomodoroNotification(finishedMode, nextMinutes, endTime);
        }
      }
    };

    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [pomo?.status, pomo?.endTimeMs, view]);

  // Apply theme, tone, font size & accent whenever settings change
  useEffect(() => {
    if (!state) return;
    const { theme, accent, canvasTone = 'crisp', fontSize = 'md' } = state.meta.settings;
    applyThemeAndAccent(theme, accent, canvasTone, fontSize);

    if (theme !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => applyThemeAndAccent('system', accent, canvasTone, fontSize);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [
    state?.meta.settings.theme,
    state?.meta.settings.accent,
    state?.meta.settings.canvasTone,
    state?.meta.settings.fontSize,
  ]);

  // Soft Daily Reset check for tabs left open across the day boundary:
  // never wipes checkboxes mid-session; offers a quiet "New day · Reset" pill instead.
  useEffect(() => {
    const checkDueDaily = () => {
      const prev = stateRef.current;
      if (!prev) return;
      const dayStartHour = prev.meta.settings.dayStartHour ?? 4;
      const todayKey = getLocalDateKey(new Date(), dayStartHour);
      const dueWithChecked: string[] = [];
      const silentAdvanceIds: string[] = [];

      for (const note of prev.meta.notes) {
        if (!note.dailyReset || note.lastResetDate >= todayKey) continue;
        if (countCompletedTasks(prev.contents[note.id] ?? '') > 0) {
          dueWithChecked.push(note.id);
        } else {
          silentAdvanceIds.push(note.id);
        }
      }

      if (silentAdvanceIds.length > 0) {
        const silentSet = new Set(silentAdvanceIds);
        const next: PunctaState = {
          ...prev,
          meta: {
            ...prev.meta,
            notes: prev.meta.notes.map((n) =>
              silentSet.has(n.id) ? { ...n, lastResetDate: todayKey } : n
            ),
          },
        };
        stateRef.current = next;
        setState(next);
        storageRef.current?.scheduleSave(next);
      }

      setDueDailyNoteIds(dueWithChecked);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') checkDueDaily();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    const intervalId = window.setInterval(checkDueDaily, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(intervalId);
    };
  }, []);

  const commitState = useCallback((updater: (prev: PunctaState) => PunctaState) => {
    const base = stateRef.current ?? createDefaultState();
    const next = updater(base);
    if (next === base) return;
    stateRef.current = next;
    setState(next);
    storageRef.current?.scheduleSave(next);
  }, []);

  const pinnedPageIds = state?.meta.settings.pinnedPageIds;
  useEffect(() => {
    if (!pinnedPageIds?.length) return;
    const links = [...bmQuickSites, ...bmFolders.flatMap(flattenFolderLinks)];
    commitState((prev) => {
      const fixed = reconcilePins(prev.meta.settings, links);
      if (!fixed) return prev;
      return { ...prev, meta: { ...prev.meta, settings: { ...prev.meta.settings, ...fixed } } };
    });
  }, [pinnedPageIds, bmQuickSites, bmFolders, commitState]);

  // Global keyboard shortcuts (non-conflicting with Chrome & editor)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const mod = ev.metaKey || ev.ctrlKey;

      // ⌘K / Ctrl+K -> Command Search (use ev.code so it works on Russian & English layouts)
      if (mod && ev.code === 'KeyK') {
        ev.preventDefault();
        setSettingsOpen(false);
        setSearchOpen((prev) => !prev);
        return;
      }

      // ⌘. / Ctrl+. -> Toggle Hide All (Time Matrix, works on Russian & English layouts)
      if (mod && ev.code === 'Period') {
        ev.preventDefault();
        setSearchOpen(false);
        setSettingsOpen(false);
        setView((prev) => {
          if (prev === 'zen') return lastWorkspaceViewRef.current;
          lastWorkspaceViewRef.current = prev;
          return 'zen';
        });
        return;
      }

      // Esc -> Close modal or exit Zen mode
      if (ev.key === 'Escape') {
        if (searchOpen) {
          setSearchOpen(false);
          return;
        }
        if (settingsOpen) {
          setSettingsOpen(false);
          return;
        }
        if (view === 'zen') {
          setView(lastWorkspaceViewRef.current);
          return;
        }
      }

      // Alt+B -> Toggle Notes <-> Bookmarks (avoids ⌘B bold and ⌘⇧B Chrome bookmarks bar)
      if (ev.altKey && !mod && ev.code === 'KeyB') {
        ev.preventDefault();
        selectWorkspaceView(view === 'bookmarks' ? 'notes' : 'bookmarks');
        return;
      }

      // Alt+1..7 -> Switch note sheets (avoids ⌘1..7 Chrome browser tabs)
      if (ev.altKey && !mod && ev.code.startsWith('Digit')) {
        const digit = Number(ev.code.slice(5));
        if (digit >= 1 && digit <= MAX_NOTE_TABS && state) {
          const target = state.meta.notes[digit - 1];
          if (target) {
            ev.preventDefault();
            selectWorkspaceView('notes');
            selectNote(target.id);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view, searchOpen, settingsOpen, state, selectNote, selectWorkspaceView]);

  const activeNote = useMemo<NoteMeta | undefined>(() => {
    if (!state) return undefined;
    return state.meta.notes.find((n) => n.id === activeNoteId) ?? state.meta.notes[0];
  }, [state, activeNoteId]);

  const activeContent = activeNote && state ? (state.contents[activeNote.id] ?? '') : '';
  const activeCompletedCount = useMemo(
    () => countCompletedTasks(activeContent),
    [activeContent]
  );
  const activeClearableCount = useMemo(
    () => (activeCompletedCount > 0 ? clearCompletedTasks(activeContent).removedCount : 0),
    [activeContent, activeCompletedCount]
  );

  const handleTaskToggle = useCallback(
    (delta: 1 | -1) => {
      commitState((prev) => ({
        ...prev,
        stats: recordTaskCompletionDelta(prev.stats, delta, TAB_WRITER_ID),
      }));
    },
    [commitState]
  );

  const handleClearCompleted = useCallback(
    (noteId: string) => {
      const current = stateRef.current;
      if (!current) return;
      const res = clearCompletedTasks(current.contents[noteId] ?? '');
      if (res.removedCount === 0) return;
      commitState((prev) => ({
        ...prev,
        meta: {
          ...prev.meta,
          notes: prev.meta.notes.map((n) =>
            n.id === noteId ? { ...n, updatedAt: Date.now() } : n
          ),
        },
        contents: {
          ...prev.contents,
          [noteId]: res.markdown,
        },
      }));
      setExternalVersion((v) => v + 1);
      showNotice(
        `Cleared ${res.removedCount} completed task${res.removedCount === 1 ? '' : 's'}`
      );
    },
    [commitState, showNotice]
  );

  const handleNoteChange = useCallback(
    (nextMarkdown: string) => {
      if (!activeNote) return;
      const now = Date.now();
      commitState((prev) => ({
        ...prev,
        meta: {
          ...prev.meta,
          notes: prev.meta.notes.map((n) =>
            n.id === activeNote.id ? { ...n, updatedAt: now } : n
          ),
        },
        contents: {
          ...prev.contents,
          [activeNote.id]: nextMarkdown,
        },
      }));
    },
    [activeNote, commitState]
  );

  const handleSelectNote = useCallback(
    (noteId: string) => {
      selectWorkspaceView('notes');
      selectNote(noteId);
    },
    [selectNote, selectWorkspaceView]
  );

  const handleAddNote = useCallback(() => {
    const id = `note_${Date.now().toString(36)}`;
    if ((stateRef.current?.meta.notes.length ?? 0) >= MAX_NOTE_TABS) return;
    commitState((prev) => {
      const num = prev.meta.notes.length + 1;
      const newMeta: NoteMeta = {
        id,
        title: `Sheet ${num}`,
        order: prev.meta.notes.length,
        dailyReset: false,
        lastResetDate: getLocalDateKey(),
        updatedAt: Date.now(),
      };
      return {
        ...prev,
        meta: {
          ...prev.meta,
          notes: [...prev.meta.notes, newMeta],
        },
        contents: {
          ...prev.contents,
          [id]: '',
        },
      };
    });
    selectNote(id);
  }, [commitState, selectNote]);

  const handleRenameNote = useCallback(
    (id: string, title: string) => {
      commitState((prev) => ({
        ...prev,
        meta: {
          ...prev.meta,
          notes: prev.meta.notes.map((n) =>
            n.id === id ? { ...n, title, titleUpdatedAt: Date.now() } : n
          ),
        },
      }));
    },
    [commitState]
  );

  const handleDeleteNote = useCallback(
    (id: string) => {
      if (!state || state.meta.notes.length <= 1) return;
      const content = (state.contents[id] ?? '').trim();
      const target = state.meta.notes.find((n) => n.id === id);
      if (content.length > 0) {
        const confirmed = window.confirm(`Delete sheet "${target?.title ?? 'Sheet'}"?`);
        if (!confirmed) return;
      }

      commitState((prev) => {
        const remaining = prev.meta.notes.filter((n) => n.id !== id);
        if (remaining.length === 0) return prev;
        const nextContents = { ...prev.contents };
        delete nextContents[id];
        return {
          ...prev,
          meta: {
            ...prev.meta,
            notes: remaining.map((n, idx) => ({ ...n, order: idx })),
            deletedNotes: recordDeletedNotes(prev.meta, remaining),
          },
          contents: nextContents,
        };
      });
    },
    [state, commitState]
  );

  const handleToggleDailyReset = useCallback(
    (noteId: string, enabled: boolean) => {
      const dayStartHour = stateRef.current?.meta.settings.dayStartHour ?? 4;
      setDueDailyNoteIds((prev) => prev.filter((id) => id !== noteId));
      commitState((prev) => ({
        ...prev,
        meta: {
          ...prev.meta,
          notes: prev.meta.notes.map((n) =>
            n.id === noteId
              ? {
                  ...n,
                  dailyReset: enabled,
                  lastResetDate: getLocalDateKey(new Date(), dayStartHour),
                  titleUpdatedAt: Date.now(),
                }
              : n
          ),
        },
      }));
    },
    [commitState]
  );

  const handleManualResetChecks = useCallback(
    (noteId: string) => {
      const current = stateRef.current;
      if (!current) return;
      const dayStartHour = current.meta.settings.dayStartHour ?? 4;
      setDueDailyNoteIds((prev) => prev.filter((id) => id !== noteId));
      const res = resetCompletedTasks(current.contents[noteId] ?? '');
      if (res.resetCount === 0) {
        showNotice('No completed tasks to reset');
        return;
      }
      commitState((prev) => ({
        ...prev,
        meta: {
          ...prev.meta,
          notes: prev.meta.notes.map((n) =>
            n.id === noteId
              ? {
                  ...n,
                  lastResetDate: getLocalDateKey(new Date(), dayStartHour),
                  updatedAt: Date.now(),
                }
              : n
          ),
        },
        contents: {
          ...prev.contents,
          [noteId]: res.markdown,
        },
      }));
      setExternalVersion((v) => v + 1);
      showNotice(`Reset ${res.resetCount} completed task${res.resetCount === 1 ? '' : 's'}`);
    },
    [commitState, showNotice]
  );

  const handleSendBookmarkToTask = useCallback(
    (link: BookmarkLink) => {
      if (!activeNote) return;
      commitState((prev) => {
        const current = prev.contents[activeNote.id] ?? '';
        const updated = appendBookmarkTaskToMarkdown(current, link.title, link.url);
        if (!updated) return prev;
        return {
          ...prev,
          meta: {
            ...prev.meta,
            notes: prev.meta.notes.map((n) =>
              n.id === activeNote.id ? { ...n, updatedAt: Date.now() } : n
            ),
          },
          contents: {
            ...prev.contents,
            [activeNote.id]: updated,
          },
        };
      });
      setExternalVersion((v) => v + 1);
      showNotice(`Added to "${activeNote.title}"`);
    },
    [activeNote, commitState, showNotice]
  );

  const handleRequestBookmarks = useCallback(async () => {
    const granted = await requestBookmarksPermission();
    if (granted) {
      await refreshBookmarks();
    } else {
      showNotice('Permission not granted');
    }
  }, [refreshBookmarks, showNotice]);

  const handleTogglePinPage = useCallback(
    (pageId: string) => {
      commitState((prev) => {
        const list = prev.meta.settings.pinnedPageIds ?? [];
        const isRemoving = list.includes(pageId);
        const next = isRemoving ? list.filter((id) => id !== pageId) : [...list, pageId];
        const nextGroups = isRemoving
          ? removePinFromAllGroups(prev.meta.settings.pinnedGroups ?? [], pageId)
          : prev.meta.settings.pinnedGroups ?? [];
        return {
          ...prev,
          meta: {
            ...prev.meta,
            settings: {
              ...prev.meta.settings,
              pinnedPageIds: next,
              pinnedGroups: nextGroups,
            },
          },
        };
      });
    },
    [commitState]
  );

  const handleRemapPinId = useCallback(
    (oldId: string, newId: string) => {
      commitState((prev) => {
        const pinned = prev.meta.settings.pinnedPageIds ?? [];
        const groups = prev.meta.settings.pinnedGroups ?? [];
        const hasInPinned = pinned.includes(oldId);
        const hasInGroups = groups.some((g) => g.itemIds.includes(oldId));
        if (!hasInPinned && !hasInGroups) return prev;

        const nextPinned = hasInPinned
          ? pinned.map((id) => (id === oldId ? newId : id))
          : pinned;
        const nextGroups = hasInGroups
          ? groups.map((g) =>
              g.itemIds.includes(oldId)
                ? { ...g, itemIds: g.itemIds.map((id) => (id === oldId ? newId : id)) }
                : g
            )
          : groups;

        return {
          ...prev,
          meta: {
            ...prev.meta,
            settings: {
              ...prev.meta.settings,
              pinnedPageIds: nextPinned,
              pinnedGroups: nextGroups,
            },
          },
        };
      });
    },
    [commitState]
  );

  const handleUpdatePinnedGroups = useCallback(
    (nextGroups: BookmarkGroup[]) => {
      commitState((prev) => ({
        ...prev,
        meta: {
          ...prev.meta,
          settings: { ...prev.meta.settings, pinnedGroups: nextGroups },
        },
      }));
    },
    [commitState]
  );

  const handleCopyActiveMarkdown = useCallback(async () => {
    if (!activeNote) return;
    try {
      await navigator.clipboard.writeText(activeContent);
      showNotice(`Copied "${activeNote.title}" as Markdown`);
    } catch {
      showNotice('Could not copy to clipboard');
    }
  }, [activeNote, activeContent, showNotice]);

  const handleExportActive = useCallback(() => {
    if (!activeNote) return;
    const slug = activeNote.title.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-') || 'sheet';
    downloadTextFile(`${slug}.md`, activeContent);
  }, [activeNote, activeContent]);

  const handleExportAll = useCallback(() => {
    if (!state) return;
    const bundle = serializeAllSheetsBundle(state.meta.notes, state.contents);
    downloadTextFile(`puncta-backup-${getLocalDateKey()}.md`, bundle);
    showNotice('Exported all sheets (.md)');
  }, [state, showNotice]);

  const handleImportMarkdown = useCallback(
    (imported: string): boolean => {
      const current = stateRef.current;
      if (!activeNote || !current) return false;
      const entries = parseAllSheetsBundle(imported);

      if (entries.length > 0) {
        const now = Date.now();
        const todayKey = getLocalDateKey();
        const nextNotes = [...current.meta.notes];
        const nextContents: Record<string, string> = { ...current.contents };
        const matchedExistingIds = new Set<string>();
        let firstImportedId: string | null = null;
        let createdIdx = 0;
        let importedCount = 0;
        let skippedCount = 0;
        const replacedTitles: string[] = [];

        for (const entry of entries) {
          const cleanTitle = entry.title.trim().slice(0, 24) || 'Untitled';
          const lowerTitle = cleanTitle.toLowerCase();
          const existingIdx = nextNotes.findIndex(
            (n) => !matchedExistingIds.has(n.id) && n.title.trim().toLowerCase() === lowerTitle
          );

          if (existingIdx !== -1) {
            const target = nextNotes[existingIdx];
            matchedExistingIds.add(target.id);
            if ((nextContents[target.id] ?? '').trim()) replacedTitles.push(target.title);
            nextNotes[existingIdx] = { ...target, updatedAt: now };
            nextContents[target.id] = entry.markdown;
            if (!firstImportedId) firstImportedId = target.id;
            importedCount += 1;
          } else if (nextNotes.length < MAX_NOTE_TABS) {
            const id = `note_${now.toString(36)}_${createdIdx}`;
            createdIdx += 1;
            nextNotes.push({
              id,
              title: cleanTitle,
              order: nextNotes.length,
              dailyReset: false,
              lastResetDate: todayKey,
              updatedAt: now,
            });
            nextContents[id] = entry.markdown;
            if (!firstImportedId) firstImportedId = id;
            importedCount += 1;
          } else {
            skippedCount += 1;
          }
        }

        if (
          replacedTitles.length > 0 &&
          !window.confirm(`Replace the current text in: ${replacedTitles.join(', ')}?`)
        ) {
          return false;
        }

        const orderedNotes = nextNotes.map((n, idx) => ({ ...n, order: idx }));
        commitState((prev) => ({
          ...prev,
          meta: {
            ...prev.meta,
            notes: orderedNotes,
          },
          contents: nextContents,
        }));
        if (firstImportedId) selectNote(firstImportedId);

        setExternalVersion((v) => v + 1);
        setSettingsOpen(false);
        showNotice(
          skippedCount > 0
            ? `Imported ${importedCount} sheet${importedCount === 1 ? '' : 's'} (limit ${MAX_NOTE_TABS})`
            : `Imported ${importedCount} sheet${importedCount === 1 ? '' : 's'}`
        );
        return true;
      }

      if (
        (current.contents[activeNote.id] ?? '').trim() &&
        !window.confirm(`Replace the current text in "${activeNote.title}"?`)
      ) {
        return false;
      }

      commitState((prev) => ({
        ...prev,
        meta: {
          ...prev.meta,
          notes: prev.meta.notes.map((n) =>
            n.id === activeNote.id ? { ...n, updatedAt: Date.now() } : n
          ),
        },
        contents: {
          ...prev.contents,
          [activeNote.id]: imported,
        },
      }));
      setExternalVersion((v) => v + 1);
      setSettingsOpen(false);
      showNotice(`Imported into "${activeNote.title}"`);
      return true;
    },
    [activeNote, commitState, selectNote, showNotice]
  );

  const handleExportFullBackupJson = useCallback(() => {
    if (!state) return;
    const json = serializeFullBackupJson(state);
    downloadTextFile(
      `puncta-backup-${getLocalDateKey()}.json`,
      json,
      'application/json;charset=utf-8'
    );
    showNotice('Exported full backup (.json)');
  }, [state, showNotice]);

  const handleImportFullBackupJson = useCallback(
    (rawJson: string): string | null => {
      const parsed = parseFullBackupJson(rawJson);
      if (!parsed) {
        const msg = 'Invalid backup file. Choose a valid Puncta .json backup.';
        showNotice(msg);
        return msg;
      }
      const current = stateRef.current;
      if (!current) return null;
      if (!window.confirm('Restore this backup? It replaces all current sheets and settings.')) {
        return null;
      }
      const restored = restoreBackup(current, parsed);
      commitState(() => restored);
      setExternalVersion((v) => v + 1);
      setSettingsOpen(false);
      showNotice(
        `Restored backup (${restored.meta.notes.length} sheet${restored.meta.notes.length === 1 ? '' : 's'})`
      );
      return null;
    },
    [commitState, showNotice]
  );

  const handleToggleLocalOnly = useCallback(
    (localOnly: boolean) => {
      commitState((prev) => ({
        ...prev,
        meta: {
          ...prev.meta,
          settings: { ...prev.meta.settings, localOnly, syncPending: false },
        },
      }));
      showNotice(localOnly ? 'Local-only storage enabled' : `${SYNC_NAME} enabled`);
    },
    [commitState, showNotice]
  );

  if (!state && loadFailed) {
    return (
      <main className="error-boundary-shell" role="alert">
        <div className="error-boundary-card">
          <h1>Couldn’t open your notes</h1>
          <p>{BROWSER_NAME} couldn’t read Puncta’s saved data. Puncta hasn’t changed anything. Try again, or restart {BROWSER_NAME}.</p>
          <button
            type="button"
            className="mac-btn mac-btn--primary"
            onClick={() => window.location.reload()}
          >
            Try again
          </button>
        </div>
      </main>
    );
  }

  if (!state) {
    return <div className="app-shell" />;
  }

  const { settings, notes } = state.meta;

  if (view === 'zen') {
    return (
      <div className="app-shell">
        <Suspense fallback={null}>
          <ZenOverlay
            scale={settings.zenScale}
            statsByDate={state.stats.byDate}
            anchorText={settings.zenAnchor}
            showQuoteFallback={settings.zenShowQuoteFallback}
            onChangeScale={(scale: StatsScale) =>
              commitState((prev) => ({
                ...prev,
                meta: {
                  ...prev.meta,
                  settings: { ...prev.meta.settings, zenScale: scale },
                },
              }))
            }
            onChangeAnchor={(zenAnchor) =>
              commitState((prev) => ({
                ...prev,
                meta: {
                  ...prev.meta,
                  settings: { ...prev.meta.settings, zenAnchor },
                },
              }))
            }
            onExit={() => setView(lastWorkspaceViewRef.current)}
          />
        </Suspense>
      </div>
    );
  }

  const isPomoRunning = pomo?.status === 'running';
  const pomoCountdown =
    isPomoRunning && pomo ? formatTimerMs(getEffectiveRemainingMs(pomo, pomoNowMs)) : null;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <nav className="view-switch" aria-label="Workspace view">
            <button
              type="button"
              className={`view-switch-btn view-switch-btn--zen${
                isPomoRunning ? ' is-pomo-running' : ''
              }`}
              onClick={() => {
                cancelViewHover();
                if (view === 'notes' || view === 'bookmarks') {
                  lastWorkspaceViewRef.current = view;
                }
                setView('zen');
              }}
              title={
                isPomoRunning && pomoCountdown
                  ? `Focus timer ${pomoCountdown} · Hide all (⌘.)`
                  : 'Hide all & view focus timer and completed dots (⌘.)'
              }
            >
              <span className="zen-dot-icon" aria-hidden="true" />
              {isPomoRunning && pomoCountdown ? (
                <span className="hide-stats-label">
                  <span className="hide-stats-timer">{pomoCountdown}</span>
                  <span className="hide-stats-sep" aria-hidden="true">
                    ·
                  </span>
                  <span>Hide all</span>
                </span>
              ) : (
                <span>Hide all</span>
              )}
            </button>
            <span className="view-switch-sep" aria-hidden="true" />
            <button
              type="button"
              aria-current={view === 'bookmarks' ? 'page' : undefined}
              className={`view-switch-btn${view === 'bookmarks' ? ' is-active' : ''}`}
              onClick={() => selectWorkspaceView('bookmarks')}
              onMouseEnter={() => {
                if (view !== 'bookmarks') scheduleViewHover('bookmarks');
              }}
              onMouseLeave={cancelViewHover}
            >
              Bookmarks
            </button>
            <button
              type="button"
              aria-current={view === 'notes' ? 'page' : undefined}
              className={`view-switch-btn${view === 'notes' ? ' is-active' : ''}`}
              onClick={() => selectWorkspaceView('notes')}
              onMouseEnter={() => {
                if (view !== 'notes') scheduleViewHover('notes');
              }}
              onMouseLeave={cancelViewHover}
            >
              Notes
            </button>
          </nav>

          {view === 'notes' && (
            <>
              <span className="topbar-divider" aria-hidden="true" />
              <NoteTabs
                notes={notes}
                activeNoteId={activeNote?.id ?? notes[0]?.id ?? ''}
                hoverSwitchEnabled={Boolean(settings.hoverSwitchTabs)}
                onSelect={handleSelectNote}
                onAdd={handleAddNote}
                onRename={handleRenameNote}
                onDelete={handleDeleteNote}
              />
            </>
          )}
        </div>
      </header>

      {saveFailed && (
        <aside className="sync-notice" role="alert">
          <p>
            {BROWSER_NAME} couldn’t save your latest changes. Keep this tab open, check free disk space and
            try again.
          </p>
          <div className="sync-notice-actions">
            <button
              type="button"
              className="mac-btn mac-btn--primary"
              onClick={() => void storageRef.current?.retryLocalSave()}
            >
              Try again
            </button>
          </div>
        </aside>
      )}

      {settings.syncPending && (
        <aside className="sync-notice" aria-label={SYNC_NAME}>
          <p>Your notes sync between your devices through your {SYNC_ACCOUNT}.</p>
          <div className="sync-notice-actions">
            <button type="button" className="mac-btn" onClick={() => handleToggleLocalOnly(true)}>
              Keep on this device
            </button>
            <button
              type="button"
              className="mac-btn mac-btn--primary"
              onClick={() => handleToggleLocalOnly(false)}
            >
              Got it
            </button>
          </div>
        </aside>
      )}

      {view === 'notes' && activeNote && (
        <main className="notes-stage" aria-label="Markdown notes">
          <h1 className="sr-only">Notes</h1>
          <div className="notes-sheet-bar" aria-label="Sheet actions">
            <button
              type="button"
              role="switch"
              aria-checked={activeNote.dailyReset}
              className={`daily-pill${activeNote.dailyReset ? ' is-on' : ''}`}
              onClick={() => handleToggleDailyReset(activeNote.id, !activeNote.dailyReset)}
              title="Automatically uncheck completed tasks on this sheet every morning"
            >
              <span className="daily-switch-track" aria-hidden="true">
                <span className="daily-switch-thumb" />
              </span>
              <span className="daily-pill-label">Daily</span>
            </button>

            {activeNote.dailyReset && activeCompletedCount > 0 && (
              <button
                type="button"
                className={`sheet-reset-now-btn${dueDailyNoteIds.includes(activeNote.id) ? ' is-due' : ''}`}
                onClick={() => handleManualResetChecks(activeNote.id)}
              >
                {dueDailyNoteIds.includes(activeNote.id) ? 'New day · Reset' : 'Reset now'}
              </button>
            )}

            {!activeNote.dailyReset && activeClearableCount > 0 && (
              <button
                type="button"
                className="sheet-reset-now-btn"
                onClick={() => handleClearCompleted(activeNote.id)}
                title="Remove finished tasks. Your dots stay"
              >
                Clear done ({activeClearableCount})
              </button>
            )}
          </div>
          <Suspense fallback={null}>
            <PunctaEditor
              key={activeNote.id}
              noteId={activeNote.id}
              markdown={activeContent}
              externalVersion={externalVersion}
              onChange={handleNoteChange}
              onTaskToggle={handleTaskToggle}
            />
          </Suspense>
        </main>
      )}

      {view === 'bookmarks' && (
        <BookmarksBoard
          hasPermission={bmPermission}
          quickSites={bmQuickSites}
          bookmarksBarId={bmQuickSitesParentId}
          otherBookmarksId={bmOtherBookmarksId}
          folders={bmFolders}
          pinnedPageIds={settings.pinnedPageIds ?? []}
          enablePinnedGroups={settings.enablePinnedGroups ?? true}
          pinnedGroupsStyle={settings.pinnedGroupsLayout ?? 'rail'}
          pinnedRailSide={settings.pinnedRailSide ?? 'left'}
          pinnedGroups={settings.pinnedGroups ?? []}
          hideQuickSitesSection={Boolean(settings.hideQuickSitesSection)}
          showBookmarkToTaskAction={Boolean(settings.showBookmarkToTaskAction)}
          onRequestPermission={handleRequestBookmarks}
          onRefresh={refreshBookmarks}
          onTogglePinPage={handleTogglePinPage}
          onRemapPinId={handleRemapPinId}
          onToggleEnablePinnedGroups={(enablePinnedGroups) =>
            commitState((prev) => ({
              ...prev,
              meta: {
                ...prev.meta,
                settings: { ...prev.meta.settings, enablePinnedGroups },
              },
            }))
          }
          onTogglePinnedRailSide={() =>
            commitState((prev) => ({
              ...prev,
              meta: {
                ...prev.meta,
                settings: {
                  ...prev.meta.settings,
                  pinnedRailSide: prev.meta.settings.pinnedRailSide === 'right' ? 'left' : 'right',
                },
              },
            }))
          }
          onUpdatePinnedGroups={handleUpdatePinnedGroups}
          onToggleHideSitesSection={() =>
            commitState((prev) => ({
              ...prev,
              meta: {
                ...prev.meta,
                settings: {
                  ...prev.meta.settings,
                  hideQuickSitesSection: !prev.meta.settings.hideQuickSitesSection,
                },
              },
            }))
          }
          onSendBookmarkToTask={handleSendBookmarkToTask}
          onNotify={showNotice}
          onBackToNotes={() => selectWorkspaceView('notes')}
        />
      )}

      <footer className="corner-footer">
        <button
          type="button"
          className="ghost-btn is-compact"
          onClick={() => setSearchOpen(true)}
          title="Quick search (⌘K)"
        >
          ⌘K
        </button>
        {view === 'notes' && (
          <button
            type="button"
            className="ghost-btn is-compact"
            onClick={handleExportActive}
            title="Export active sheet as .md"
            aria-label="Export active sheet as Markdown"
          >
            .md
          </button>
        )}
        <button
          type="button"
          className="ghost-btn is-compact"
          onClick={() => setSettingsOpen(true)}
          title="Settings & accent color"
          aria-label="Open settings"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.4" />
            <path
              d="M8 2.2v1.4M8 12.4v1.4M2.2 8h1.4M12.4 8h1.4M3.9 3.9l1 1M11.1 11.1l1 1M12.1 3.9l-1 1M4.9 11.1l-1 1"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </footer>

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen={settingsOpen}
            theme={settings.theme}
            canvasTone={settings.canvasTone ?? 'crisp'}
            fontSize={settings.fontSize ?? 'md'}
            accent={settings.accent}
            defaultView={settings.defaultView ?? 'notes'}
            dayStartHour={settings.dayStartHour ?? 4}
            hoverSwitchTabs={Boolean(settings.hoverSwitchTabs)}
            zenShowQuoteFallback={settings.zenShowQuoteFallback}
            showBookmarkToTaskAction={Boolean(settings.showBookmarkToTaskAction)}
            enablePinnedGroups={settings.enablePinnedGroups ?? true}
            pinnedGroupsStyle={settings.pinnedGroupsLayout ?? 'rail'}
            hasPinnedGroups={(settings.pinnedGroups?.length ?? 0) > 0}
            localOnly={Boolean(settings.localOnly)}
            activeNote={activeNote}
            allNotes={notes}
            allContents={state.contents}
            syncStatus={syncStatus}
            onClose={() => setSettingsOpen(false)}
            onChangeTheme={(theme: ThemeMode) =>
              commitState((prev) => ({
                ...prev,
                meta: { ...prev.meta, settings: { ...prev.meta.settings, theme } },
              }))
            }
            onChangeCanvasTone={(canvasTone: CanvasTone) =>
              commitState((prev) => ({
                ...prev,
                meta: { ...prev.meta, settings: { ...prev.meta.settings, canvasTone } },
              }))
            }
            onChangeFontSize={(fontSize: EditorFontSize) =>
              commitState((prev) => ({
                ...prev,
                meta: { ...prev.meta, settings: { ...prev.meta.settings, fontSize } },
              }))
            }
            onChangeAccent={(accent: AccentValue) =>
              commitState((prev) => ({
                ...prev,
                meta: { ...prev.meta, settings: { ...prev.meta.settings, accent } },
              }))
            }
            onChangeDefaultView={(defaultView: DefaultViewMode) =>
              commitState((prev) => ({
                ...prev,
                meta: { ...prev.meta, settings: { ...prev.meta.settings, defaultView } },
              }))
            }
            onChangeDayStartHour={(dayStartHour: DayStartHour) =>
              commitState((prev) => ({
                ...prev,
                meta: { ...prev.meta, settings: { ...prev.meta.settings, dayStartHour } },
              }))
            }
            onToggleHoverSwitchTabs={(hoverSwitchTabs) =>
              commitState((prev) => ({
                ...prev,
                meta: { ...prev.meta, settings: { ...prev.meta.settings, hoverSwitchTabs } },
              }))
            }
            onToggleQuoteFallback={(zenShowQuoteFallback) =>
              commitState((prev) => ({
                ...prev,
                meta: {
                  ...prev.meta,
                  settings: { ...prev.meta.settings, zenShowQuoteFallback },
                },
              }))
            }
            onToggleBookmarkToTask={(showBookmarkToTaskAction) =>
              commitState((prev) => ({
                ...prev,
                meta: {
                  ...prev.meta,
                  settings: { ...prev.meta.settings, showBookmarkToTaskAction },
                },
              }))
            }
            onTogglePinnedGroups={(enablePinnedGroups) =>
              commitState((prev) => ({
                ...prev,
                meta: {
                  ...prev.meta,
                  settings: { ...prev.meta.settings, enablePinnedGroups },
                },
              }))
            }
            onChangePinnedGroupsStyle={(pinnedGroupsLayout: PinnedGroupsStyle) =>
              commitState((prev) => ({
                ...prev,
                meta: {
                  ...prev.meta,
                  settings: { ...prev.meta.settings, pinnedGroupsLayout },
                },
              }))
            }
            onClearPinnedGroups={() => {
              handleUpdatePinnedGroups([]);
              showNotice('Groups cleared. Your links are still pinned');
            }}
            onToggleLocalOnly={handleToggleLocalOnly}
            onToggleDailyReset={handleToggleDailyReset}
            onManualResetChecks={handleManualResetChecks}
            onCopyActiveMarkdown={() => void handleCopyActiveMarkdown()}
            onExportActiveMarkdown={handleExportActive}
            onExportAllMarkdown={handleExportAll}
            onImportMarkdown={handleImportMarkdown}
            onExportFullBackup={handleExportFullBackupJson}
            onImportFullBackup={handleImportFullBackupJson}
            onNotify={showNotice}
          />
        </Suspense>
      )}

      {searchOpen && (
        <Suspense fallback={null}>
          <CommandSearch
            isOpen={searchOpen}
            notes={notes}
            contents={state.contents}
            quickSites={bmQuickSites}
            folders={bmFolders}
            onClose={() => setSearchOpen(false)}
            onSelectNote={handleSelectNote}
            onOpenBookmarks={() => selectWorkspaceView('bookmarks')}
            onOpenZen={() => setView('zen')}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        </Suspense>
      )}

      {notice && (
        <div className="toast" role="status" aria-live="polite">
          <span>{notice}</span>
        </div>
      )}
    </div>
  );
};
