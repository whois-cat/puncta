import { describe, expect, it } from 'vitest';
import { writeSheetsToFolder, type WrittenFiles } from '../src/storage/folderSync';
import type { NoteMeta } from '../src/types';

function fakeFolder(files: Record<string, string>): FileSystemDirectoryHandle {
  return {
    name: 'Vault',
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (!(name in files)) {
        if (!options?.create) throw new DOMException('missing', 'NotFoundError');
        files[name] = '';
      }
      return {
        getFile: async () => ({ text: async () => files[name] }),
        createWritable: async () => ({
          write: async (value: string) => {
            files[name] = value;
          },
          close: async () => {},
        }),
      };
    },
  } as unknown as FileSystemDirectoryHandle;
}

const sheet = (id: string, title: string): NoteMeta => ({
  id,
  title,
  order: 0,
  dailyReset: false,
  lastResetDate: '2026-12-24',
  updatedAt: 1,
});

describe('folder export', () => {
  it('never overwrites a file it did not write', async () => {
    const files: Record<string, string> = { 'Ideas.md': 'years of notes' };
    const written: WrittenFiles = {};
    const notes = [sheet('ideas', 'Ideas'), sheet('today', 'Today')];

    const first = await writeSheetsToFolder(fakeFolder(files), notes, { ideas: 'v1', today: 't' }, written);
    expect(first.keptFiles).toEqual(['Ideas.md']);
    expect(files).toEqual({
      'Ideas.md': 'years of notes',
      'Ideas (Puncta).md': 'v1\n',
      'Today.md': 't\n',
    });

    // The next export updates its own files instead of piling up copies
    await writeSheetsToFolder(fakeFolder(files), notes, { ideas: 'v2', today: 't2' }, written);
    expect(Object.keys(files)).toHaveLength(3);
    expect(files['Ideas (Puncta).md']).toBe('v2\n');
    expect(files['Today.md']).toBe('t2\n');
  });

  it('keeps edits made to an exported file elsewhere', async () => {
    const files: Record<string, string> = {};
    const written: WrittenFiles = {};
    const notes = [sheet('today', 'Today')];
    await writeSheetsToFolder(fakeFolder(files), notes, { today: 'v1' }, written);
    files['Today.md'] = 'v1 plus my edit in Obsidian';

    await writeSheetsToFolder(fakeFolder(files), notes, { today: 'v2' }, written);
    expect(files['Today.md']).toBe('v1 plus my edit in Obsidian');
    expect(files['Today (Puncta).md']).toBe('v2\n');
  });

  it('reuses an existing file with identical text and survives repeated conflicts', async () => {
    const files: Record<string, string> = {
      'A.md': 'same\n',
      'B.md': 'mine',
      'B (Puncta).md': 'also mine',
    };
    await writeSheetsToFolder(
      fakeFolder(files),
      [sheet('a', 'A'), sheet('b', 'B')],
      { a: 'same', b: 'new' },
      {}
    );
    expect(files).toEqual({
      'A.md': 'same\n',
      'B.md': 'mine',
      'B (Puncta).md': 'also mine',
      'B (Puncta) (2).md': 'new\n',
    });
  });
});
