import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { NoteMeta } from '../types';
import {
  flattenFolderLinks,
  type BookmarkBoardFolder,
  type BookmarkLink,
} from '../bookmarks/chromeBookmarks';
import { isSafeUrl } from '../utils/urlGuard';

interface CommandSearchProps {
  isOpen: boolean;
  notes: NoteMeta[];
  contents?: Record<string, string>;
  quickSites: BookmarkLink[];
  folders: BookmarkBoardFolder[];
  onClose: () => void;
  onSelectNote: (noteId: string) => void;
  onOpenBookmarks: () => void;
  onOpenZen: () => void;
  onOpenSettings: () => void;
}

interface SearchResultItem {
  id: string;
  group: 'Note' | 'Bookmark' | 'Folder' | 'Action';
  title: string;
  subtitle?: string;
  run: () => void;
}

const MAX_SNIPPET_LENGTH = 68;

function cleanMarkdownLine(line: string): string {
  return line
    .replace(/^\s*(?:[-*]\s+\[[ xX]\]\s*|[-*]\s+|\d+\.\s+|#{1,6}\s+|>\s?)/, '')
    .replace(/\[((?:\\.|[^\]\\])+)\]\([^)]+\)/g, '$1')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateSnippet(text: string, matchQuery?: string): string {
  if (text.length <= MAX_SNIPPET_LENGTH) return text;
  if (!matchQuery) {
    return `${text.slice(0, MAX_SNIPPET_LENGTH - 1).trimEnd()}…`;
  }
  const idx = text.toLowerCase().indexOf(matchQuery);
  if (idx === -1 || idx < MAX_SNIPPET_LENGTH - 16) {
    return `${text.slice(0, MAX_SNIPPET_LENGTH - 1).trimEnd()}…`;
  }
  const half = Math.floor((MAX_SNIPPET_LENGTH - matchQuery.length) / 2);
  const start = Math.max(0, idx - Math.max(12, half));
  const end = Math.min(text.length, start + MAX_SNIPPET_LENGTH - 2);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

function findMatchingLineSnippet(markdown: string, lowerQuery: string): string | null {
  if (!markdown) return null;
  const lines = markdown.split(/\r?\n/);
  for (const rawLine of lines) {
    const cleaned = cleanMarkdownLine(rawLine);
    if (!`${rawLine}\n${cleaned}`.toLowerCase().includes(lowerQuery)) continue;
    const display = cleaned.toLowerCase().includes(lowerQuery)
      ? cleaned
      : rawLine.replace(/\s+/g, ' ').trim();
    if (display) {
      return truncateSnippet(display, lowerQuery);
    }
  }
  return null;
}

function getFirstPreviewLine(markdown: string): string | null {
  if (!markdown) return null;
  const lines = markdown.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('```') || /^<\/?(?:details|summary)/i.test(trimmed)) {
      continue;
    }
    const cleaned = cleanMarkdownLine(trimmed);
    if (cleaned) return truncateSnippet(cleaned);
  }
  return null;
}

interface FolderNode {
  id: string;
  title: string;
  subfolders: FolderNode[];
}

interface FlatFolderEntry {
  id: string;
  title: string;
  parentTitle?: string;
}

function collectFolders(folders: ReadonlyArray<FolderNode>): FlatFolderEntry[] {
  const out: FlatFolderEntry[] = [];
  const walk = (list: ReadonlyArray<FolderNode>, parentTitle?: string) => {
    for (const folder of list) {
      out.push({ id: folder.id, title: folder.title, parentTitle });
      if (folder.subfolders.length > 0) {
        walk(folder.subfolders, folder.title);
      }
    }
  };
  walk(folders);
  return out;
}

