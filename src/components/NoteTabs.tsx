import React, { useEffect, useRef, useState } from 'react';
import { MAX_NOTE_TABS, type NoteMeta } from '../types';

interface NoteTabsProps {
  notes: NoteMeta[];
  activeNoteId: string;
  hoverSwitchEnabled?: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}

export const NoteTabs: React.FC<NoteTabsProps> = ({
  notes,
  activeNoteId,
  hoverSwitchEnabled = false,
  onSelect,
  onAdd,
  onRename,
  onDelete,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const hoverTimerRef = useRef<number | null>(null);

  const cancelHover = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  useEffect(() => cancelHover, []);

  const scheduleHoverSelect = (id: string) => {
    if (
      !hoverSwitchEnabled ||
      editingId !== null ||
      id === activeNoteId ||
      (typeof window !== 'undefined' && !window.matchMedia('(hover: hover)').matches)
    ) {
      return;
    }
    cancelHover();
    hoverTimerRef.current = window.setTimeout(() => {
      onSelect(id);
      hoverTimerRef.current = null;
    }, 75);
  };

  const startRename = (note: NoteMeta) => {
    setEditingId(note.id);
    setDraft(note.title);
  };

  const commitRename = (id: string) => {
    const cleaned = draft.trim().slice(0, 24);
    if (cleaned) {
      onRename(id, cleaned);
    }
    setEditingId(null);
  };

  return (
    <nav className="note-tabs" aria-label="Note sheets">
      {notes.map((note) => {
        const isActive = note.id === activeNoteId;
        return (
          <div
            key={note.id}
            className={`note-tab${isActive ? ' is-active' : ''}${note.dailyReset ? ' is-daily' : ''}`}
          >
            {editingId === note.id ? (
              <input
                type="text"
                className="note-tab-input"
                aria-label={`Rename ${note.title}`}
                value={draft}
                maxLength={24}
                autoFocus
                onChange={(ev) => setDraft(ev.target.value)}
                onBlur={() => commitRename(note.id)}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter') commitRename(note.id);
                  if (ev.key === 'Escape') setEditingId(null);
                }}
              />
            ) : (
              <button
                type="button"
                className="note-tab-btn"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  cancelHover();
                  onSelect(note.id);
                }}
                onMouseEnter={() => scheduleHoverSelect(note.id)}
                onMouseLeave={cancelHover}
                onDoubleClick={() => {
                  cancelHover();
                  startRename(note);
                }}
                title={
                  note.dailyReset
                    ? `${note.title} — resets completed tasks every morning (double-click to rename)`
                    : `${note.title} — double-click to rename`
                }
              >
                <span>{note.title}</span>
              </button>
            )}

            {notes.length > 1 && editingId !== note.id && (
              <button
                type="button"
                className="note-tab-close"
                aria-label={`Close sheet ${note.title}`}
                title={`Close ${note.title}`}
                onClick={() => onDelete(note.id)}
              >
                ×
              </button>
            )}
          </div>
        );
      })}

      <button
        type="button"
        className="note-tab-add"
        onClick={onAdd}
        disabled={notes.length >= MAX_NOTE_TABS}
        aria-label="New sheet"
        title={
          notes.length >= MAX_NOTE_TABS
            ? `${MAX_NOTE_TABS} sheets is the limit. Close one to add another.`
            : 'New sheet'
        }
      >
        +
      </button>
    </nav>
  );
};
