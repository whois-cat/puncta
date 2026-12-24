import type { NoteMeta } from '../types';

const DB_NAME = 'puncta_fs_v1';
const STORE_NAME = 'handles';
const VAULT_KEY = 'vaultDir';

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

async function loadSavedHandle(): Promise<DirHandleWithPerms | null> {
  if (!isFolderSyncSupported()) return null;
  try {
    const db = await openHandleDb();
    return await new Promise<DirHandleWithPerms | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(VAULT_KEY);
      req.onsuccess = () => resolve((req.result as DirHandleWithPerms | undefined) ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

async function saveHandle(handle: DirHandleWithPerms): Promise<void> {
  const db = await openHandleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(handle, VAULT_KEY);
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

/**
 * Writes one clean .md file per Puncta sheet into the chosen directory.
 * Strictly non-destructive: never deletes existing files in the user's vault.
 */
async function writeSheetsToHandle(
  handle: DirHandleWithPerms,
  notes: NoteMeta[],
  contents: Record<string, string>
): Promise<{ folderName: string; count: number }> {
  const usedNames = new Set<string>();
  let written = 0;

  for (const note of notes) {
    const filename = sanitizeSheetFilename(note.title, usedNames);
    const md = (contents[note.id] ?? '').trimEnd() + '\n';
    const fileHandle = await handle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(md);
    await writable.close();
    written += 1;
  }

  return { folderName: handle.name, count: written };
}

export async function pickAndExportToFolder(
  notes: NoteMeta[],
  contents: Record<string, string>
): Promise<{ folderName: string; count: number } | null> {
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

  const granted = await ensureReadWritePermission(handle);
  if (!granted) {
    throw new Error('Folder write permission was not granted.');
  }

  await saveHandle(handle);
  return writeSheetsToHandle(handle, notes, contents);
}

export async function syncToSavedFolder(
  notes: NoteMeta[],
  contents: Record<string, string>
): Promise<{ folderName: string; count: number } | null> {
  const handle = await loadSavedHandle();
  if (!handle) {
    return pickAndExportToFolder(notes, contents);
  }

  const granted = await ensureReadWritePermission(handle);
  if (!granted) {
    throw new Error('Folder write permission was not granted.');
  }

  return writeSheetsToHandle(handle, notes, contents);
}
