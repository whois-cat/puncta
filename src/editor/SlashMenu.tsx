import React from 'react';

export interface SlashCommandItem {
  id: 'todo' | 'toggle' | 'code' | 'quote' | 'line';
  label: string;
  hint: string;
  keywords: string[];
  icon: React.ReactNode;
}

export const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: 'todo',
    label: 'Task checkbox',
    hint: '/todo',
    keywords: ['todo', 'task', 'check', 'задача', 'чек'],
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    ),
  },
  {
    id: 'toggle',
    label: 'Collapsible toggle',
    hint: '/toggle',
    keywords: ['toggle', 'collapse', 'details', 'свернуть', 'блок'],
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M5.5 4.5L10 8l-4.5 3.5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: 'code',
    label: 'Code block',
    hint: '/code',
    keywords: ['code', 'snippet', 'pre', 'fence', 'код', 'блок'],
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M5.5 4.5L2.5 8l3 3.5M10.5 4.5l3 3.5-3 3.5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: 'quote',
    label: 'Quote',
    hint: '/quote',
    keywords: ['quote', 'blockquote', 'цитата'],
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M4 3.5v9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <path d="M7.5 6h5M7.5 10h4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'line',
    label: 'Divider line',
    hint: '/line',
    keywords: ['line', 'divider', 'hr', 'линия'],
    icon: (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M2.5 8h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    ),
  },
];

interface SlashMenuProps {
  items: SlashCommandItem[];
  selectedIndex: number;
  position: { top: number; left: number };
  onSelect: (item: SlashCommandItem) => void;
  onHover: (index: number) => void;
}

export const SlashMenu: React.FC<SlashMenuProps> = ({
  items,
  selectedIndex,
  position,
  onSelect,
  onHover,
}) => {
  if (items.length === 0) return null;

  return (
    <div
      className="slash-menu"
      role="listbox"
      aria-label="Insert block"
      style={{ top: position.top, left: position.left }}
    >
      {items.map((item, idx) => (
        <button
          key={item.id}
          type="button"
          role="option"
          aria-selected={idx === selectedIndex}
          className={`slash-menu-item${idx === selectedIndex ? ' is-selected' : ''}`}
          onMouseDown={(ev) => {
            ev.preventDefault();
            onSelect(item);
          }}
          onMouseEnter={() => onHover(idx)}
        >
          <span className="slash-menu-icon">{item.icon}</span>
          <span className="slash-menu-label">{item.label}</span>
          <span className="slash-menu-hint">{item.hint}</span>
        </button>
      ))}
    </div>
  );
};
