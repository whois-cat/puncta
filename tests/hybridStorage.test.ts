import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HybridStorageManager,
  applyDailyResets,
  createDefaultState,
  mergeRemoteState,
  mergeStatesPerNote,
  recordDeletedNotes,
  restoreBackup,
} from '../src/storage/hybridStorage';
import { buildNoteChunkRecords } from '../src/storage/syncChunker';
import { recordTaskCompletionDelta } from '../src/storage/statsEngine';
import { getLocalDateKey } from '../src/utils/urlGuard';
import type { NoteMeta, PunctaState } from '../src/types';

type Store = Record<string, unknown>;
type Listener = (changes: Record<string, unknown>, area: string) => void;

let listeners: Listener[] = [];

function fakeArea(name: string) {
  let data: Store = {};
  const replace = (next: Store) => {
    const changes: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(data), ...Object.keys(next)])) {
      if (JSON.stringify(data[key]) !== JSON.stringify(next[key])) {
        changes[key] = { oldValue: data[key], newValue: next[key] };
      }
    }
    data = structuredClone(next);
    if (Object.keys(changes).length > 0) for (const listener of listeners) listener(changes, name);
  };
  return {
    replace,
    keys: () => Object.keys(data),
    note: (id: string) => (data[`note_${id}_0`] as { d: string } | undefined)?.d,
    meta: () => data.meta_v1 as PunctaState['meta'],
    get: vi.fn(async () => structuredClone(data)),
    set: vi.fn(async (items: Store) => replace({ ...data, ...items })),
    remove: vi.fn(async (keys: string | string[]) => {
      const next = { ...data };
      for (const key of [keys].flat()) delete next[key];
      replace(next);
    }),
  };
}

let local: ReturnType<typeof fakeArea>;
let sync: ReturnType<typeof fakeArea>;

const HOUR = 3_600_000;
const settle = () => vi.advanceTimersByTimeAsync(3000);

function userState(text: string, updatedAt: number): PunctaState {
  const state = createDefaultState();
  state.meta.updatedAt = updatedAt;
  state.meta.settingsUpdatedAt = updatedAt;
  state.meta.writerId = 'other-device';
  state.meta.settings.syncPending = false;
  for (const note of state.meta.notes) {
    note.updatedAt = updatedAt;
    state.contents[note.id] = `${text} ${note.id}`;
  }
  return state;
}

function flat(state: PunctaState): Store {
  const out: Store = { meta_v1: state.meta, stats_v1: state.stats };
  for (const note of state.meta.notes) {
    out[`note_${note.id}_0`] = {
      c: 1,
      i: 0,
      u: note.updatedAt,
      w: state.meta.writerId,
      d: state.contents[note.id],
    };
  }
  return out;
}

function edit(state: PunctaState, id: string, text: string): PunctaState {
  return {
    ...state,
    meta: {
      ...state.meta,
      notes: state.meta.notes.map((n) => (n.id === id ? { ...n, updatedAt: Date.now() } : n)),
    },
    contents: { ...state.contents, [id]: text },
  };
}