export const CommandSearch: React.FC<CommandSearchProps> = ({
  isOpen,
  notes,
  contents = {},
  quickSites,
  folders,
  onClose,
  onSelectNote,
  onOpenBookmarks,
  onOpenZen,
  onOpenSettings,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
    }
  }, [isOpen]);

  const items = useMemo<SearchResultItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: SearchResultItem[] = [];

    for (const note of notes) {
      const md = contents[note.id] ?? '';
      if (!q) {
        const preview = getFirstPreviewLine(md);
        list.push({
          id: `note:${note.id}`,
          group: 'Note',
          title: note.title,
          subtitle: note.dailyReset ? 'Daily reset' : (preview ?? 'Markdown note'),
          run: () => {
            onSelectNote(note.id);
            onClose();
          },
        });
        continue;
      }

      const titleMatched = note.title.toLowerCase().includes(q);
      const snippet = findMatchingLineSnippet(md, q);
      if (titleMatched || snippet) {
        list.push({
          id: `note:${note.id}`,
          group: 'Note',
          title: note.title,
          subtitle: snippet ?? (note.dailyReset ? 'Daily reset' : 'Markdown note'),
          run: () => {
            onSelectNote(note.id);
            onClose();
          },
        });
      }
    }

    for (const site of quickSites) {
      if (!isSafeUrl(site.url)) continue;
      if (!q || site.title.toLowerCase().includes(q) || site.url.toLowerCase().includes(q)) {
        list.push({
          id: `qs:${site.id}`,
          group: 'Bookmark',
          title: site.title,
          subtitle: 'Pages',
          run: () => {
            if (isSafeUrl(site.url)) {
              window.location.assign(site.url);
            }
            onClose();
          },
        });
      }
    }

    const allFolders = collectFolders(folders);
    for (const folder of allFolders) {
      if (!q || folder.title.toLowerCase().includes(q)) {
        list.push({
          id: `folder:${folder.id}`,
          group: 'Folder',
          title: folder.title,
          subtitle: folder.parentTitle ?? 'Bookmarks',
          run: () => {
            onOpenBookmarks();
            onClose();
          },
        });
      }
    }

    for (const folder of folders) {
      for (const link of flattenFolderLinks(folder)) {
        if (!isSafeUrl(link.url)) continue;
        if (
          !q ||
          link.title.toLowerCase().includes(q) ||
          link.url.toLowerCase().includes(q) ||
          folder.title.toLowerCase().includes(q)
        ) {
          list.push({
            id: `bm:${link.id}`,
            group: 'Bookmark',
            title: link.title,
            subtitle: folder.title,
            run: () => {
              if (isSafeUrl(link.url)) {
                window.location.assign(link.url);
              }
              onClose();
            },
          });
        }
      }
    }

    const actions: Array<SearchResultItem & { keywords: string[] }> = [
      {
        id: 'act:zen',
        group: 'Action',
        title: 'Hide all',
        subtitle: '⌘.',
        keywords: ['hide', 'zen', 'dots', 'stats', 'progress'],
        run: () => {
          onOpenZen();
          onClose();
        },
      },
      {
        id: 'act:bookmarks',
        group: 'Action',
        title: 'Open bookmarks',
        subtitle: 'Alt+B',
        keywords: ['bookmarks', 'folders', 'pages', 'links'],
        run: () => {
          onOpenBookmarks();
          onClose();
        },
      },
      {
        id: 'act:settings',
        group: 'Action',
        title: 'Settings and appearance',
        keywords: ['settings', 'theme', 'accent', 'backup', 'export', 'sync'],
        run: () => {
          onOpenSettings();
          onClose();
        },
      },
    ];

    for (const act of actions) {
      if (
        !q ||
        act.title.toLowerCase().includes(q) ||
        act.keywords.some((kw) => kw.includes(q))
      ) {
        list.push(act);
      }
    }

    return list.slice(0, 24);
  }, [
    query,
    notes,
    contents,
    quickSites,
    folders,
    onSelectNote,
    onOpenBookmarks,
    onOpenZen,
    onOpenSettings,
    onClose,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (selectedIndex >= items.length && items.length > 0) {
      setSelectedIndex(0);
    }
  }, [items.length, selectedIndex]);

  useEffect(() => {
    if (!isOpen) return;
    const activeEl = itemRefs.current[selectedIndex];
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [isOpen, selectedIndex, items.length]);

  if (!isOpen) return null;

  const activeDescendantId = items[selectedIndex] ? `cmd-option-${selectedIndex}` : undefined;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card cmd-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Quick search"
        onKeyDown={(ev) => {
          if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            ev.nativeEvent.stopPropagation();
            onClose();
          }
        }}
      >
        <input
          type="search"
          className="cmd-input"
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls="cmd-listbox"
          aria-activedescendant={activeDescendantId}
          placeholder="Search notes and bookmarks…"
          aria-label="Search notes and bookmarks"
          value={query}
          autoFocus
          onChange={(ev) => setQuery(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === 'ArrowDown') {
              ev.preventDefault();
              setSelectedIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
            } else if (ev.key === 'ArrowUp') {
              ev.preventDefault();
              setSelectedIndex((prev) =>
                items.length ? (prev - 1 + items.length) % items.length : 0
              );
            } else if (ev.key === 'Enter') {
              ev.preventDefault();
              items[selectedIndex]?.run();
            } else if (ev.key === 'Escape') {
              ev.preventDefault();
              ev.stopPropagation();
              ev.nativeEvent.stopPropagation();
              onClose();
            }
          }}
        />

        <div id="cmd-listbox" className="cmd-list" role="listbox" aria-label="Search results">
          {items.length === 0 ? (
            <div className="cmd-empty">No matches</div>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                id={`cmd-option-${idx}`}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                type="button"
                role="option"
                aria-selected={idx === selectedIndex}
                className={`cmd-item${idx === selectedIndex ? ' is-selected' : ''}`}
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => item.run()}
              >
                <span className="cmd-item-badge">{item.group}</span>
                <span className="cmd-item-title">{item.title}</span>
                {item.subtitle && <span className="cmd-item-sub">{item.subtitle}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
