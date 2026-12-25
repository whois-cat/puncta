import { describe, expect, it } from 'vitest';
import {
  SYNC_ITEM_MAX_BYTES,
  buildNoteChunkRecords,
  estimateItemBytes,
  findStaleChunkKeys,
  reassembleNoteFromStorage,
  splitStringByUtf8Bytes,
} from '../src/storage/syncChunker';
import {
  createDefaultState,
  mergeStatesPerNote,
  parseFullBackupJson,
  serializeFullBackupJson,
} from '../src/storage/hybridStorage';
import { markdownToTiptap, tiptapToMarkdown } from '../src/storage/markdownCodec';

describe('syncChunker', () => {
  it('splits multi-byte Cyrillic and emoji strings without breaking surrogate pairs', () => {
    const sample = 'Заметка с эмодзи 🟡✨ и "кавычками"\n'.repeat(400);
    const chunks = splitStringByUtf8Bytes(sample, 1200);
    expect(chunks.length).toBeGreaterThan(2);

    // Every chunk must be valid UTF-16 (no lone surrogates) and rejoin identically
    const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    for (const chunk of chunks) {
      expect(loneSurrogate.test(chunk)).toBe(false);
    }
    expect(chunks.join('')).toBe(sample);
  });

  it('keeps every serialized chunk strictly below Chrome 8,192 byte per-item limit', () => {
    const bigRussianNote = 'Привет мир! "Цитата"\n- [ ] Задача по AWS и английскому 🟡\n'.repeat(300);
    const records = buildNoteChunkRecords('today', bigRussianNote, 1700000000000, 'writer-1');
    const keys = Object.keys(records);
    expect(keys.length).toBeGreaterThan(1);

    for (const [k, v] of Object.entries(records)) {
      expect(estimateItemBytes(k, v)).toBeLessThan(SYNC_ITEM_MAX_BYTES);
    }

    const reassembled = reassembleNoteFromStorage('today', records);
    expect(reassembled).not.toBeNull();
    expect(reassembled?.content).toBe(bigRussianNote);
    expect(reassembled?.updatedAt).toBe(1700000000000);
  });

  it('identifies stale tail chunk keys when a note shrinks', () => {
    const existing = ['meta_v1', 'note_today_0', 'note_today_1', 'note_today_2', 'note_ideas_0'];
    const stale = findStaleChunkKeys('today', existing, 1);
    expect(stale).toEqual(['note_today_1', 'note_today_2']);
  });

  it('accounts for 6-byte JSON \\u00XX escaping for ASCII control chars < 0x20', () => {
    // 1,600 NUL / control chars expand to 9,600 bytes in JSON.stringify (> 8,192 sync item limit)
    const controlHeavy = '\u0000\u0007\u001b\u001f'.repeat(400);
    const records = buildNoteChunkRecords('ctrl', controlHeavy, 1700000000000, 'writer-1');
    const keys = Object.keys(records);
    expect(keys.length).toBeGreaterThan(1);

    for (const [k, v] of Object.entries(records)) {
      expect(estimateItemBytes(k, v)).toBeLessThan(SYNC_ITEM_MAX_BYTES);
    }

    const reassembled = reassembleNoteFromStorage('ctrl', records);
    expect(reassembled?.content).toBe(controlHeavy);
  });

  it('rejects mixed chunks from two different revisions or writers', () => {
    const storage = {
      note_today_0: { c: 2, i: 0, u: 1000, w: 'dev-a', d: 'OLD1 ' },
      note_today_1: { c: 2, i: 1, u: 2000, w: 'dev-b', d: 'new2' },
    };
    expect(reassembleNoteFromStorage('today', storage)).toBeNull();
  });
});

