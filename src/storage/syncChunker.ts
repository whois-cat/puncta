export const SYNC_QUOTA_BYTES = 102_400;
export const SYNC_ITEM_MAX_BYTES = 8_192;
// Conservative per-chunk payload budget to stay safely under 8,192 bytes after JSON escaping + key length
export const SAFE_CHUNK_PAYLOAD_BYTES = 5_400;
export const SYNC_WARNING_RATIO = 0.85;

export const META_STORAGE_KEY = 'meta_v1';
export const NOTE_KEY_PREFIX = 'note_';

export interface NoteChunkRecord {
  /** Total number of chunks for this note */
  c: number;
  /** Chunk index (0-based) */
  i: number;
  /** Last updated timestamp (ms) */
  u: number;
  /** Writer tab instance id */
  w: string;
  /** UTF-8 slice of Markdown content */
  d: string;
}

const encoder = new TextEncoder();

export function utf8ByteLength(str: string): number {
  return encoder.encode(str).length;
}

/**
 * Approximates Chrome's chrome.storage.sync per-entry byte accounting:
 * key.length + utf8ByteLength(JSON.stringify(value)).
 */
export function estimateItemBytes(key: string, value: unknown): number {
  return utf8ByteLength(key) + utf8ByteLength(JSON.stringify(value));
}

export function estimateTotalBytes(record: Record<string, unknown>): number {
  let total = 0;
  for (const [k, v] of Object.entries(record)) {
    if (v !== undefined) {
      total += estimateItemBytes(k, v);
    }
  }
  return total;
}

export function noteChunkKey(noteId: string, index: number): string {
  return `${NOTE_KEY_PREFIX}${noteId}_${index}`;
}

export function parseNoteChunkKey(key: string): { noteId: string; index: number } | null {
  if (!key.startsWith(NOTE_KEY_PREFIX)) return null;
  const rest = key.slice(NOTE_KEY_PREFIX.length);
  const sep = rest.lastIndexOf('_');
  if (sep <= 0) return null;
  const noteId = rest.slice(0, sep);
  const index = Number(rest.slice(sep + 1));
  if (!Number.isInteger(index) || index < 0) return null;
  return { noteId, index };
}

/**
 * Splits a string into UTF-8 byte-bounded chunks without ever breaking a UTF-16 surrogate pair.
 */
export function splitStringByUtf8Bytes(text: string, maxBytes: number = SAFE_CHUNK_PAYLOAD_BYTES): string[] {
  if (text.length === 0) return [''];
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  // Iterate by Unicode code points so surrogate pairs (e.g., emojis) are never split
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    // Account for worst-case JSON escaping:
    // - 2 bytes for quotes, backslashes, \n, \r, \t
    // - 6 bytes (\u00XX) for all other ASCII control characters < 0x20
    const escapedLen =
      ch === '"' || ch === '\\' || ch === '\n' || ch === '\r' || ch === '\t'
        ? 2
        : code < 0x20
          ? 6
          : code < 0x80
            ? 1
            : code < 0x800
              ? 2
              : code < 0x10000
                ? 3
                : 4;

    if (currentBytes + escapedLen > maxBytes && current.length > 0) {
      chunks.push(current);
      current = ch;
      currentBytes = escapedLen;
    } else {
      current += ch;
      currentBytes += escapedLen;
    }
  }

  if (current.length > 0 || chunks.length === 0) {
    chunks.push(current);
  }
  return chunks;
}

export function buildNoteChunkRecords(
  noteId: string,
  markdown: string,
  updatedAt: number,
  writerId: string,
  maxBytes: number = SAFE_CHUNK_PAYLOAD_BYTES
): Record<string, NoteChunkRecord> {
  const parts = splitStringByUtf8Bytes(markdown, maxBytes);
  const result: Record<string, NoteChunkRecord> = {};
  for (let i = 0; i < parts.length; i += 1) {
    result[noteChunkKey(noteId, i)] = {
      c: parts.length,
      i,
      u: updatedAt,
      w: writerId,
      d: parts[i],
    };
  }
  return result;
}

export function isNoteChunkRecord(value: unknown): value is NoteChunkRecord {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.c === 'number' &&
    typeof rec.i === 'number' &&
    typeof rec.u === 'number' &&
    typeof rec.w === 'string' &&
    typeof rec.d === 'string'
  );
}

/**
 * Reassembles a note's Markdown string from chunked storage records.
 * Returns null if chunks are missing or inconsistent (e.g., mid-write).
 */
export function reassembleNoteFromStorage(
  noteId: string,
  storage: Record<string, unknown>
): { content: string; updatedAt: number; writerId: string } | null {
  const first = storage[noteChunkKey(noteId, 0)];
  if (!isNoteChunkRecord(first) || first.c < 1) return null;

  const parts: string[] = [];
  for (let i = 0; i < first.c; i += 1) {
    const chunk = storage[noteChunkKey(noteId, i)];
    if (
      !isNoteChunkRecord(chunk) ||
      chunk.i !== i ||
      chunk.c !== first.c ||
      chunk.u !== first.u ||
      chunk.w !== first.w
    ) {
      return null;
    }
    parts.push(chunk.d);
  }

  return {
    content: parts.join(''),
    updatedAt: first.u,
    writerId: first.w,
  };
}

/**
 * Computes stale chunk keys to remove when a note shrinks or is deleted.
 */
export function findStaleChunkKeys(
  noteId: string,
  existingKeys: string[],
  nextChunkCount: number
): string[] {
  const stale: string[] = [];
  for (const key of existingKeys) {
    const parsed = parseNoteChunkKey(key);
    if (parsed && parsed.noteId === noteId && parsed.index >= nextChunkCount) {
      stale.push(key);
    }
  }
  return stale;
}
