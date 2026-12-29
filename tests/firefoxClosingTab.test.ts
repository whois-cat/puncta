import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HybridStorageManager } from '../src/storage/hybridStorage';
import type { PunctaState } from '../src/types';
import backgroundSource from '../public/background.js?raw';

const browser = vi.hoisted(() => ({ IS_FIREFOX: true, SYNC_NAME: 'Firefox Sync' }));
vi.mock('../src/utils/browser', () => browser);

type Store = Record<string, unknown>;

let saved: Store;
let closing: boolean;
let hidePage: () => void;
type Listener = (message: unknown, sender: object, sendResponse: () => void) => boolean;
let onMessage: Listener;
let onStorageChanged: (changes: Store, area: string) => Promise<void>;

/** Like Firefox: writes of a page that is going away never reach storage. */
const pageSet = vi.fn((items: Store) => {
  if (closing) return new Promise<void>(() => {});
  Object.assign(saved, structuredClone(items));
  return Promise.resolve();
});
const answered = vi.fn();
const sendMessage = vi.fn(async (message: unknown) => void onMessage(message, {}, answered));

function edit(state: PunctaState, text: string): PunctaState {
  const notes = state.meta.notes.map((n) => (n.id === 'today' ? { ...n, updatedAt: Date.now() } : n));
  return { ...state, meta: { ...state.meta, notes }, contents: { ...state.contents, today: text } };
}

const savedText = () => (saved.note_today_0 as { d: string }).d;

beforeEach(() => {
  vi.useFakeTimers();
  saved = {};
  closing = false;
  browser.IS_FIREFOX = true;
  vi.clearAllMocks();

  // The real background script, with its own storage access that outlives the page
  const event = { addListener: () => {} };
  const background = {
    alarms: { onAlarm: event },
    runtime: {
      onStartup: event,
      onMessage: { addListener: (l: Listener) => (onMessage = l) },
    },
    storage: { local: { set: async (items: Store) => void Object.assign(saved, items) } },
  };
  new Function('chrome', backgroundSource)(background);

  vi.stubGlobal('chrome', {
    runtime: { sendMessage },
    storage: {
      local: { get: async () => structuredClone(saved), set: pageSet, remove: async () => {} },
      sync: { get: async () => ({}), set: async () => {}, remove: async () => {} },
      onChanged: {
        addListener: (l: typeof onStorageChanged) => (onStorageChanged = l),
        removeListener: () => {},
      },
    },
  });
  vi.stubGlobal('window', {
    setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    clearTimeout: (id: number) => clearTimeout(id),
    addEventListener: (name: string, l: () => void) => {
      if (name === 'pagehide') hidePage = l;
    },
    removeEventListener: () => {},
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function openTab() {
  const manager = new HybridStorageManager();
  manager.subscribe();
  return { manager, state: await manager.load() };
}

describe('closing a tab right after typing in Firefox', () => {
  it('saves the last words through the background script', async () => {
    const { manager, state } = await openTab();
    manager.scheduleSave(edit(state, 'last words'));
    closing = true;
    hidePage();
    await vi.advanceTimersByTimeAsync(0);
    expect(savedText()).toBe('last words');
  });

  it('also when the ordinary save has started but not finished', async () => {
    const { manager, state } = await openTab();
    manager.scheduleSave(edit(state, 'last words'));
    closing = true;
    await vi.advanceTimersByTimeAsync(300);
    hidePage();
    await vi.advanceTimersByTimeAsync(0);
    expect(savedText()).toBe('last words');
  });

  it('sends nothing once everything is saved, so it cannot undo edits from another tab', async () => {
    const { manager, state } = await openTab();
    hidePage();
    manager.scheduleSave(edit(state, 'saved in time'));
    await vi.advanceTimersByTimeAsync(3000);
    hidePage();
    expect(savedText()).toBe('saved in time');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('sends nothing after saving an edit merged with one from another tab', async () => {
    const { manager, state } = await openTab();
    manager.scheduleSave(edit(state, 'typed here'));
    await vi.advanceTimersByTimeAsync(1);
    const meta = saved.meta_v1 as PunctaState['meta'];
    const [other] = meta.notes.filter((n) => n.id !== 'today');
    const newValue = {
      ...meta,
      updatedAt: Date.now(),
      writerId: 'another-tab',
      notes: meta.notes.map((n) =>
        n === other ? { ...n, title: 'Renamed there', titleUpdatedAt: Date.now() } : n
      ),
    };
    saved.meta_v1 = newValue;
    await onStorageChanged({ meta_v1: { newValue } }, 'local');
    await vi.advanceTimersByTimeAsync(3000);
    expect(savedText()).toBe('typed here');
    expect(JSON.stringify(saved.meta_v1)).toContain('Renamed there');
    hidePage();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('keeps words typed during a write, even if saved notes carry a later clock', async () => {
    await openTab().then(({ manager }) => manager.retryLocalSave());
    (saved.meta_v1 as PunctaState['meta']).updatedAt = Date.now() + 60_000;
    const { manager, state } = await openTab();
    let finishWrite = () => {};
    pageSet.mockImplementationOnce(() => new Promise<void>((resolve) => (finishWrite = resolve)));
    void manager.retryLocalSave();
    await vi.advanceTimersByTimeAsync(0);
    manager.scheduleSave(edit(state, 'typed meanwhile'));
    finishWrite();
    await vi.advanceTimersByTimeAsync(0);
    closing = true;
    hidePage();
    await vi.advanceTimersByTimeAsync(0);
    expect(savedText()).toBe('typed meanwhile');
  });

  it('keeps the background script awake until the write is done', async () => {
    await openTab();
    expect(onMessage({ type: 'puncta-save', items: {} }, {}, answered)).toBe(true);
    expect(answered).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).toHaveBeenCalledOnce();
    expect(onMessage({ type: 'something else' }, {}, answered)).toBe(false);
  });

  it('stays out of the way in Chrome', async () => {
    browser.IS_FIREFOX = false;
    const { manager, state } = await openTab();
    manager.scheduleSave(edit(state, 'chrome text'));
    hidePage();
    await vi.advanceTimersByTimeAsync(0);
    expect(savedText()).toBe('chrome text');
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