async function openTab() {
  const tab = { state: null as unknown as PunctaState, manager: null as unknown as HybridStorageManager };
  tab.manager = new HybridStorageManager({
    onRemoteUpdate: (state) => {
      tab.state = state;
    },
  });
  tab.manager.subscribe();
  tab.state = await tab.manager.load();
  return tab;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 24, 9));
  listeners = [];
  local = fakeArea('local');
  sync = fakeArea('sync');
  vi.stubGlobal('chrome', {
    storage: {
      local,
      sync,
      onChanged: { addListener: (l: Listener) => listeners.push(l), removeListener: () => {} },
    },
  });
  vi.stubGlobal('window', {
    setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    clearTimeout: (id: number) => clearTimeout(id),
    addEventListener: () => {},
    removeEventListener: () => {},
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('new device', () => {
  it('lets synced notes replace starter content when they arrive late', async () => {
    const tab = await openTab();
    expect(sync.keys()).toEqual([]);

    const remote = userState('real', Date.now() - 24 * HOUR);
    remote.meta.notes.push({ ...remote.meta.notes[0], id: 'custom', title: 'Custom', order: 4 });
    remote.contents.custom = 'real custom';
    sync.replace(flat(remote));
    await settle();
    expect(tab.state.contents.today).toBe('real today');

    tab.manager.scheduleSave(edit(tab.state, 'inbox', 'new thought'));
    await settle();
    expect(sync.note('today')).toBe('real today');
    expect(sync.note('custom')).toBe('real custom');
    expect(sync.note('inbox')).toBe('new thought');
  });

  it('keeps remote notes even if something was edited before they arrived', async () => {
    const tab = await openTab();
    tab.manager.scheduleSave({
      ...tab.state,
      meta: { ...tab.state.meta, settings: { ...tab.state.meta.settings, theme: 'dark' } },
    });
    const remote = userState('real', Date.now() - HOUR);
    remote.meta.notes.push({ ...remote.meta.notes[0], id: 'custom', title: 'Custom', order: 4 });
    remote.contents.custom = 'real custom';
    sync.replace(flat(remote));
    await settle();
    expect(tab.state.contents).toMatchObject({ today: 'real today', custom: 'real custom' });
    expect(tab.state.meta.settings.theme).toBe('dark');
    expect(sync.note('custom')).toBe('real custom');
  });
});

describe('first-run sync notice', () => {
  const answer = (state: PunctaState, localOnly: boolean): PunctaState => ({
    ...state,
    meta: { ...state.meta, settings: { ...state.meta.settings, localOnly, syncPending: false } },
  });

  it('sends nothing until the user answers, even after a reload', async () => {
    const tab = await openTab();
    expect(tab.state.meta.settings.syncPending).toBe(true);
    tab.manager.scheduleSave(edit(tab.state, 'today', 'private'));
    await settle();
    tab.manager.flushNow();
    const reopened = await openTab();
    await settle();
    expect(reopened.state.contents.today).toBe('private');
    expect(sync.set).not.toHaveBeenCalled();

    reopened.manager.scheduleSave(answer(reopened.state, false));
    await settle();
    expect(sync.note('today')).toBe('private');
  });

  it('never syncs after "Keep on this device"', async () => {
    const tab = await openTab();
    tab.manager.scheduleSave(answer(edit(tab.state, 'today', 'private'), true));
    await settle();
    await openTab();
    await settle();
    expect(sync.set).not.toHaveBeenCalled();
  });

  it('agreeing does not upload untouched starter content', async () => {
    const tab = await openTab();
    tab.manager.scheduleSave(answer(tab.state, false));
    await settle();
    expect(sync.set).not.toHaveBeenCalled();
  });

  it('does not ask when synced data already exists or when updating from 1.1.0', async () => {
    sync.replace(flat(userState('real', Date.now() - HOUR)));
    expect((await openTab()).state.meta.settings.syncPending).toBe(false);

    sync.replace({});
    const old = userState('old', Date.now() - HOUR);
    delete old.meta.settings.syncPending;
    local.replace(flat(old));
    expect((await openTab()).state.meta.settings.syncPending).toBe(false);
  });
});

describe('writing to Chrome Sync', () => {
  it('merges before writing when sync is switched back on', async () => {
    const mine = userState('old', Date.now() - 24 * HOUR);
    mine.meta.settings.localOnly = true;
    local.replace(flat(mine));
    const theirs = userState('old', Date.now() - 24 * HOUR);
    theirs.meta.updatedAt = Date.now() - HOUR;
    theirs.meta.notes[3].updatedAt = Date.now() - HOUR;
    theirs.contents.ideas = 'edited elsewhere';
    sync.replace(flat(theirs));

    const tab = await openTab();
    expect(tab.state.contents.ideas).toBe('old ideas');
    tab.manager.scheduleSave({
      ...tab.state,
      meta: { ...tab.state.meta, settings: { ...tab.state.meta.settings, localOnly: false } },
    });
    await settle();
    expect(sync.note('ideas')).toBe('edited elsewhere');
    expect(tab.state.contents.ideas).toBe('edited elsewhere');
    expect(tab.state.meta.settings.localOnly).toBe(false);
  });

  it('does not write when the current cloud state cannot be read', async () => {
    local.replace(flat(userState('mine', Date.now() - HOUR)));
    const tab = await openTab();
    await settle();
    sync.set.mockClear();
    sync.get.mockRejectedValue(new Error('unavailable'));
    tab.manager.scheduleSave(edit(tab.state, 'today', 'x'));
    await settle();
    expect(sync.set).not.toHaveBeenCalled();
    expect(local.note('today')).toBe('x');
  });

  it('keeps bookmark ids and Local-only mode on this device', async () => {
    const mine = userState('n', Date.now() - HOUR);
    mine.meta.settings.pinnedPageIds = ['57'];
    mine.meta.settings.pinnedUrls = { '57': 'https://private.example/' };
    mine.meta.settings.pinnedGroups = [{ id: 'g', name: 'Dev', itemIds: ['57'] }];
    local.replace(flat(mine));
    const tab = await openTab();
    await settle();
    expect(sync.meta().settings.pinnedPageIds).toEqual([]);
    expect(JSON.stringify(await sync.get())).not.toContain('private.example');

    const theirs = userState('n', Date.now() + 1000);
    theirs.meta.settings.pinnedPageIds = ['999'];
    theirs.meta.settings.theme = 'dark';
    sync.replace(flat(theirs));
    await settle();
    expect(tab.state.meta.settings.theme).toBe('dark');
    expect(tab.state.meta.settings.pinnedPageIds).toEqual(['57']);
    expect(tab.state.meta.settings.pinnedUrls).toEqual({ '57': 'https://private.example/' });
    expect(tab.state.meta.settings.pinnedGroups).toHaveLength(1);
  });

  it('settles down instead of echoing writes between tabs', async () => {
    local.replace(flat(userState('n', Date.now() - HOUR)));
    const tab = await openTab();
    await openTab();
    tab.manager.scheduleSave(edit(tab.state, 'today', 'x'));
    await settle();
    sync.set.mockClear();
    local.set.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sync.set).not.toHaveBeenCalled();
    expect(local.set).not.toHaveBeenCalled();
  });
});

describe('deletions', () => {
  it('removes a deleted sheet everywhere, but an edit made later wins', async () => {
    const base = userState('n', 1000);
    const remaining = base.meta.notes.filter((n) => n.id !== 'ideas');
    const deleted: PunctaState = {
      ...base,
      meta: { ...base.meta, notes: remaining, deletedNotes: recordDeletedNotes(base.meta, remaining, 2000) },
    };
    const ids = (state: PunctaState) => state.meta.notes.map((n: NoteMeta) => n.id);
    expect(ids(mergeStatesPerNote(base, deleted, false))).not.toContain('ideas');
    expect(ids(mergeStatesPerNote(deleted, base, false))).not.toContain('ideas');

    const editedLater = structuredClone(base);
    editedLater.meta.notes[3].updatedAt = 3000;
    expect(ids(mergeStatesPerNote(deleted, editedLater, false))).toContain('ideas');
  });

  it('cleans up the chunks of a deleted sheet', async () => {
    local.replace(flat(userState('n', Date.now() - HOUR)));
    const tab = await openTab();
    await settle();
    const notes = tab.state.meta.notes.filter((n) => n.id !== 'ideas');
    const contents = { ...tab.state.contents };
    delete contents.ideas;
    tab.manager.scheduleSave({
      ...tab.state,
      meta: { ...tab.state.meta, notes, deletedNotes: recordDeletedNotes(tab.state.meta, notes) },
      contents,
    });
    await settle();
    expect(local.keys()).not.toContain('note_ideas_0');
    expect(sync.keys()).not.toContain('note_ideas_0');
  });
});

describe('daily reset', () => {
  const yesterday = '2026-12-23';

  it('does not let a stale device overwrite newer edits, and still resets them', () => {
    const stale = userState('n', Date.now() - 48 * HOUR);
    stale.meta.notes[1].lastResetDate = yesterday;
    stale.contents.routine = '- [x] old';
    const newer = structuredClone(stale);
    newer.meta.notes[1].updatedAt = Date.now() - 12 * HOUR;
    newer.meta.updatedAt = Date.now() - 12 * HOUR;
    newer.contents.routine = '- [x] old\n- [x] added last night';

    const merged = mergeRemoteState(applyDailyResets(stale).state, newer, false);
    expect(merged.contents.routine).toBe('- [ ] old\n- [ ] added last night');
  });

  it('does not reset twice when another device is already on the next day', () => {
    const state = userState('n', 1);
    state.meta.notes[1].lastResetDate = '2026-12-25';
    expect(applyDailyResets(state, '2026-12-24').changedNoteIds).toEqual([]);
  });
});

describe('sync integrity regressions', () => {
  it('merges a sheet rename and a concurrent content edit without losing either title or text', () => {
    const base = userState('original text', 1000);
    const edited = structuredClone(base);
    edited.meta.notes[0].updatedAt = 3000;
    edited.contents.today = 'new important text';

    const renamed = structuredClone(base);
    renamed.meta.notes[0].title = 'Focus';
    renamed.meta.notes[0].titleUpdatedAt = 2000;

    // Even when content edit (3000) is later than rename (2000), rename is preserved
    const merged = mergeStatesPerNote(edited, renamed, false);
    expect(merged.meta.notes[0].title).toBe('Focus');
    expect(merged.contents.today).toBe('new important text');
  });

  it('does not wipe today Daily checkboxes on a second device whose titleUpdatedAt is from yesterday', () => {
    const todayKey = '2026-12-25';
    const yesterdayKey = '2026-12-24';

    // Device A reset today and checked tasks today
    const devA = userState('n', Date.now());
    devA.meta.notes[1].dailyReset = true;
    devA.meta.notes[1].lastResetDate = todayKey;
    devA.meta.notes[1].updatedAt = Date.now();
    devA.contents.routine = '- [x] done today';

    // Device B toggled Daily yesterday (has titleUpdatedAt from yesterday and yesterday lastResetDate)
    const devB = userState('n', Date.now() - 24 * HOUR);
    devB.meta.notes[1].dailyReset = true;
    devB.meta.notes[1].lastResetDate = yesterdayKey;
    devB.meta.notes[1].titleUpdatedAt = Date.now() - 24 * HOUR;
    devB.contents.routine = '- [x] old';

    const merged = mergeRemoteState(devB, devA, false);
    expect(merged.meta.notes[1].lastResetDate).toBe(todayKey);
    expect(merged.contents.routine).toBe('- [x] done today');
  });

  it('protects arriving chunks without blocking other healthy sheets', async () => {
    const now = Date.now();
    const localInit = userState('local v2', now - 2000);
    local.replace(flat(localInit));

    // Cloud has fresh incomplete "today" (meta at now - 500ms, chunks still at now - 10s),
    // while other sheets are older (now - 10s)
    const staleCloud = flat(userState('old v1', now - 10_000));
    const meta = structuredClone(staleCloud.meta_v1 as PunctaState['meta']);
    meta.updatedAt = now - 500;
    meta.notes[0].updatedAt = now - 500;
    staleCloud.meta_v1 = meta;
    sync.replace(staleCloud);

    const tab = await openTab();
    await settle();

    // Local "today" must NOT be overwritten by stale cloud text, AND cloud "today" chunk must stay protected
    expect(tab.state.contents.today).toBe('local v2 today');
    expect(sync.note('today')).toBe('old v1 today');
    // Meanwhile healthy sheet "ideas" WAS synced immediately without being blocked by "today"
    expect(sync.note('ideas')).toBe('local v2 ideas');
  });

  it('protects a single arriving sheet even when zero cloud sheets are complete', async () => {
    const now = Date.now();
    const singleLocal = userState('local', now - 5000);
    singleLocal.meta.notes = [singleLocal.meta.notes[0]];
    singleLocal.contents = { today: 'local old text' };
    local.replace(flat(singleLocal));

    // Single sheet in cloud whose meta_v1 arrived freshly (now - 500ms) before its new chunks
    const singleCloud = flat(singleLocal);
    const meta = structuredClone(singleCloud.meta_v1 as PunctaState['meta']);
    meta.updatedAt = now - 500;
    meta.notes[0].updatedAt = now - 500;
    singleCloud.meta_v1 = meta;
    sync.replace(singleCloud);

    const tab = await openTab();
    await settle();

    // Changing theme must NOT overwrite cloud's arriving "today" chunk or downgrade its meta updatedAt
    tab.manager.scheduleSave({
      ...tab.state,
      meta: { ...tab.state.meta, settings: { ...tab.state.meta.settings, theme: 'dark' } },
    });
    await settle();
    expect(sync.meta().settings.theme).toBe('dark');
    expect(sync.meta().notes[0].updatedAt).toBe(now - 500);
  });

  it('aborts an in-flight sync write if Local-only is toggled while reading cloud', async () => {
    local.replace(flat(userState('mine', Date.now() - HOUR)));
    const tab = await openTab();
    await settle();
    sync.set.mockClear();

    let releaseGet!: (val: Record<string, unknown>) => void;
    sync.get.mockImplementationOnce(
      () => new Promise<Record<string, unknown>>((resolve) => { releaseGet = resolve; })
    );

    tab.manager.scheduleSave(edit(tab.state, 'today', 'edited'));
    await vi.advanceTimersByTimeAsync(1500);
    // Toggle Local-only while sync.get is still pending
    tab.manager.scheduleSave({
      ...tab.state,
      meta: { ...tab.state.meta, settings: { ...tab.state.meta.settings, localOnly: true } },
    });
    releaseGet(flat(userState('mine', Date.now() - HOUR)));
    await settle();

    expect(sync.set).not.toHaveBeenCalled();
  });

  it('does not delete existing cloud chunks when sync.set and its null-shrink retry both fail', async () => {
    const ts = Date.now() - HOUR;
    const initial = userState('short', ts);
    initial.contents.today = 'A'.repeat(12_000);
    const seeded: Store = {
      ...flat(initial),
      ...buildNoteChunkRecords('today', initial.contents.today, ts, 'other-device'),
    };
    local.replace(seeded);
    sync.replace(seeded);
    const tab = await openTab();
    await settle();

    sync.remove.mockClear();
    sync.set.mockRejectedValue(new Error('QUOTA_BYTES quota exceeded'));
    tab.manager.scheduleSave(edit(tab.state, 'today', 'short'));
    await settle();

    expect(sync.remove).not.toHaveBeenCalled();
    expect(sync.keys()).toContain('note_today_1');
  });

  it('retries byte-quota error once atomically with null stale keys and cleans up after success', async () => {
    const ts = Date.now() - HOUR;
    const initial = userState('short', ts);
    initial.contents.today = 'A'.repeat(12_000);
    const seeded: Store = {
      ...flat(initial),
      ...buildNoteChunkRecords('today', initial.contents.today, ts, 'other-device'),
    };
    local.replace(seeded);
    sync.replace(seeded);
    const tab = await openTab();
    await settle();

    sync.set.mockClear();
    sync.remove.mockClear();
    sync.set.mockRejectedValueOnce(new Error('QUOTA_BYTES quota exceeded'));

    tab.manager.scheduleSave(edit(tab.state, 'today', 'shorter'));
    await settle();

    expect(sync.set).toHaveBeenCalledTimes(2);
    const retryArg = sync.set.mock.calls[1][0] as Record<string, unknown>;
    expect(retryArg.note_today_1).toBeNull();
    expect(sync.remove).toHaveBeenCalledWith(expect.arrayContaining(['note_today_1']));
    expect(sync.keys()).not.toContain('note_today_1');
  });

  describe('cloud notes that are still arriving', () => {
    const withDarkTheme = (state: PunctaState): PunctaState => ({
      ...state,
      meta: {
        ...state.meta,
        settings: { ...state.meta.settings, theme: 'dark', syncPending: false },
      },
    });

    it.each([0, 1])(
      'a new device never replaces them with starter or empty text (%i sheets complete)',
      async (completeCount) => {
        const real = userState('real', Date.now() - 5 * HOUR);
        const cloud = flat(real);
        const missing = real.meta.notes.slice(completeCount).map((n) => n.id);
        const partial = { ...cloud };
        for (const id of missing) delete partial[`note_${id}_0`];
        sync.replace(partial);

        let tab = await openTab();
        for (let i = 0; i < 3; i += 1) {
          tab.manager.scheduleSave(withDarkTheme(tab.state));
          await vi.advanceTimersByTimeAsync(HOUR);
          tab = await openTab();
        }

        for (const id of missing) {
          expect(sync.note(id)).toBeUndefined();
          expect(sync.meta().notes.find((n) => n.id === id)?.updatedAt).toBe(
            real.meta.notes[0].updatedAt
          );
        }

        sync.replace({ ...(await sync.get()), ...Object.fromEntries(
          missing.map((id) => [`note_${id}_0`, cloud[`note_${id}_0`]])
        ) });
        await settle();
        const reopened = await openTab();
        for (const note of real.meta.notes) {
          expect(reopened.state.contents[note.id]).toBe(`real ${note.id}`);
        }
      }
    );

    it('an older local copy never replaces a newer revision, however long it takes to arrive', async () => {
      const base = userState('old', Date.now() - 10 * HOUR);
      local.replace(flat(base));
      sync.replace(flat(base));
      const editedAt = Date.now() - 2 * HOUR;
      const meta = structuredClone(base.meta);
      meta.updatedAt = editedAt;
      meta.notes[0].updatedAt = editedAt;
      sync.replace({ ...(await sync.get()), meta_v1: meta });

      for (let i = 0; i < 3; i += 1) {
        const tab = await openTab();
        tab.manager.scheduleSave(edit(tab.state, 'ideas', `edit ${i}`));
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(sync.note('ideas')).toBe(`edit ${i}`);
        expect(sync.meta().notes.find((n) => n.id === 'today')?.updatedAt).toBe(editedAt);
      }

      sync.replace({
        ...(await sync.get()),
        note_today_0: { c: 1, i: 0, u: editedAt, w: 'x', d: 'arrived at last' },
      });
      await settle();
      expect((await openTab()).state.contents.today).toBe('arrived at last');
    });

    it('a device holding the same revision repairs a broken note after a minute, across tabs', async () => {
      const mine = userState('mine', Date.now() - 10 * HOUR);
      local.replace(flat(mine));
      const broken = flat(mine);
      delete broken.note_today_0;
      sync.replace(broken);

      await openTab();
      await settle();
      expect(sync.note('today')).toBeUndefined();
      await vi.advanceTimersByTimeAsync(65_000);
      await openTab();
      await settle();
      expect(sync.note('today')).toBe('mine today');
    });
  });

  it('turning Daily on elsewhere does not clear tasks checked here the same day', () => {
    const base = userState('n', Date.now() - 48 * HOUR);
    base.meta.notes[0].dailyReset = false;
    base.meta.notes[0].lastResetDate = '2026-12-20';

    const enabled = structuredClone(base);
    enabled.meta.notes[0].dailyReset = true;
    enabled.meta.notes[0].lastResetDate = '2026-12-24';
    enabled.meta.notes[0].titleUpdatedAt = Date.now() - HOUR;

    const checked = structuredClone(base);
    checked.meta.notes[0].updatedAt = Date.now() - 2 * HOUR;
    checked.contents.today = '- [x] done today';

    for (const merged of [
      mergeRemoteState(enabled, checked, false),
      mergeRemoteState(checked, enabled, false),
    ]) {
      expect(merged.meta.notes[0].dailyReset).toBe(true);
      expect(merged.meta.notes[0].lastResetDate).toBe('2026-12-24');
      expect(merged.contents.today).toBe('- [x] done today');
    }
  });
});

describe('storage failures', () => {
  it('opens the notes and reports the problem when they cannot be written', async () => {
    const mine = userState('mine', Date.now() - 48 * HOUR);
    mine.meta.notes[0].dailyReset = true;
    mine.meta.notes[0].lastResetDate = '2026-12-01';
    mine.meta.settings.localOnly = true;
    local.replace(flat(mine));
    local.set.mockRejectedValue(new Error('disk full'));

    const failures: boolean[] = [];
    const manager = new HybridStorageManager({ onLocalSaveFailed: (f) => failures.push(f) });
    manager.subscribe();
    const state = await manager.load();
    expect(state.contents.ideas).toBe('mine ideas');
    expect(failures.at(-1)).toBe(true);

    manager.scheduleSave(edit(state, 'ideas', 'typed while the disk was full'));
    await settle();
    expect(failures.at(-1)).toBe(true);

    local.set.mockImplementation(async (items: Store) =>
      local.replace({ ...(await local.get()), ...items })
    );
    await manager.retryLocalSave();
    expect(failures.at(-1)).toBe(false);
    expect(local.note('ideas')).toBe('typed while the disk was full');
  });

  it('reports a failed save on tab close', async () => {
    local.replace(flat(userState('mine', Date.now() - HOUR)));
    const failures: boolean[] = [];
    const manager = new HybridStorageManager({ onLocalSaveFailed: (f) => failures.push(f) });
    const state = await manager.load();
    local.set.mockRejectedValue(new Error('disk full'));
    manager.scheduleSave(edit(state, 'ideas', 'last words'));
    manager.flushNow();
    await settle();
    expect(failures.at(-1)).toBe(true);
  });
});

describe('restoring a backup', () => {
  it('keeps its sheet names and Daily switches over newer ones in the cloud', () => {
    const backup = userState('backup', Date.now() - 48 * HOUR);
    backup.meta.notes[0].title = 'Old name';

    const cloud = userState('cloud', Date.now() - HOUR);
    cloud.meta.notes[0].title = 'Renamed later';
    cloud.meta.notes[0].dailyReset = true;
    cloud.meta.notes[0].titleUpdatedAt = Date.now() - HOUR;
    cloud.meta.settings.localOnly = true;

    cloud.meta.settings.pinnedPageIds = ['57'];
    const restored = restoreBackup(cloud, backup);
    expect(restored.meta.settings.pinnedPageIds).toEqual(['57']);
    expect(restored.meta.settings.localOnly).toBe(true);
    const note = mergeRemoteState(restored, cloud, false).meta.notes[0];
    expect(note.title).toBe('Old name');
    expect(note.dailyReset).toBe(false);
  });
});

describe('writers that have not seen each other yet', () => {
  /** A separate copy of the module, so every tab or device signs with its own writer id. */
  async function openWriter(area = local) {
    vi.resetModules();
    const module = await import('../src/storage/hybridStorage');
    const own = listeners;
    listeners = [];
    vi.stubGlobal('chrome', { storage: { local: area, sync, onChanged: {
      addListener: (l: Listener) => own.push(l), removeListener: () => {},
    } } });
    const writer = { state: null as unknown as PunctaState, manager: null as unknown as HybridStorageManager };
    writer.manager = new module.HybridStorageManager({
      onRemoteUpdate: (state) => { writer.state = state; },
    });
    writer.manager.subscribe();
    listeners = own;
    writer.state = await writer.manager.load();
    return writer;
  }

  it('two tabs closed right after editing different sheets keep both edits', async () => {
    const mine = userState('mine', Date.now() - HOUR);
    mine.meta.settings.localOnly = true;
    local.replace(flat(mine));
    const first = await openWriter();
    const second = await openWriter();
    listeners = [];

    first.manager.scheduleSave(edit(first.state, 'today', 'first tab'));
    second.manager.scheduleSave(edit(second.state, 'inbox', 'second tab'));
    first.manager.flushNow();
    second.manager.flushNow();
    await settle();

    const { state } = await openWriter();
    expect(state.contents.today).toBe('first tab');
    expect(state.contents.inbox).toBe('second tab');
  });

  it('keeps the longer text when the other tab still remembers a shorter one', async () => {
    const mine = userState('mine', Date.now() - HOUR);
    mine.meta.settings.localOnly = true;
    local.replace(flat(mine));
    const first = await openWriter();
    const second = await openWriter();
    listeners = [];

    const long = 'long '.repeat(3000);
    first.manager.scheduleSave(edit(first.state, 'today', long));
    second.manager.scheduleSave(edit(second.state, 'inbox', 'second tab'));
    await settle();
    expect((await openWriter()).state.contents.today).toBe(long);
  });

  it('two devices writing from the same cloud snapshot keep both edits for a new device', async () => {
    const base = userState('old', Date.now() - HOUR);
    const areaA = fakeArea('a');
    const areaB = fakeArea('b');
    for (const area of [areaA, areaB, sync]) area.replace(flat(base));
    const a = await openWriter(areaA);
    const b = await openWriter(areaB);
    listeners = [];

    const snapshot = await sync.get();
    sync.get.mockResolvedValueOnce(structuredClone(snapshot));
    sync.get.mockResolvedValueOnce(structuredClone(snapshot));
    a.manager.scheduleSave(edit(a.state, 'today', 'from A'));
    b.manager.scheduleSave(edit(b.state, 'inbox', 'from B'));
    await settle();

    const fresh = await openWriter(fakeArea('c'));
    expect(fresh.state.contents.today).toBe('from A');
    expect(fresh.state.contents.inbox).toBe('from B');
  });

  it('does not clear tasks checked today when the metadata was written by a device behind', async () => {
    const cloud = userState('n', Date.now() - 48 * HOUR);
    cloud.meta.notes[0].dailyReset = true;
    cloud.meta.notes[0].lastResetDate = '2026-12-23';
    sync.replace({
      ...flat(cloud),
      note_today_0: { c: 1, i: 0, u: Date.now() - HOUR, w: 'x', d: '- [x] done today' },
    });
    expect((await openTab()).state.contents.today).toBe('- [x] done today');
  });

  it('puts back a sheet that another device wrote over in the cloud list, and then stays quiet', async () => {
    const base = userState('n', Date.now() - HOUR);
    local.replace(flat(base));
    sync.replace(flat(base));
    const tab = await openTab();
    await settle();

    const added: NoteMeta = { ...base.meta.notes[0], id: 'extra', title: 'Extra', updatedAt: Date.now() };
    tab.manager.scheduleSave({
      ...tab.state,
      meta: { ...tab.state.meta, notes: [...tab.state.meta.notes, added] },
      contents: { ...tab.state.contents, extra: 'new sheet' },
    });
    await settle();
    expect(sync.meta().notes.map((n) => n.id)).toContain('extra');

    sync.replace({ ...(await sync.get()), meta_v1: { ...base.meta, updatedAt: Date.now() } });
    await settle();
    expect(sync.meta().notes.map((n) => n.id)).toContain('extra');

    sync.set.mockClear();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(sync.set).not.toHaveBeenCalled();
  });

  it('a task checked on one device and unchecked on another leaves no dot after reopening', async () => {
    const day = getLocalDateKey();
    const cloud = userState('n', Date.now() - HOUR);
    cloud.stats = recordTaskCompletionDelta(cloud.stats, 1, 'dev-a');
    local.replace(flat(cloud));
    sync.replace(flat(cloud));
    const tab = await openTab();
    expect(tab.state.stats.byDate[day]).toBe(1);

    tab.manager.scheduleSave({
      ...tab.state,
      stats: recordTaskCompletionDelta(tab.state.stats, -1, 'dev-b'),
    });
    await settle();
    expect((await openTab()).state.stats.byDate[day] ?? 0).toBe(0);

    local = fakeArea('local');
    (chrome.storage as unknown as { local: unknown }).local = local;
    expect((await openTab()).state.stats.byDate[day] ?? 0).toBe(0);
  });

  it.each([
    ['repairs a sheet broken by a late older write', false, 'new text'],
    ['leaves the cloud alone in Local-only mode', true, 'old text'],
  ])('an open tab %s', async (_name, localOnly, expected) => {
    const mine = userState('n', Date.now() - HOUR);
    const older = edit(mine, 'today', 'old text');
    older.meta.notes[0].updatedAt = Date.now() - 2 * HOUR;
    const newer = edit(mine, 'today', 'new text');
    local.replace(flat(newer));
    sync.replace(flat(newer));
    const tab = await openTab();

    const late = flat(older).note_today_0 as Record<string, unknown>;
    sync.replace({ ...(await sync.get()), note_today_0: { ...late, w: 'other-device' } });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sync.note('today')).toBe('old text');
    if (localOnly) {
      const { state } = tab;
      const settings = { ...state.meta.settings, localOnly: true };
      tab.manager.scheduleSave({ ...state, meta: { ...state.meta, settings } });
    }
    await vi.advanceTimersByTimeAsync(40_000);
    expect(sync.note('today')).toBe(expected);

    sync.set.mockClear();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(sync.set).not.toHaveBeenCalled();
  });

  it('puts back a finished task that another device wrote over in the cloud', async () => {
    const day = getLocalDateKey();
    const base = userState('n', Date.now() - HOUR);
    local.replace(flat(base));
    sync.replace(flat(base));
    const tab = await openTab();
    tab.manager.scheduleSave({
      ...tab.state,
      stats: recordTaskCompletionDelta(tab.state.stats, 1, 'dev-a'),
    });
    await settle();

    const theirs = recordTaskCompletionDelta(base.stats, 1, 'dev-b');
    sync.replace({ ...(await sync.get()), stats_v1: theirs });
    await settle();
    const cloud = (await sync.get()).stats_v1 as PunctaState['stats'];
    expect(cloud.byDate[day]).toBe(2);

    sync.set.mockClear();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(sync.set).not.toHaveBeenCalled();
  });

  it('years of stats from many devices never stop notes from syncing, nor cause extra writes', async () => {
    const mine = userState('mine', Date.now() - HOUR);
    const day = (n: number) => getLocalDateKey(new Date(2026, 11, 24 - n));
    const days = (n: number, count: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [day(i), count]));
    mine.stats.byDate = days(400, 144);
    mine.stats.byDevice = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [
        `dev_mjk3l2ab_x8d9f${i}`,
        { updatedAt: 1000, byDate: days(30, 12) },
      ])
    );
    local.replace(flat(mine));
    const tab = await openTab();
    tab.manager.scheduleSave(edit(tab.state, 'today', 'still syncing'));
    await settle();
    expect(sync.note('today')).toBe('still syncing');

    sync.set.mockClear();
    const reopened = await openTab();
    await settle();
    expect(sync.set).not.toHaveBeenCalled();
    expect(reopened.state.stats.byDate).toEqual(mine.stats.byDate);
  });

  it('does not retry a failed write once Local-only is on', async () => {
    const mine = userState('mine', Date.now() - HOUR);
    const seeded: Store = {
      ...flat(mine),
      ...buildNoteChunkRecords('today', 'A'.repeat(12_000), mine.meta.updatedAt, 'other-device'),
    };
    local.replace(seeded);
    sync.replace(seeded);
    const tab = await openTab();
    await settle();

    sync.set.mockClear();
    sync.remove.mockClear();
    let fail!: (err: Error) => void;
    sync.set.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    tab.manager.scheduleSave(edit(tab.state, 'today', 'short'));
    await vi.advanceTimersByTimeAsync(1600);
    tab.manager.scheduleSave({
      ...tab.state,
      meta: { ...tab.state.meta, settings: { ...tab.state.meta.settings, localOnly: true } },
    });
    fail(new Error('Resource::kQuotaBytes quota exceeded'));
    await settle();
    expect(sync.set).toHaveBeenCalledTimes(1);
    expect(sync.remove).not.toHaveBeenCalled();
  });
});