describe('hybridStorage backup & overflow merge', () => {
  it('starter notes survive the editor without changes in meaning', () => {
    const { meta, contents } = createDefaultState();
    expect(meta.notes.map((n) => n.id)).toEqual(Object.keys(contents));
    for (const md of Object.values(contents)) {
      const parsed = markdownToTiptap(md);
      expect(markdownToTiptap(tiptapToMarkdown(parsed))).toEqual(parsed);
    }
  });

  it('round-trips full JSON backup and rejects malformed or prototype-polluting payloads', () => {
    const original = createDefaultState();
    original.meta.settings.localOnly = true;
    original.meta.settings.accent = '#4E8A67';
    original.stats.byDate['2026-12-21'] = 7;

    const json = serializeFullBackupJson(original);
    const restored = parseFullBackupJson(json);
    expect(restored).not.toBeNull();
    expect(restored?.meta.settings.localOnly).toBe(true);
    expect(restored?.meta.settings.accent).toBe('#4E8A67');
    expect(restored?.contents).toEqual(original.contents);
    expect(restored?.stats.byDate['2026-12-21']).toBe(7);

    // Rejects invalid JSON, wrong format, and __proto__ keys in contents or stats
    expect(parseFullBackupJson('{not valid json')).toBeNull();
    expect(parseFullBackupJson(JSON.stringify({ format: 'other', version: 1 }))).toBeNull();

    const protoContents = JSON.stringify({
      format: 'puncta-backup',
      version: 1,
      meta: original.meta,
      contents: JSON.parse('{"__proto__": "evil", "today": "ok"}'),
      stats: original.stats,
    });
    expect(parseFullBackupJson(protoContents)).toBeNull();

    const protoStats = JSON.stringify({
      format: 'puncta-backup',
      version: 1,
      meta: original.meta,
      contents: original.contents,
      stats: {
        version: 1,
        byDate: JSON.parse('{"__proto__": 9, "2026-12-21": 2}'),
        updatedAt: 100,
        writerId: 'w',
      },
    });
    expect(parseFullBackupJson(protoStats)).toBeNull();
  });

  it('prevents newer remote sync meta.updatedAt from wiping local overflowed notes', () => {
    const local = createDefaultState();
    const sync = createDefaultState();

    // Baseline all notes at t=50
    for (const n of local.meta.notes) n.updatedAt = 50;
    for (const n of sync.meta.notes) n.updatedAt = 50;

    // Local device edited "today" heavily at t=100 (causing sync overflow) and added a local-only note
    local.meta.updatedAt = 100;
    local.meta.notes[0].updatedAt = 100;
    local.contents.today = '# Big local note that overflowed 100 KB';
    local.meta.notes.push({
      id: 'local_extra',
      title: 'Overflow Sheet',
      order: 4,
      dailyReset: false,
      lastResetDate: '2026-12-22',
      updatedAt: 100,
    });
    local.contents.local_extra = '# Must not be wiped';

    // Remote device edited "ideas" at t=200 while having stale "today" at t=50
    sync.meta.updatedAt = 200;
    sync.meta.notes[0].updatedAt = 50;
    sync.contents.today = '# Stale remote today';
    const syncIdeas = sync.meta.notes.find((n) => n.id === 'ideas')!;
    syncIdeas.updatedAt = 200;
    sync.contents.ideas = '# Updated remote ideas';

    const merged = mergeStatesPerNote(local, sync, true);
    expect(merged.contents.today).toBe('# Big local note that overflowed 100 KB');
    expect(merged.contents.local_extra).toBe('# Must not be wiped');
    expect(merged.contents.ideas).toBe('# Updated remote ideas');
  });

  it('keeps every sheet, bounds title/zenAnchor lengths, and strips invalid stats dates in parseFullBackupJson', () => {
    const base = createDefaultState();
    const tenNotes = Array.from({ length: 10 }, (_, idx) => ({
      id: `note_${idx}`,
      title: `Sheet ${idx} ${'X'.repeat(120)}`,
      order: idx,
      dailyReset: false,
      lastResetDate: '2026-12-21',
      updatedAt: 1000 + idx,
    }));
    const contents: Record<string, string> = {};
    for (const n of tenNotes) contents[n.id] = `# ${n.id}`;

    const raw = JSON.stringify({
      format: 'puncta-backup',
      version: 1,
      meta: {
        ...base.meta,
        notes: tenNotes,
        settings: {
          ...base.meta.settings,
          zenAnchor: 'A'.repeat(400),
        },
      },
      contents,
      stats: {
        version: 1,
        byDate: {
          '2026-12-21': 5,
          '2026-02-31': 9,
          '2099-01-01': 3,
        },
        updatedAt: 2000,
        writerId: 'w1',
      },
    });

    const restored = parseFullBackupJson(raw);
    expect(restored).not.toBeNull();
    // More sheets than tabs can exist after merging devices, so a restore must keep them all
    expect(restored!.meta.notes).toHaveLength(10);
    expect(restored!.meta.notes[0].title.length).toBe(80);
    expect(restored!.meta.settings.zenAnchor.length).toBe(240);
    expect(restored!.stats.byDate).toEqual({ '2026-12-21': 5 });
  });
});
