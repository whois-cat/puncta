import type { NoteMeta } from '../types';

const DB_NAME = 'puncta_fs_v1';
const STORE_NAME = 'handles';
const VAULT_KEY = 'vaultDir';
const WRITTEN_KEY = 'vaultWritten';

/** filename -> text Puncta last wrote there. Anything else on disk belongs to the user. */
export type WrittenFiles = Record<string, string>;

export interface FolderExportResult {
  folderName: string;
  count: number;
  /** Existing files that were left alone; those sheets went to a "(Puncta)" copy instead */
  keptFiles: string[];
}

interface DirHandleWithPerms extends FileSystemDirectoryHandle {
  queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

interface WindowWithDirPicker extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
  }) => Promise<DirHandleWithPerms>;
}

export function isFolderSyncSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as WindowWithDirPicker).showDirectoryPicker === 'function' &&
    typeof indexedDB !== 'undefined'
  );
}

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open IndexedDB'));
  });
}

async function readStored<T>(key: string): Promise<T | null> {
  if (!isFolderSyncSupported()) return null;
  try {
    const db = await openHandleDb();
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

const loadSavedHandle = () => readStored<DirHandleWithPerms>(VAULT_KEY);

async function saveVault(handle: DirHandleWithPerms, written: WrittenFiles): Promise<void> {
  const db = await openHandleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(handle, VAULT_KEY);
    tx.objectStore(STORE_NAME).put(written, WRITTEN_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Could not save folder handle'));
    };
  });
}

export async function clearSavedVaultFolder(): Promise<void> {
  if (!isFolderSyncSupported()) return;
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(VAULT_KEY);
      tx.objectStore(STORE_NAME).delete(WRITTEN_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore cleanup errors
  }
}

export async function getSavedVaultFolderName(): Promise<string | null> {
  const handle = await loadSavedHandle();
  return handle?.name ?? null;
}

/**
 * Converts a Puncta sheet title into a safe, portable .md filename (Obsidian-friendly).
 */
export function sanitizeSheetFilename(title: string, usedNames: Set<string>): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, 64);
  const base = cleaned || 'Untitled';

  let candidate = `${base}.md`;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${base} (${counter}).md`;
    counter += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

async function ensureReadWritePermission(handle: DirHandleWithPerms): Promise<boolean> {
  if (typeof handle.queryPermission === 'function') {
    const state = await handle.queryPermission({ mode: 'readwrite' });
    if (state === 'granted') return true;
  }
  if (typeof handle.requestPermission === 'function') {
    const state = await handle.requestPermission({ mode: 'readwrite' });
    return state === 'granted';
  }
  return true;
}

async function readExistingText(
  dir: FileSystemDirectoryHandle,
  filename: string
): Promise<string | null> {
  try {
    const file = await (await dir.getFileHandle(filename)).getFile();
    return await file.text();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') return null;
    throw err;
  }
}

/**
 * Writes one .md file per sheet. A file is overwritten only if its text is exactly what Puncta
 * wrote last time; otherwise it stays and the sheet goes to "Title (Puncta).md".
 * `written` is updated in place, so progress survives an error halfway through.
 */
export async function writeSheetsToFolder(
  dir: FileSystemDirectoryHandle,
  notes: NoteMeta[],
  contents: Record<string, string>,
  written: WrittenFiles
): Promise<FolderExportResult> {
  const usedNames = new Set<string>();
  const keptFiles: string[] = [];

  for (const note of notes) {
    const md = (contents[note.id] ?? '').trimEnd() + '\n';
    let filename = sanitizeSheetFilename(note.title, usedNames);
    let existing = await readExistingText(dir, filename);

    while (existing !== null && existing !== md && existing !== written[filename]) {
      keptFiles.push(filename);
      filename = sanitizeSheetFilename(
        filename.replace(/\.md$/, '').replace(/( \(Puncta\))?( \(\d+\))?$/, ' (Puncta)'),
        usedNames
      );
      existing = await readExistingText(dir, filename);
    }

    if (existing !== md) {
      const writable = await (await dir.getFileHandle(filename, { create: true })).createWritable();
      await writable.write(md);
      await writable.close();
    }
    written[filename] = md;
  }

  return { folderName: dir.name, count: notes.length, keptFiles };
}

async function exportToHandle(
  handle: DirHandleWithPerms,
  notes: NoteMeta[],
  contents: Record<string, string>
): Promise<FolderExportResult> {
  const granted = await ensureReadWritePermission(handle);
  if (!granted) {
    throw new Error('Folder write permission was not granted.');
  }

  const previous = await loadSavedHandle();
  const isSameFolder = previous !== null && (await previous.isSameEntry(handle));
  const written = (isSameFolder && (await readStored<WrittenFiles>(WRITTEN_KEY))) || {};
  try {
    return await writeSheetsToFolder(handle, notes, contents, written);
  } finally {
    await saveVault(handle, written);
  }
}

export async function pickAndExportToFolder(
  notes: NoteMeta[],
  contents: Record<string, string>
): Promise<FolderExportResult | null> {
  const picker = (window as WindowWithDirPicker).showDirectoryPicker;
  if (!picker) return null;

  let handle: DirHandleWithPerms;
  try {
    handle = await picker({ id: 'puncta-vault', mode: 'readwrite' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }

  return exportToHandle(handle, notes, contents);
}

export async function syncToSavedFolder(
  notes: NoteMeta[],
  contents: Record<string, string>
): Promise<FolderExportResult | null> {
  const handle = await loadSavedHandle();
  if (!handle) {
    return pickAndExportToFolder(notes, contents);
  }

  return exportToHandle(handle, notes, contents);
}
