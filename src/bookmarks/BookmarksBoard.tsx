import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createBookmarkFolder,
  createBookmarkLink,
  flattenFolderLinks,
  getLocalFaviconUrl,
  moveAllBarItemsToOther,
  moveBookmarkBarState,
  moveBookmarkToParent,
  openLinksInBackground,
  removeBookmarkFolder,
  removeBookmarkLink,
  restoreBookmarkLink,
  updateBookmarkNode,
  type BookmarkBoardFolder,
  type BookmarkLink,
  type BookmarkSubfolder,
  type DeletedBookmarkSnapshot,
} from './chromeBookmarks';
import { isSafeUrl } from '../utils/urlGuard';
import type { BookmarkGroup, PinnedGroupsStyle, PinnedRailSide } from '../types';
import {
  assignPinToGroup,
  buildStarterPinnedGroups,
  createPinnedGroup,
  deletePinnedGroup,
  getPinGroupId,
  MAX_PINNED_GROUP_NAME,
  MAX_PINNED_GROUPS,
  partitionPinnedSites,
  renamePinnedGroup,
  reorderPinnedGroup,
} from './pinnedGroups';
import { BROWSER_NAME, IS_FIREFOX } from '../utils/browser';
import { letterIconFor } from './letterIcon';

interface BookmarksBoardProps {
  hasPermission: boolean;
  quickSites: BookmarkLink[];
  bookmarksBarId: string;
  otherBookmarksId: string;
  folders: BookmarkBoardFolder[];
  pinnedPageIds: string[];
  enablePinnedGroups: boolean;
  pinnedGroupsStyle: PinnedGroupsStyle;
  pinnedRailSide: PinnedRailSide;
  pinnedGroups: BookmarkGroup[];
  hideQuickSitesSection: boolean;
  showBookmarkToTaskAction: boolean;
  onRequestPermission: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onTogglePinPage: (pageId: string) => void;
  onRemapPinId: (oldId: string, newId: string) => void;
  onToggleEnablePinnedGroups: (enabled: boolean) => void;
  onTogglePinnedRailSide: () => void;
  onUpdatePinnedGroups: (groups: BookmarkGroup[]) => void;
  onToggleHideSitesSection: () => void;
  onSendBookmarkToTask: (link: BookmarkLink) => void;
  onNotify: (msg: string) => void;
  onBackToNotes: () => void;
}

type SheetTarget = { kind: 'folder'; id: string } | { kind: 'pages' } | null;

type NavRow =
  | { key: string; kind: 'pages' }
  | { key: string; kind: 'folder'; folder: BookmarkBoardFolder };

const VISIBLE_PAGES_LIMIT = 8;

function shortHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function isInteractiveElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (
    tag === 'BUTTON' ||
    tag === 'A' ||
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    el.isContentEditable
  ) {
    return true;
  }
  const role = el.getAttribute('role');
  return role === 'button' || role === 'menuitem' || role === 'link';
}

function navigateSafe(url: string): void {
  if (isSafeUrl(url)) {
    window.location.assign(url);
  }
}

function countSubfolderLinks(sub: BookmarkSubfolder): number {
  let total = sub.links.length;
  for (const child of sub.subfolders) {
    total += countSubfolderLinks(child);
  }
  return total;
}

function formatFolderSubtitle(folder: BookmarkBoardFolder): string {
  const linkCount = flattenFolderLinks(folder).length;
  const subCount = folder.subfolders.length;
  const linksPart = `${linkCount} ${linkCount === 1 ? 'link' : 'links'}`;
  if (subCount > 0) {
    return `${linksPart} · ${subCount} ${subCount === 1 ? 'folder' : 'folders'}`;
  }
  return linksPart;
}

function getFolderPreviewLinks(folder: BookmarkBoardFolder, max = 3): BookmarkLink[] {
  const all = flattenFolderLinks(folder);
  const picked: BookmarkLink[] = [];
  const seenHosts = new Set<string>();
  for (const link of all) {
    if (picked.length >= max) break;
    const host = shortHost(link.url) || link.url;
    if (seenHosts.has(host)) continue;
    seenHosts.add(host);
    picked.push(link);
  }
  if (picked.length < max) {
    for (const link of all) {
      if (picked.length >= max) break;
      if (!picked.includes(link)) picked.push(link);
    }
  }
  return picked;
}

const SearchIcon: React.FC = () => (
  <svg
    className="craft-search-icon"
    width="16"
    height="16"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="9" cy="9" r="6" />
    <path d="m13.6 13.6 3.7 3.7" />
  </svg>
);

const PlusIcon: React.FC = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M8 3.2v9.6M3.2 8h9.6" />
  </svg>
);

const MoreDotsIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <circle cx="3.2" cy="8" r="1.3" />
    <circle cx="8" cy="8" r="1.3" />
    <circle cx="12.8" cy="8" r="1.3" />
  </svg>
);

const CloseIcon: React.FC<{ size?: number }> = ({ size = 15 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);

const ExternalOpenIcon: React.FC = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6.5 3.5H3.8A1.3 1.3 0 0 0 2.5 4.8v7.4a1.3 1.3 0 0 0 1.3 1.3h7.4a1.3 1.3 0 0 0 1.3-1.3V9.5" />
    <path d="M9.5 2.5h4v4" />
    <path d="M13.5 2.5 7.5 8.5" />
  </svg>
);

const PinIcon: React.FC<{ filled?: boolean }> = ({ filled = false }) => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 16 16"
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M5.5 2.5h5l-.8 3.6 2 1.9v1.2H4.3V8l2-1.9-.8-3.6Z" />
    <path d="M8 9.2v4.3" />
  </svg>
);

const EditIcon: React.FC = () => (
  <svg
    width="10"
    height="10"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M11.4 2.6a1.6 1.6 0 0 1 2.2 2.2L6.2 12.2 3 13l.8-3.2 7.6-7.2Z" />
  </svg>
);

const ChevronIcon: React.FC<{ rotated?: boolean; className?: string }> = ({
  rotated = false,
  className = '',
}) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={`craft-chevron${rotated ? ' is-open' : ''}${className ? ` ${className}` : ''}`}
    aria-hidden="true"
  >
    <path d="M6 3.75 10.25 8 6 12.25" />
  </svg>
);

/** Tactile Craft / Apple macOS folder icon (pure vector, theme-aware via CSS). */
const FolderGlyph: React.FC<{ size?: 'md' | 'sm' }> = ({ size = 'md' }) => (
  <svg
    className={`craft-folder-glyph${size === 'sm' ? ' craft-folder-glyph--sm' : ''}`}
    viewBox="0 0 44 38"
    fill="none"
    aria-hidden="true"
  >
    <path
      className="craft-folder-glyph-back"
      d="M3 8.5A4.5 4.5 0 0 1 7.5 4h8.6c1.3 0 2.5.6 3.3 1.6l1.7 2.1c.5.6 1.2.9 2 .9H36.5A4.5 4.5 0 0 1 41 13.1v17.4a4.5 4.5 0 0 1-4.5 4.5h-29A4.5 4.5 0 0 1 3 30.5v-22Z"
    />
    <rect
      className="craft-folder-glyph-front"
      x="3"
      y="11"
      width="38"
      height="24"
      rx="4.5"
    />
    <path
      className="craft-folder-glyph-sheen"
      d="M7.5 11.75h29"
      strokeLinecap="round"
    />
  </svg>
);

const PagesGlyph: React.FC = () => (
  <svg
    className="craft-pages-glyph"
    width="30"
    height="30"
    viewBox="0 0 32 32"
    fill="none"
    aria-hidden="true"
  >
    <rect
      x="5"
      y="5"
      width="22"
      height="22"
      rx="6.5"
      className="craft-pages-glyph-bg"
    />
    <path
      d="M11 12.5h10M11 16.5h10M11 20.5h6.5"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
    />
  </svg>
);

/**
 * Renders Chrome's local 64px Retina favicon at the requested size.
 * When unavailable or failed, renders a crisp neutral outline globe SVG.
 * Firefox gives extensions no favicons, so there every site gets a colored letter tile.
 */
const OriginalFavicon: React.FC<{ url: string; title: string; size?: number }> = ({
  url,
  title,
  size = 24,
}) => {
  const [failed, setFailed] = useState(false);
  const src = getLocalFaviconUrl(url, 64);

  useEffect(() => {
    setFailed(false);
  }, [url]);

  if (IS_FIREFOX) {
    const { letter, color } = letterIconFor(url, title);
    return (
      <span
        className="craft-favicon-slot craft-favicon-letter"
        style={{ width: size, height: size, fontSize: size * 0.6, backgroundColor: color }}
        aria-hidden="true"
      >
        {letter}
      </span>
    );
  }

  if (!src || failed) {
    return (
      <span
        className="craft-favicon-slot is-fallback"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <svg
          className="craft-favicon-globe"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.45" />
          <ellipse cx="12" cy="12" rx="3.8" ry="8.5" stroke="currentColor" strokeWidth="1.35" />
          <path
            d="M4 12h16M5.5 8h13M5.5 16h13"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
        </svg>
      </span>
    );
  }

  return (
    <span
      className="craft-favicon-slot"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="craft-orig-favicon"
        loading="lazy"
        onError={() => setFailed(true)}
      />
    </span>
  );
};

const CraftSectionHeader: React.FC<{
  id: string;
  title: string;
  count?: number;
  rightAction?: React.ReactNode;
}> = ({ id, title, count, rightAction }) => (
  <div className="craft-section-header">
    <div className="craft-section-title-group">
      <h2 id={id} className="craft-section-heading">
        {title}
      </h2>
      {typeof count === 'number' && <span className="craft-section-count">{count}</span>}
    </div>
    {rightAction && <div className="craft-section-right">{rightAction}</div>}
  </div>
);

interface SubfolderBlockProps {
  subfolder: BookmarkSubfolder;
  query: string;
  showBookmarkToTaskAction: boolean;
  onSendBookmarkToTask: (link: BookmarkLink) => void;
  onStartEditLink: (link: BookmarkLink) => void;
  onDeleteLink: (link: BookmarkLink) => void;
}

const SubfolderBlock: React.FC<SubfolderBlockProps> = ({
  subfolder,
  query,
  showBookmarkToTaskAction,
  onSendBookmarkToTask,
  onStartEditLink,
  onDeleteLink,
}) => {
  const [open, setOpen] = useState(Boolean(query));
  const q = query.trim().toLowerCase();

  const matchingLinks = useMemo(() => {
    if (!q) return subfolder.links;
    return subfolder.links.filter(
      (l) => l.title.toLowerCase().includes(q) || l.url.toLowerCase().includes(q)
    );
  }, [subfolder.links, q]);

  const totalCount = useMemo(() => countSubfolderLinks(subfolder), [subfolder]);

  if (q && matchingLinks.length === 0 && subfolder.subfolders.length === 0) {
    return null;
  }

  return (
    <section className="craft-subfolder">
      <button
        type="button"
        className="craft-subfolder-toggle"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
      >
        <ChevronIcon rotated={open} className="craft-subfolder-chevron" />
        <FolderGlyph size="sm" />
        <span className="craft-subfolder-title">{subfolder.title}</span>
        <span className="craft-subfolder-count">{totalCount}</span>
      </button>

      {open && (
        <div className="craft-subfolder-body">
          {matchingLinks.length > 0 && (
            <ul className="craft-sheet-link-list">
              {matchingLinks.map((link) => {
                const host = shortHost(link.url);
                const safeHref = isSafeUrl(link.url) ? link.url : '#';
                return (
                  <li key={link.id} className="craft-sheet-link-row">
                    <a
                      href={safeHref}
                      className="craft-sheet-link-anchor"
                      rel="noopener noreferrer"
                      title={link.url}
                      onClick={(ev) => {
                        if (!isSafeUrl(link.url)) ev.preventDefault();
                      }}
                    >
                      <span className="craft-sheet-link-fav">
                        <OriginalFavicon url={link.url} title={link.title} size={24} />
                      </span>
                      <span className="craft-sheet-link-text">
                        <span className="craft-sheet-link-title">{link.title}</span>
                        {host && <span className="craft-sheet-link-host">{host}</span>}
                      </span>
                    </a>
                    <div className="craft-sheet-link-actions">
                      {showBookmarkToTaskAction && (
                        <button
                          type="button"
                          className="craft-row-action"
                          title="Add as task to active note"
                          aria-label={`Add ${link.title} as task`}
                          onClick={() => onSendBookmarkToTask(link)}
                        >
                          + Task
                        </button>
                      )}
                      <button
                        type="button"
                        className="craft-row-action"
                        title="Edit link"
                        aria-label={`Edit ${link.title}`}
                        onClick={() => onStartEditLink(link)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="craft-row-action is-danger"
                        title="Delete link"
                        aria-label={`Delete ${link.title}`}
                        onClick={() => onDeleteLink(link)}
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {subfolder.subfolders.map((child) => (
            <SubfolderBlock
              key={child.id}
              subfolder={child}
              query={query}
              showBookmarkToTaskAction={showBookmarkToTaskAction}
              onSendBookmarkToTask={onSendBookmarkToTask}
              onStartEditLink={onStartEditLink}
              onDeleteLink={onDeleteLink}
            />
          ))}
        </div>
      )}
    </section>
  );
};

export const BookmarksBoard: React.FC<BookmarksBoardProps> = ({
  hasPermission,
  quickSites,
  bookmarksBarId,
  otherBookmarksId,
  folders,
  pinnedPageIds,
  enablePinnedGroups,
  pinnedGroupsStyle,
  pinnedRailSide,
  pinnedGroups,
  hideQuickSitesSection,
  showBookmarkToTaskAction,
  onRequestPermission,
  onRefresh,
  onTogglePinPage,
  onRemapPinId,
  onToggleEnablePinnedGroups,
  onTogglePinnedRailSide,
  onUpdatePinnedGroups,
  onToggleHideSitesSection,
  onSendBookmarkToTask,
  onNotify,
  onBackToNotes,
}) => {
  const [query, setQuery] = useState('');
  const [sheet, setSheet] = useState<SheetTarget>(null);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [sheetLinkIndex, setSheetLinkIndex] = useState(-1);

  const [openMenu, setOpenMenu] = useState<'add' | 'more' | null>(null);
  const [openCardMenuId, setOpenCardMenuId] = useState<string | null>(null);
  const [sheetMenuOpen, setSheetMenuOpen] = useState(false);

  const [addingPinGroup, setAddingPinGroup] = useState(false);
  const [newPinGroupName, setNewPinGroupName] = useState('');
  const [editingPinGroupId, setEditingPinGroupId] = useState<string | null>(null);
  const [editPinGroupName, setEditPinGroupName] = useState('');
  const [quickAssignGroupName, setQuickAssignGroupName] = useState('');
  const [draggingPinId, setDraggingPinId] = useState<string | null>(null);
  const [dragOverGroupKey, setDragOverGroupKey] = useState<string | null>(null);
  const [activeRailGroup, setActiveRailGroup] = useState<string>('__all__');
  const railLeaveTimerRef = useRef<number | null>(null);

  const [createMode, setCreateMode] = useState<'folder' | 'page' | null>(null);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newFolderParent, setNewFolderParent] = useState<'other' | 'bar'>('other');
  const [newPageOnBar, setNewPageOnBar] = useState(false);

  const [addingInSheet, setAddingInSheet] = useState(false);
  const [sheetLinkTitle, setSheetLinkTitle] = useState('');
  const [sheetLinkUrl, setSheetLinkUrl] = useState('');
  const [sheetPageOnBar, setSheetPageOnBar] = useState(false);

  const [renamingInSheet, setRenamingInSheet] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState(false);

  const [editingLink, setEditingLink] = useState<BookmarkLink | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editOnBar, setEditOnBar] = useState(false);

  const [formError, setFormError] = useState<string | null>(null);
  const [draggingFolderId, setDraggingFolderId] = useState<string | null>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [undoToast, setUndoToast] = useState<{
    snapshot: DeletedBookmarkSnapshot;
    timerId: number;
  } | null>(null);

  const boardRootRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const sheetPanelRef = useRef<HTMLDivElement | null>(null);
  const navButtonRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const sheetLinkRefs = useRef<Map<string, HTMLAnchorElement | null>>(new Map());

  useEffect(() => {
    return () => {
      if (undoToast) window.clearTimeout(undoToast.timerId);
    };
  }, [undoToast]);

  useEffect(() => {
    return () => {
      if (railLeaveTimerRef.current !== null) {
        window.clearTimeout(railLeaveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (activeRailGroup === '__all__' || activeRailGroup === '__ungrouped__') return;
    if (!pinnedGroups.some((g) => g.id === activeRailGroup)) {
      setActiveRailGroup('__all__');
    }
  }, [activeRailGroup, pinnedGroups]);

  const q = query.trim().toLowerCase();

  const pinnedSet = useMemo(() => new Set(pinnedPageIds), [pinnedPageIds]);
  const quickSiteIdSet = useMemo(() => new Set(quickSites.map((s) => s.id)), [quickSites]);

  const pinnedSites = useMemo(() => {
    // A pinned page stays pinned after it is saved into a folder
    const byId = new Map(
      [...quickSites, ...folders.flatMap(flattenFolderLinks)].map((s) => [s.id, s])
    );
    const ordered: BookmarkLink[] = [];
    for (const id of pinnedPageIds) {
      const hit = byId.get(id);
      if (hit) ordered.push(hit);
    }
    if (!q) return ordered;
    return ordered.filter(
      (s) => s.title.toLowerCase().includes(q) || s.url.toLowerCase().includes(q)
    );
  }, [quickSites, folders, pinnedPageIds, q]);

  const partitionedPins = useMemo(
    () => partitionPinnedSites(pinnedSites, pinnedGroups, Boolean(q)),
    [pinnedSites, pinnedGroups, q]
  );

  const handleDropFolderOnFolder = async (targetFolder: BookmarkBoardFolder) => {
    const sourceId = draggingFolderId;
    setDraggingFolderId(null);
    setDragOverFolderId(null);
    if (!sourceId || sourceId === targetFolder.id) return;
    const sourceFolder = folders.find((f) => f.id === sourceId);
    if (!sourceFolder) return;

    if (
      typeof sourceFolder.syncing === 'boolean' &&
      typeof targetFolder.syncing === 'boolean' &&
      sourceFolder.syncing !== targetFolder.syncing
    ) {
      const msg = targetFolder.syncing
        ? `Move local folder "${sourceFolder.title}" into synced account folder "${targetFolder.title}"? Its bookmarks will start syncing with your Google account.`
        : `Move synced folder "${sourceFolder.title}" into local folder "${targetFolder.title}"? Its bookmarks will stay on this device only.`;
      if (!window.confirm(msg)) return;
    }

    try {
      await moveBookmarkToParent(sourceFolder.id, targetFolder.id);
      if (sheet?.kind === 'folder' && sheet.id === sourceFolder.id) {
        setSheet(null);
      }
      await onRefresh();
      onNotify(`Moved "${sourceFolder.title}" into "${targetFolder.title}"`);
    } catch {
      onNotify(`Could not move "${sourceFolder.title}" into "${targetFolder.title}"`);
    }
  };

  const handleCreatePinGroup = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (pinnedGroups.length >= MAX_PINNED_GROUPS) {
      onNotify(`Maximum of ${MAX_PINNED_GROUPS} pinned groups reached`);
      return;
    }
    const { groups: next, created } = createPinnedGroup(pinnedGroups, newPinGroupName);
    if (!created) return;
    onUpdatePinnedGroups(next);
    setNewPinGroupName('');
    setAddingPinGroup(false);
    onNotify(`Created group "${created.name}"`);
  };

  const handleCommitRenamePinGroup = (groupId: string) => {
    const next = renamePinnedGroup(pinnedGroups, groupId, editPinGroupName);
    onUpdatePinnedGroups(next);
    setEditingPinGroupId(null);
    setEditPinGroupName('');
  };

  const handleDeletePinGroup = (groupId: string, groupName: string) => {
    onUpdatePinnedGroups(deletePinnedGroup(pinnedGroups, groupId));
    setOpenCardMenuId(null);
    onNotify(`Removed group "${groupName}". Its links are still pinned`);
  };

  const handleAutoGroupPins = () => {
    const starter = buildStarterPinnedGroups(pinnedSites);
    if (starter.length === 0) {
      onNotify('Nothing to group automatically. Click + Group to make your own');
      return;
    }
    onUpdatePinnedGroups(starter);
    onNotify(
      `Organized into ${starter.length} ${starter.length === 1 ? 'group' : 'groups'}`
    );
  };

  const handleDropPinOnGroup = (targetGroupId: string | null) => {
    if (!draggingPinId) return;
    const next = assignPinToGroup(pinnedGroups, draggingPinId, targetGroupId);
    onUpdatePinnedGroups(next);
    setDraggingPinId(null);
    setDragOverGroupKey(null);
  };

  const handleQuickAssignCreateGroup = (pageId: string) => {
    const { groups: next, created } = createPinnedGroup(
      pinnedGroups,
      quickAssignGroupName,
      pageId
    );
    if (!created) return;
    onUpdatePinnedGroups(next);
    setQuickAssignGroupName('');
    setOpenCardMenuId(null);
    onNotify(`Moved to "${created.name}"`);
  };

  const cancelRailLeave = () => {
    if (railLeaveTimerRef.current !== null) {
      window.clearTimeout(railLeaveTimerRef.current);
      railLeaveTimerRef.current = null;
    }
  };

  const scheduleRailReset = () => {
    cancelRailLeave();
    if (
      draggingPinId ||
      editingPinGroupId ||
      (openCardMenuId &&
        (openCardMenuId.startsWith('pingroup:') || openCardMenuId.startsWith('pinassign:')))
    ) {
      return;
    }
    railLeaveTimerRef.current = window.setTimeout(() => {
      setActiveRailGroup('__all__');
      railLeaveTimerRef.current = null;
    }, 320);
  };

  const renderGroupedPinTile = (site: BookmarkLink, faviconSize: number) => {
    const safeHref = isSafeUrl(site.url) ? site.url : '#';
    const assignMenuKey = `pinassign:${site.id}`;
    const isAssignOpen = openCardMenuId === assignMenuKey;
    const currentGroupId = getPinGroupId(pinnedGroups, site.id);

    return (
      <div
        key={site.id}
        className={`craft-pinned-item${draggingPinId === site.id ? ' is-dragging-item' : ''}${
          isAssignOpen ? ' is-menu-open' : ''
        }`}
        draggable
        onDragStart={(ev) => {
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', site.id);
          setDraggingPinId(site.id);
          setOpenCardMenuId(null);
        }}
        onDragEnd={() => {
          setDraggingPinId(null);
          setDragOverGroupKey(null);
        }}
      >
        <a
          href={safeHref}
          className="craft-pinned-link"
          rel="noopener noreferrer"
          title={site.url}
          draggable={false}
          onClick={(ev) => {
            if (!isSafeUrl(site.url)) ev.preventDefault();
          }}
        >
          <span className="craft-pinned-tile">
            <OriginalFavicon url={site.url} title={site.title} size={faviconSize} />
          </span>
          <span className="craft-pinned-label">{site.title}</span>
        </a>
        <div className="craft-pinned-actions">
          <button
            type="button"
            className="craft-pinned-action-btn"
            title={`Move ${site.title} to group`}
            aria-label={`Move ${site.title} to group`}
            aria-expanded={isAssignOpen}
            onClick={(ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              setOpenMenu(null);
              setQuickAssignGroupName('');
              setOpenCardMenuId(isAssignOpen ? null : assignMenuKey);
            }}
          >
            <MoreDotsIcon />
          </button>
          <button
            type="button"
            className="craft-pinned-action-btn"
            title={`Edit ${site.title}`}
            aria-label={`Edit ${site.title}`}
            onClick={(ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              handleStartEditLink(site);
            }}
          >
            <EditIcon />
          </button>
          <button
            type="button"
            className="craft-pinned-action-btn"
            title={`Unpin ${site.title}`}
            aria-label={`Unpin ${site.title}`}
            onClick={(ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              onTogglePinPage(site.id);
            }}
          >
            <CloseIcon size={10} />
          </button>
        </div>

        {isAssignOpen && (
          <div
            className="craft-popover craft-pin-assign-popover"
            role="menu"
            onClick={(ev) => ev.stopPropagation()}
          >
            <div className="craft-pin-assign-heading">Move to group</div>
            <div className="craft-pin-assign-chips">
              {pinnedGroups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={currentGroupId === g.id}
                  className={`craft-pin-assign-chip${currentGroupId === g.id ? ' is-current' : ''}`}
                  onClick={() => {
                    onUpdatePinnedGroups(assignPinToGroup(pinnedGroups, site.id, g.id));
                    setOpenCardMenuId(null);
                  }}
                >
                  {g.name}
                </button>
              ))}
              <button
                type="button"
                role="menuitemradio"
                aria-checked={currentGroupId === null}
                className={`craft-pin-assign-chip${currentGroupId === null ? ' is-current' : ''}`}
                onClick={() => {
                  onUpdatePinnedGroups(assignPinToGroup(pinnedGroups, site.id, null));
                  setOpenCardMenuId(null);
                }}
              >
                Ungrouped
              </button>
            </div>
            {pinnedGroups.length < MAX_PINNED_GROUPS && (
              <form
                className="craft-pin-assign-new"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  handleQuickAssignCreateGroup(site.id);
                }}
              >
                <input
                  type="text"
                  className="craft-pin-assign-input"
                  placeholder="+ New group…"
                  value={quickAssignGroupName}
                  maxLength={MAX_PINNED_GROUP_NAME}
                  onChange={(ev) => setQuickAssignGroupName(ev.target.value)}
                />
                <button
                  type="submit"
                  className="craft-pin-assign-add"
                  disabled={!quickAssignGroupName.trim()}
                >
                  Add
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    );
  };

  // Strictly exclude pinned sites from Pages so there are ZERO duplicates
  const unpinnedPages = useMemo(() => {
    const loose = quickSites.filter((s) => !pinnedSet.has(s.id));
    if (!q) return loose;
    return loose.filter(
      (s) => s.title.toLowerCase().includes(q) || s.url.toLowerCase().includes(q)
    );
  }, [quickSites, pinnedSet, q]);

  const visibleUnpinnedPages = useMemo(
    () => unpinnedPages.slice(0, VISIBLE_PAGES_LIMIT),
    [unpinnedPages]
  );

  const filteredFolders = useMemo(() => {
    if (!q) return folders;
    return folders.filter((f) => {
      if (f.title.toLowerCase().includes(q)) return true;
      return flattenFolderLinks(f).some(
        (l) => l.title.toLowerCase().includes(q) || l.url.toLowerCase().includes(q)
      );
    });
  }, [folders, q]);

  const showPagesSection = useMemo(() => {
    if (hideQuickSitesSection) return false;
    if (!q) return true;
    return unpinnedPages.length > 0 || 'pages'.includes(q) || 'all pages'.includes(q);
  }, [hideQuickSitesSection, q, unpinnedPages.length]);

  const navRows = useMemo<NavRow[]>(() => {
    const rows: NavRow[] = [];
    if (showPagesSection) {
      rows.push({ key: 'pages', kind: 'pages' });
    }
    for (const folder of filteredFolders) {
      rows.push({ key: `folder:${folder.id}`, kind: 'folder', folder });
    }
    return rows;
  }, [showPagesSection, filteredFolders]);

  useEffect(() => {
    if (navRows.length === 0) {
      if (selectedIndex !== -1) setSelectedIndex(-1);
    } else if (selectedIndex >= navRows.length) {
      setSelectedIndex(navRows.length - 1);
    }
  }, [navRows.length, selectedIndex]);

  const searchLinkMatches = useMemo(() => {
    if (!q) return [];
    const results: Array<{ link: BookmarkLink; source: string }> = [];
    for (const folder of folders) {
      for (const link of flattenFolderLinks(folder)) {
        if (link.title.toLowerCase().includes(q) || link.url.toLowerCase().includes(q)) {
          results.push({ link, source: folder.title });
        }
      }
    }
    return results.slice(0, 12);
  }, [folders, q]);

  const activeFolder = useMemo(
    () => (sheet?.kind === 'folder' ? folders.find((f) => f.id === sheet.id) ?? null : null),
    [folders, sheet]
  );

  const isSheetOpen =
    sheet?.kind === 'pages' || (sheet?.kind === 'folder' && Boolean(activeFolder));

  const sheetLinks = useMemo<BookmarkLink[]>(() => {
    if (!sheet) return [];
    if (sheet.kind === 'folder') return activeFolder?.links ?? [];
    return quickSites.filter((s) => !pinnedSet.has(s.id));
  }, [sheet, activeFolder, quickSites, pinnedSet]);

  const totalSheetItemCount = useMemo(() => {
    if (!sheet) return 0;
    if (sheet.kind === 'folder' && activeFolder) {
      return flattenFolderLinks(activeFolder).length;
    }
    return sheetLinks.length;
  }, [sheet, activeFolder, sheetLinks.length]);

  useEffect(() => {
    if (isSheetOpen && !renamingInSheet && !addingInSheet) {
      sheetPanelRef.current?.focus();
    }
  }, [isSheetOpen, sheet]);

  useEffect(() => {
    if (!openMenu && !openCardMenuId && !sheetMenuOpen) return;
    const closeOnOutside = () => {
      setOpenMenu(null);
      setOpenCardMenuId(null);
      setSheetMenuOpen(false);
    };
    window.addEventListener('click', closeOnOutside);
    return () => window.removeEventListener('click', closeOnOutside);
  }, [openMenu, openCardMenuId, sheetMenuOpen]);

  const openSheetTarget = (
    next: SheetTarget,
    options?: { renameTitle?: string; confirmDelete?: boolean }
  ) => {
    setOpenCardMenuId(null);
    setOpenMenu(null);
    setSheetMenuOpen(false);
    setAddingInSheet(false);
    setFormError(null);
    setSheetLinkIndex(-1);

    if (options?.renameTitle !== undefined) {
      setRenameDraft(options.renameTitle);
      setRenamingInSheet(true);
    } else {
      setRenamingInSheet(false);
    }
    setConfirmDeleteFolder(Boolean(options?.confirmDelete));
    setSheet(next);
  };

  const closeSheet = () => {
    setSheet(null);
    setSheetMenuOpen(false);
    setAddingInSheet(false);
    setRenamingInSheet(false);
    setConfirmDeleteFolder(false);
    setFormError(null);
    setSheetLinkIndex(-1);
  };

  const openNavRow = (row: NavRow) => {
    if (row.kind === 'pages') openSheetTarget({ kind: 'pages' });
    else openSheetTarget({ kind: 'folder', id: row.folder.id });
  };

  const handleToggleFolderBarLocation = async (folder: BookmarkBoardFolder) => {
    try {
      const moved = await moveBookmarkBarState(folder.id, !folder.onBookmarksBar);
      await onRefresh();
      if (moved) {
        onNotify(
          folder.onBookmarksBar
            ? `"${folder.title}" moved off ${BROWSER_NAME} bar`
            : `"${folder.title}" shown on ${BROWSER_NAME} bar`
        );
      } else {
        onNotify(`Could not move "${folder.title}"`);
      }
    } catch {
      onNotify(`${BROWSER_NAME} blocked moving "${folder.title}"`);
    }
  };

  const handleTogglePageBarLocation = async (site: BookmarkLink) => {
    try {
      const moved = await moveBookmarkBarState(site.id, !site.onBookmarksBar);
      await onRefresh();
      if (moved) {
        onNotify(
          site.onBookmarksBar
            ? `"${site.title}" moved off ${BROWSER_NAME} bar`
            : `"${site.title}" shown on ${BROWSER_NAME} bar`
        );
      } else {
        onNotify(`Could not move "${site.title}"`);
      }
    } catch {
      onNotify(`${BROWSER_NAME} blocked moving "${site.title}"`);
    }
  };

  const handleOpenAllInFolder = async (folder: BookmarkBoardFolder) => {
    try {
      const all = flattenFolderLinks(folder);
      const opened = await openLinksInBackground(all);
      if (opened > 0) {
        onNotify(`Opened ${opened} tab${opened === 1 ? '' : 's'} from "${folder.title}"`);
      } else {
        onNotify(`No links in "${folder.title}"`);
      }
    } catch {
      onNotify(`Could not open tabs from "${folder.title}"`);
    }
  };

  const handleOpenAllPages = async () => {
    try {
      const opened = await openLinksInBackground(sheetLinks);
      if (opened > 0) {
        onNotify(`Opened ${opened} tab${opened === 1 ? '' : 's'} from Pages`);
      } else {
        onNotify('No pages to open');
      }
    } catch {
      onNotify('Could not open tabs from Pages');
    }
  };

  const handleOpenAllLinks = async (links: BookmarkLink[], label: string) => {
    try {
      const opened = await openLinksInBackground(links);
      if (opened > 0) {
        onNotify(`Opened ${opened} tab${opened === 1 ? '' : 's'} from "${label}"`);
      } else {
        onNotify(`No links in "${label}"`);
      }
    } catch {
      onNotify(`Could not open tabs from "${label}"`);
    }
  };

  const handleRequestDeleteActiveFolder = () => {
    setSheetMenuOpen(false);
    setConfirmDeleteFolder(true);
  };

  const handleConfirmDeleteActiveFolder = async () => {
    if (!activeFolder) return;
    const id = activeFolder.id;
    const title = activeFolder.title;
    try {
      await removeBookmarkFolder(id);
      closeSheet();
      await onRefresh();
      onNotify(`Deleted "${title}"`);
    } catch {
      onNotify(`Could not delete folder "${title}"`);
    }
  };

  // Safe, WCAG-compliant keyboard navigation:
  // "/" focuses search (EN & RU layouts, never inserts "/"),
  // ArrowUp/ArrowDown navigates items, ArrowRight/Enter opens selection without hijacking buttons,
  // Escape closes menus / forms / modals in priority order.
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;

      // Do not intercept Escape, /, or navigation when an external modal (e.g. CommandSearch or Settings) is open.
      const hasExternalModal = Array.from(document.querySelectorAll('.modal-backdrop')).some(
        (el) => !boardRootRef.current?.contains(el)
      );
      if (hasExternalModal) return;

      if (ev.key === 'Escape') {
        if (sheetMenuOpen) {
          ev.preventDefault();
          ev.stopPropagation();
          setSheetMenuOpen(false);
          return;
        }
        if (openCardMenuId) {
          ev.preventDefault();
          ev.stopPropagation();
          setOpenCardMenuId(null);
          return;
        }
        if (openMenu) {
          ev.preventDefault();
          ev.stopPropagation();
          setOpenMenu(null);
          return;
        }
        if (editingLink) {
          ev.preventDefault();
          ev.stopPropagation();
          setEditingLink(null);
          return;
        }
        if (createMode) {
          ev.preventDefault();
          ev.stopPropagation();
          setCreateMode(null);
          setFormError(null);
          return;
        }
        if (renamingInSheet) {
          ev.preventDefault();
          ev.stopPropagation();
          setRenamingInSheet(false);
          return;
        }
        if (addingInSheet) {
          ev.preventDefault();
          ev.stopPropagation();
          setAddingInSheet(false);
          setFormError(null);
          return;
        }
        if (confirmDeleteFolder) {
          ev.preventDefault();
          ev.stopPropagation();
          setConfirmDeleteFolder(false);
          return;
        }
        if (isSheetOpen) {
          ev.preventDefault();
          ev.stopPropagation();
          closeSheet();
          return;
        }
        return;
      }

      if (
        editingLink ||
        createMode ||
        isEditableElement(ev.target) ||
        isEditableElement(document.activeElement)
      ) {
        return;
      }

      if ((ev.key === '/' || (ev.code === 'Slash' && !ev.shiftKey)) && !isSheetOpen) {
        ev.preventDefault();
        ev.stopPropagation();
        window.setTimeout(() => searchInputRef.current?.focus(), 0);
        return;
      }

      if (isSheetOpen) {
        if (sheetLinks.length > 0) {
          if (ev.key === 'ArrowDown') {
            ev.preventDefault();
            const nextIdx = (sheetLinkIndex + 1) % sheetLinks.length;
            setSheetLinkIndex(nextIdx);
            const targetLink = sheetLinks[nextIdx];
            if (targetLink) sheetLinkRefs.current.get(targetLink.id)?.focus();
            return;
          }
          if (ev.key === 'ArrowUp') {
            ev.preventDefault();
            const nextIdx = sheetLinkIndex <= 0 ? sheetLinks.length - 1 : sheetLinkIndex - 1;
            setSheetLinkIndex(nextIdx);
            const targetLink = sheetLinks[nextIdx];
            if (targetLink) sheetLinkRefs.current.get(targetLink.id)?.focus();
            return;
          }
          if (
            ev.key === 'Enter' &&
            !isInteractiveElement(document.activeElement) &&
            !isInteractiveElement(ev.target) &&
            sheetLinkIndex >= 0 &&
            sheetLinks[sheetLinkIndex]
          ) {
            ev.preventDefault();
            navigateSafe(sheetLinks[sheetLinkIndex].url);
            return;
          }
        }
        return;
      }

      if (navRows.length === 0) return;

      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        const nextIdx = selectedIndex < 0 ? 0 : (selectedIndex + 1) % navRows.length;
        setSelectedIndex(nextIdx);
        const row = navRows[nextIdx];
        if (row) navButtonRefs.current.get(row.key)?.focus();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        const nextIdx = selectedIndex <= 0 ? navRows.length - 1 : selectedIndex - 1;
        setSelectedIndex(nextIdx);
        const row = navRows[nextIdx];
        if (row) navButtonRefs.current.get(row.key)?.focus();
      } else if (ev.key === 'ArrowRight' || ev.key === 'Enter') {
        if (
          ev.key === 'Enter' &&
          (isInteractiveElement(document.activeElement) || isInteractiveElement(ev.target))
        ) {
          return;
        }
        if (ev.key === 'ArrowRight') {
          const active = document.activeElement;
          const isNavRowFocused =
            selectedIndex >= 0 &&
            navRows[selectedIndex] &&
            active === navButtonRefs.current.get(navRows[selectedIndex].key);
          if (!isNavRowFocused && isInteractiveElement(active)) {
            return;
          }
        }
        const target = selectedIndex >= 0 ? navRows[selectedIndex] : null;
        if (target) {
          ev.preventDefault();
          openNavRow(target);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    sheetMenuOpen,
    openCardMenuId,
    openMenu,
    editingLink,
    createMode,
    renamingInSheet,
    addingInSheet,
    confirmDeleteFolder,
    isSheetOpen,
    navRows,
    selectedIndex,
    sheetLinks,
    sheetLinkIndex,
  ]);

  if (!hasPermission) {
    return (
      <main className="bm-view bm-view--empty" aria-label="Bookmarks permission">
        <h1 className="sr-only">Bookmarks</h1>
        <div className="bm-permission-card">
          <div className="bm-perm-badge" aria-hidden="true">
            <span className="bm-perm-dot" />
            <span className="bm-perm-dot" />
            <span className="bm-perm-dot" />
            <span className="bm-perm-dot is-accent" />
          </div>
          <h2>Bring your bookmarks along</h2>
          <p>
            Search, pin and tidy the bookmarks you already have. They stay in {BROWSER_NAME}, and Puncta
            never sends them anywhere.
          </p>
          <div className="bm-permission-actions">
            <button type="button" className="btn-primary" onClick={() => void onRequestPermission()}>
              Allow bookmarks access
            </button>
            <button type="button" className="ghost-btn" onClick={onBackToNotes}>
              Back to notes
            </button>
          </div>
        </div>
      </main>
    );
  }

  const handleDeclutterBar = async (mode: 'all' | 'folders') => {
    setOpenMenu(null);
    const what = mode === 'all' ? 'everything' : 'all folders';
    if (
      !window.confirm(
        `Move ${what} from the ${BROWSER_NAME} bar to Other bookmarks? Nothing gets deleted, but moving it back is manual.`
      )
    ) {
      return;
    }
    try {
      const { movedFolders, movedSites, failed } = await moveAllBarItemsToOther(mode);
      await onRefresh();
      const total = movedFolders + movedSites;
      if (total > 0) {
        const parts: string[] = [];
        if (movedFolders > 0) parts.push(`${movedFolders} folder${movedFolders === 1 ? '' : 's'}`);
        if (movedSites > 0) parts.push(`${movedSites} page${movedSites === 1 ? '' : 's'}`);
        onNotify(
          `Moved ${parts.join(' and ')} off ${BROWSER_NAME} bar${failed > 0 ? ` (${failed} skipped)` : ''}`
        );
      } else if (failed > 0) {
        onNotify(`${BROWSER_NAME} blocked moving these bookmarks`);
      } else {
        onNotify(
          mode === 'all' ? `${BROWSER_NAME} bar is already empty` : `No folders on ${BROWSER_NAME} bar to move`
        );
      }
    } catch {
      onNotify(`Could not move bookmarks off ${BROWSER_NAME} bar`);
    }
  };

  const handleCreateSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setFormError(null);
    if (createMode === 'folder') {
      const title = newName.trim();
      if (!title) {
        setFormError('Enter a folder name.');
        return;
      }
      const parentId = newFolderParent === 'bar' ? bookmarksBarId : otherBookmarksId;
      try {
        await createBookmarkFolder(title, parentId);
        setNewName('');
        setCreateMode(null);
        await onRefresh();
        onNotify(`Created "${title}"`);
      } catch {
        onNotify(`Could not create folder "${title}"`);
      }
      return;
    }

    if (createMode === 'page') {
      const label = newName.trim() || newUrl.trim();
      const targetParent = newPageOnBar ? bookmarksBarId : otherBookmarksId;
      try {
        const created = await createBookmarkLink(targetParent, label, newUrl);
        if (!created) {
          setFormError('Enter a valid http(s) URL.');
          return;
        }
        setNewName('');
        setNewUrl('');
        setNewPageOnBar(false);
        setCreateMode(null);
        await onRefresh();
        onNotify(`Added "${label}" to Pages`);
      } catch {
        onNotify(`Could not add "${label}"`);
      }
    }
  };

  const handleAddLinkInSheet = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setFormError(null);
    const parentId =
      sheet?.kind === 'folder' && activeFolder
        ? activeFolder.id
        : sheetPageOnBar
          ? bookmarksBarId
          : otherBookmarksId;
    try {
      const created = await createBookmarkLink(
        parentId,
        sheetLinkTitle.trim() || sheetLinkUrl.trim(),
        sheetLinkUrl
      );
      if (!created) {
        setFormError('Enter a valid http(s) URL.');
        return;
      }
      setSheetLinkTitle('');
      setSheetLinkUrl('');
      setSheetPageOnBar(false);
      setAddingInSheet(false);
      await onRefresh();
    } catch {
      onNotify('Could not add bookmark');
    }
  };

  const handleStartEditLink = (link: BookmarkLink) => {
    setOpenCardMenuId(null);
    setEditingLink(link);
    setEditTitle(link.title);
    setEditUrl(link.url);
    setEditOnBar(link.onBookmarksBar);
    setFormError(null);
  };

  const handleSaveEditLink = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!editingLink) return;
    setFormError(null);
    try {
      const ok = await updateBookmarkNode(editingLink.id, {
        title: editTitle.trim() || editingLink.title,
        url: editUrl,
      });
      if (!ok) {
        setFormError('Enter a valid http(s) URL.');
        return;
      }
      const isLoosePage = quickSiteIdSet.has(editingLink.id);
      if (isLoosePage && editOnBar !== editingLink.onBookmarksBar) {
        await moveBookmarkBarState(editingLink.id, editOnBar);
      }
      setEditingLink(null);
      setFormError(null);
      await onRefresh();
    } catch {
      onNotify(`Could not update "${editingLink.title}"`);
    }
  };

  const handleDeleteLink = async (link: BookmarkLink) => {
    setOpenCardMenuId(null);
    try {
      const snapshot = await removeBookmarkLink(link);
      if (undoToast) window.clearTimeout(undoToast.timerId);
      await onRefresh();
      const timerId = window.setTimeout(() => setUndoToast(null), 5000);
      setUndoToast({ snapshot, timerId });
    } catch {
      onNotify(`Could not delete "${link.title}"`);
    }
  };

  const handleUndoDelete = async () => {
    if (!undoToast) return;
    window.clearTimeout(undoToast.timerId);
    const snap = undoToast.snapshot;
    setUndoToast(null);
    try {
      const newId = await restoreBookmarkLink(snap);
      if (newId && snap.oldId && newId !== snap.oldId) {
        onRemapPinId(snap.oldId, newId);
      }
      await onRefresh();
    } catch {
      onNotify(`Could not restore "${snap.title}"`);
    }
  };

  const handleCommitRenameInSheet = async () => {
    const cleaned = renameDraft.trim();
    if (cleaned && sheet?.kind === 'folder' && activeFolder) {
      try {
        await updateBookmarkNode(activeFolder.id, { title: cleaned });
        await onRefresh();
      } catch {
        onNotify(`Could not rename "${activeFolder.title}"`);
      }
    }
    setRenamingInSheet(false);
  };

  const folderNavOffset = showPagesSection ? 1 : 0;
  const sheetTitle = sheet?.kind === 'folder' && activeFolder ? activeFolder.title : 'Pages';
  const sheetSubtitle =
    sheet?.kind === 'folder' && activeFolder
      ? formatFolderSubtitle(activeFolder)
      : `${sheetLinks.length} ${sheetLinks.length === 1 ? 'page' : 'pages'}`;

  const editingIsLoosePage = Boolean(editingLink && quickSiteIdSet.has(editingLink.id));
  const hasAnySearchResults =
    pinnedSites.length > 0 ||
    unpinnedPages.length > 0 ||
    filteredFolders.length > 0 ||
    searchLinkMatches.length > 0;

  return (
    <main ref={boardRootRef} className="bm-view craft-bm-view" aria-label="Bookmarks">
      <h1 className="sr-only">Bookmarks</h1>

      {/* Craft macOS Toolbar: frosted Spotlight search pill + New / ⋯ dropdowns (NO Export .md) */}
      <div className="craft-bm-toolbar">
        <div className="craft-search-box">
          <SearchIcon />
          <input
            ref={searchInputRef}
            type="search"
            className="craft-search-input"
            placeholder="Search bookmarks…"
            value={query}
            autoComplete="off"
            spellCheck={false}
            onChange={(ev) => setQuery(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === 'Escape') {
                ev.preventDefault();
                if (query) setQuery('');
                else searchInputRef.current?.blur();
              } else if (ev.key === 'ArrowDown' && navRows.length > 0) {
                ev.preventDefault();
                setSelectedIndex(0);
                navButtonRefs.current.get(navRows[0].key)?.focus();
              } else if (ev.key === 'Enter') {
                if (searchLinkMatches[0]) {
                  ev.preventDefault();
                  navigateSafe(searchLinkMatches[0].link.url);
                } else if (unpinnedPages[0]) {
                  ev.preventDefault();
                  navigateSafe(unpinnedPages[0].url);
                } else if (pinnedSites[0]) {
                  ev.preventDefault();
                  navigateSafe(pinnedSites[0].url);
                } else if (navRows[0]) {
                  ev.preventDefault();
                  openNavRow(navRows[0]);
                }
              }
            }}
            aria-label="Search bookmarks"
          />
          {query && (
            <button
              type="button"
              className="craft-search-clear"
              onClick={() => {
                setQuery('');
                searchInputRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              <CloseIcon size={11} />
            </button>
          )}
        </div>

        <div className="craft-bm-actions">
          <div className="craft-menu-anchor">
            <button
              type="button"
              className="mac-btn"
              aria-label="New page or folder"
              aria-haspopup="menu"
              aria-expanded={openMenu === 'add'}
              onClick={(ev) => {
                ev.stopPropagation();
                setOpenCardMenuId(null);
                setOpenMenu((prev) => (prev === 'add' ? null : 'add'));
              }}
            >
              <PlusIcon />
              <span>New</span>
            </button>
            {openMenu === 'add' && (
              <div className="craft-popover" role="menu" onClick={(ev) => ev.stopPropagation()}>
                <button
                  type="button"
                  role="menuitem"
                  className="craft-popover-item"
                  onClick={() => {
                    setCreateMode('page');
                    setNewName('');
                    setNewUrl('');
                    setNewPageOnBar(false);
                    setFormError(null);
                    setOpenMenu(null);
                  }}
                >
                  New page
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="craft-popover-item"
                  onClick={() => {
                    setCreateMode('folder');
                    setNewName('');
                    setNewFolderParent('other');
                    setFormError(null);
                    setOpenMenu(null);
                  }}
                >
                  New folder
                </button>
              </div>
            )}
          </div>

          <div className="craft-menu-anchor">
            <button
              type="button"
              className="mac-btn mac-btn--icon"
              aria-label="More bookmark options"
              aria-haspopup="menu"
              aria-expanded={openMenu === 'more'}
              onClick={(ev) => {
                ev.stopPropagation();
                setOpenCardMenuId(null);
                setOpenMenu((prev) => (prev === 'more' ? null : 'more'));
              }}
            >
              <MoreDotsIcon />
            </button>
            {openMenu === 'more' && (
              <div className="craft-popover" role="menu" onClick={(ev) => ev.stopPropagation()}>
                <button
                  type="button"
                  role="menuitem"
                  className="craft-popover-item"
                  onClick={() => {
                    onToggleHideSitesSection();
                    setOpenMenu(null);
                  }}
                >
                  {hideQuickSitesSection ? 'Show Pages' : 'Hide Pages'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="craft-popover-item"
                  onClick={() => void handleDeclutterBar('all')}
                >
                  Move everything off {BROWSER_NAME} bar
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="craft-popover-item"
                  onClick={() => void handleDeclutterBar('folders')}
                >
                  Move only folders off {BROWSER_NAME} bar
                </button>
                <div className="craft-popover-sep" />
                <button
                  type="button"
                  role="menuitem"
                  className="craft-popover-item"
                  onClick={() => {
                    setOpenMenu(null);
                    void onRefresh();
                  }}
                >
                  Refresh
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Inline Create Card */}
      {createMode && (
        <form className="craft-inline-form" onSubmit={handleCreateSubmit}>
          <div className="craft-inline-form-head">
            <h3 className="craft-inline-form-title">
              {createMode === 'folder' ? 'New folder' : 'New page'}
            </h3>
            <button
              type="button"
              className="craft-modal-icon-btn"
              onClick={() => {
                setCreateMode(null);
                setFormError(null);
              }}
              aria-label="Cancel"
            >
              <CloseIcon size={13} />
            </button>
          </div>

          <div className="craft-inline-form-fields">
            <input
              type="text"
              className="craft-input"
              placeholder={createMode === 'folder' ? 'Folder name' : 'Title (e.g. GitHub)'}
              aria-label={createMode === 'folder' ? 'Folder name' : 'Page title'}
              value={newName}
              onChange={(ev) => setNewName(ev.target.value)}
              autoFocus
            />
            {createMode === 'page' && (
              <input
                type="text"
                className="craft-input"
                placeholder="https://example.com"
                aria-label="Page URL"
                value={newUrl}
                onChange={(ev) => setNewUrl(ev.target.value)}
              />
            )}
            {createMode === 'folder' && (
              <select
                className="craft-input craft-select"
                value={newFolderParent}
                onChange={(ev) => setNewFolderParent(ev.target.value as 'other' | 'bar')}
                aria-label="Folder location"
              >
                <option value="other">Other bookmarks</option>
                <option value="bar">{BROWSER_NAME} bookmarks bar</option>
              </select>
            )}
            <button type="submit" className="mac-btn mac-btn--primary">
              Save
            </button>
          </div>

          {createMode === 'page' && (
            <label className="craft-checkbox-row">
              <input
                type="checkbox"
                checked={newPageOnBar}
                onChange={(ev) => setNewPageOnBar(ev.target.checked)}
              />
              <span>Show on {BROWSER_NAME} bookmarks bar</span>
            </label>
          )}

          {formError && (
            <div className="craft-form-error" role="alert">
              {formError}
            </div>
          )}
        </form>
      )}

      {/* Section 1: Pinned — Flat Shelf or Optional 01 Dock Clusters (Pods / Unified Dock) */}
      {(!q || pinnedSites.length > 0) && (
        <section className="craft-bm-section" aria-labelledby="bm-sec-pinned">
          <CraftSectionHeader
            id="bm-sec-pinned"
            title="Pinned"
            count={pinnedSites.length}
            rightAction={
              <div className="craft-pin-header-actions">
                {enablePinnedGroups && pinnedGroups.length === 0 && pinnedSites.length > 0 && (
                  <button
                    type="button"
                    className="craft-section-action"
                    onClick={handleAutoGroupPins}
                    title="Sort well-known sites into groups like Mail, Dev and Media"
                  >
                    Auto-group
                  </button>
                )}
                {enablePinnedGroups && pinnedGroups.length < MAX_PINNED_GROUPS && (
                  <button
                    type="button"
                    className={`craft-section-action${addingPinGroup ? ' is-selected' : ''}`}
                    onClick={() => {
                      setAddingPinGroup((v) => !v);
                      setNewPinGroupName('');
                    }}
                  >
                    + Group
                  </button>
                )}
                {enablePinnedGroups && pinnedGroupsStyle === 'rail' && (
                  <button
                    type="button"
                    className="craft-rail-flip-btn"
                    onClick={onTogglePinnedRailSide}
                    title={
                      pinnedRailSide === 'left'
                        ? 'Move groups rail to right side'
                        : 'Move groups rail to left side'
                    }
                    aria-label={
                      pinnedRailSide === 'left'
                        ? 'Move groups rail to right side'
                        : 'Move groups rail to left side'
                    }
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <rect x="2" y="3" width="12" height="10" rx="2" />
                      <path d={pinnedRailSide === 'left' ? 'M6 3v10' : 'M10 3v10'} />
                    </svg>
                    <span>{pinnedRailSide === 'left' ? 'Left' : 'Right'}</span>
                  </button>
                )}
                <button
                  type="button"
                  role="switch"
                  aria-checked={enablePinnedGroups}
                  className={`daily-pill pin-groups-pill${enablePinnedGroups ? ' is-on' : ''}`}
                  onClick={() => onToggleEnablePinnedGroups(!enablePinnedGroups)}
                  title={
                    enablePinnedGroups
                      ? 'Switch back to a single flat Pinned shelf (your groups stay saved)'
                      : 'Show Pinned links organized into groups'
                  }
                >
                  <span className="daily-switch-track" aria-hidden="true">
                    <span className="daily-switch-thumb" />
                  </span>
                  <span className="daily-pill-label">Groups</span>
                </button>
              </div>
            }
          />

          {enablePinnedGroups && addingPinGroup && (
            <form className="craft-pin-group-inline" onSubmit={handleCreatePinGroup}>
              <input
                type="text"
                className="craft-input craft-input--sm"
                placeholder="Group name (e.g. Mail, Dev, Shop)"
                value={newPinGroupName}
                maxLength={MAX_PINNED_GROUP_NAME}
                autoFocus
                onChange={(ev) => setNewPinGroupName(ev.target.value)}
                onKeyDown={(ev) => {
                  if (ev.key === 'Escape') {
                    setAddingPinGroup(false);
                    setNewPinGroupName('');
                  }
                }}
              />
              <button
                type="submit"
                className="mac-btn mac-btn--primary mac-btn--sm"
                disabled={!newPinGroupName.trim()}
              >
                Add
              </button>
              <button
                type="button"
                className="mac-btn mac-btn--sm"
                onClick={() => {
                  setAddingPinGroup(false);
                  setNewPinGroupName('');
                }}
              >
                Cancel
              </button>
            </form>
          )}

          {pinnedSites.length > 0 || (enablePinnedGroups && partitionedPins.groups.length > 0) ? (
            enablePinnedGroups ? (
              pinnedGroupsStyle === 'rail' ? (
                (() => {
                  const orderedAllSites: BookmarkLink[] = [];
                  for (const g of partitionedPins.groups) {
                    orderedAllSites.push(...g.sites);
                  }
                  orderedAllSites.push(...partitionedPins.ungrouped);

                  const activeGroupObj =
                    activeRailGroup !== '__all__' && activeRailGroup !== '__ungrouped__'
                      ? partitionedPins.groups.find((g) => g.id === activeRailGroup) ?? null
                      : null;
                  const showingAll =
                    activeRailGroup === '__all__' ||
                    (activeRailGroup !== '__ungrouped__' && !activeGroupObj);

                  return (
                    <div
                      className={`craft-pin-rail-layout${
                        pinnedRailSide === 'right' ? ' is-right' : ' is-left'
                      }${draggingPinId ? ' is-dragging' : ''}`}
                      onMouseEnter={cancelRailLeave}
                      onMouseLeave={scheduleRailReset}
                    >
                      <nav
                        className="craft-pin-rail-sidebar"
                        aria-label="Pinned bookmark groups"
                      >
                        <div className="craft-pin-rail-row craft-pin-rail-row--static">
                          <button
                            type="button"
                            className={`craft-pin-rail-tab${showingAll ? ' is-active' : ''}`}
                            onMouseEnter={() => {
                              cancelRailLeave();
                              setActiveRailGroup('__all__');
                            }}
                            onFocus={() => setActiveRailGroup('__all__')}
                            onClick={() => setActiveRailGroup('__all__')}
                          >
                            <span className="craft-pin-rail-tab-label">All</span>
                          </button>
                        </div>

                        {partitionedPins.groups.map((group, groupIndex) => {
                          const isActive = activeRailGroup === group.id;
                          const groupMenuKey = `pingroup:${group.id}`;
                          const isGroupMenuOpen = openCardMenuId === groupMenuKey;
                          const isEditingName = editingPinGroupId === group.id;
                          const isDragOver = dragOverGroupKey === group.id;

                          return (
                            <div
                              key={group.id}
                              className={`craft-pin-rail-row${isDragOver ? ' is-drag-over' : ''}${
                                isGroupMenuOpen ? ' is-menu-open' : ''
                              }`}
                              onDragOver={(ev) => {
                                if (!draggingPinId) return;
                                ev.preventDefault();
                                ev.dataTransfer.dropEffect = 'move';
                                if (dragOverGroupKey !== group.id) setDragOverGroupKey(group.id);
                              }}
                              onDragLeave={(ev) => {
                                if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
                                  setDragOverGroupKey((cur) => (cur === group.id ? null : cur));
                                }
                              }}
                              onDrop={(ev) => {
                                ev.preventDefault();
                                handleDropPinOnGroup(group.id);
                                setActiveRailGroup(group.id);
                              }}
                            >
                              {isEditingName ? (
                                <input
                                  type="text"
                                  className="craft-pin-rail-input"
                                  aria-label={`Rename group ${group.name}`}
                                  value={editPinGroupName}
                                  maxLength={MAX_PINNED_GROUP_NAME}
                                  autoFocus
                                  onChange={(ev) => setEditPinGroupName(ev.target.value)}
                                  onBlur={() => handleCommitRenamePinGroup(group.id)}
                                  onKeyDown={(ev) => {
                                    if (ev.key === 'Enter') handleCommitRenamePinGroup(group.id);
                                    if (ev.key === 'Escape') {
                                      setEditingPinGroupId(null);
                                      setEditPinGroupName('');
                                    }
                                  }}
                                />
                              ) : (
                                <button
                                  type="button"
                                  className={`craft-pin-rail-tab${isActive ? ' is-active' : ''}`}
                                  onMouseEnter={() => {
                                    cancelRailLeave();
                                    setActiveRailGroup(group.id);
                                  }}
                                  onFocus={() => setActiveRailGroup(group.id)}
                                  onClick={() => setActiveRailGroup(group.id)}
                                  onDoubleClick={() => {
                                    setEditingPinGroupId(group.id);
                                    setEditPinGroupName(group.name);
                                  }}
                                  title={`${group.name} — hover to preview, double-click to rename`}
                                >
                                  <span className="craft-pin-rail-tab-label">{group.name}</span>
                                </button>
                              )}

                              <div className="craft-pin-rail-menu-wrap">
                                <button
                                  type="button"
                                  className="craft-pin-rail-more"
                                  aria-label={`Options for group ${group.name}`}
                                  aria-expanded={isGroupMenuOpen}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    setOpenMenu(null);
                                    setOpenCardMenuId(isGroupMenuOpen ? null : groupMenuKey);
                                  }}
                                >
                                  <MoreDotsIcon />
                                </button>

                                {isGroupMenuOpen && (
                                  <div
                                    className="craft-popover craft-popover--card"
                                    role="menu"
                                    onClick={(ev) => ev.stopPropagation()}
                                  >
                                    {group.sites.length > 0 && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        className="craft-popover-item"
                                        onClick={() => {
                                          setOpenCardMenuId(null);
                                          void handleOpenAllLinks(group.sites, group.name);
                                        }}
                                      >
                                        Open all ({group.sites.length})
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="craft-popover-item"
                                      onClick={() => {
                                        setOpenCardMenuId(null);
                                        setEditingPinGroupId(group.id);
                                        setEditPinGroupName(group.name);
                                      }}
                                    >
                                      Rename group
                                    </button>
                                    {groupIndex > 0 && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        className="craft-popover-item"
                                        onClick={() => {
                                          setOpenCardMenuId(null);
                                          onUpdatePinnedGroups(
                                            reorderPinnedGroup(pinnedGroups, group.id, -1)
                                          );
                                        }}
                                      >
                                        Move up
                                      </button>
                                    )}
                                    {groupIndex < partitionedPins.groups.length - 1 && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        className="craft-popover-item"
                                        onClick={() => {
                                          setOpenCardMenuId(null);
                                          onUpdatePinnedGroups(
                                            reorderPinnedGroup(pinnedGroups, group.id, 1)
                                          );
                                        }}
                                      >
                                        Move down
                                      </button>
                                    )}
                                    <div className="craft-popover-sep" />
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="craft-popover-item is-danger"
                                      onClick={() => handleDeletePinGroup(group.id, group.name)}
                                    >
                                      Delete group
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}

                        {(partitionedPins.ungrouped.length > 0 || draggingPinId) &&
                          partitionedPins.groups.length > 0 && (
                            <div
                              className={`craft-pin-rail-row craft-pin-rail-row--static${
                                dragOverGroupKey === '__ungrouped__' ? ' is-drag-over' : ''
                              }`}
                              onDragOver={(ev) => {
                                if (!draggingPinId) return;
                                ev.preventDefault();
                                ev.dataTransfer.dropEffect = 'move';
                                if (dragOverGroupKey !== '__ungrouped__') {
                                  setDragOverGroupKey('__ungrouped__');
                                }
                              }}
                              onDragLeave={(ev) => {
                                if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
                                  setDragOverGroupKey((cur) =>
                                    cur === '__ungrouped__' ? null : cur
                                  );
                                }
                              }}
                              onDrop={(ev) => {
                                ev.preventDefault();
                                handleDropPinOnGroup(null);
                                setActiveRailGroup('__ungrouped__');
                              }}
                            >
                              <button
                                type="button"
                                className={`craft-pin-rail-tab${
                                  activeRailGroup === '__ungrouped__' ? ' is-active' : ''
                                }`}
                                onMouseEnter={() => {
                                  cancelRailLeave();
                                  setActiveRailGroup('__ungrouped__');
                                }}
                                onFocus={() => setActiveRailGroup('__ungrouped__')}
                                onClick={() => setActiveRailGroup('__ungrouped__')}
                              >
                                <span className="craft-pin-rail-tab-label">
                                  {draggingPinId && partitionedPins.ungrouped.length === 0
                                    ? 'Ungroup'
                                    : 'Other'}
                                </span>
                              </button>
                            </div>
                          )}
                      </nav>

                      <div className="craft-pin-rail-stage">
                        {/* Invisible sizer keeps frosted canvas dimensions identical across all groups */}
                        <div className="craft-pin-rail-sizer" aria-hidden="true">
                          {orderedAllSites.map((site) => (
                            <div key={site.id} className="craft-pinned-item">
                              <div className="craft-pinned-link">
                                <span className="craft-pinned-tile" />
                                <span className="craft-pinned-label">{site.title}</span>
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="craft-pin-rail-canvas">
                          {showingAll ? (
                            orderedAllSites.map((site) => renderGroupedPinTile(site, 30))
                          ) : activeRailGroup === '__ungrouped__' ? (
                            partitionedPins.ungrouped.length > 0 ? (
                              partitionedPins.ungrouped.map((site) =>
                                renderGroupedPinTile(site, 30)
                              )
                            ) : (
                              <div className="craft-pin-rail-empty">
                                Drag any pinned icon onto Other to ungroup it
                              </div>
                            )
                          ) : activeGroupObj && activeGroupObj.sites.length > 0 ? (
                            activeGroupObj.sites.map((site) => renderGroupedPinTile(site, 30))
                          ) : (
                            <div className="craft-pin-rail-empty">
                              Drag any pinned icon onto &ldquo;{activeGroupObj?.name}&rdquo;
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div
                  className={`craft-pinned-clusters ${
                    pinnedGroupsStyle === 'dock' ? 'is-dock' : 'is-pods'
                  }${draggingPinId ? ' is-dragging' : ''}`}
                >
                  {partitionedPins.groups.map((group, groupIndex) => {
                    const groupMenuKey = `pingroup:${group.id}`;
                    const isGroupMenuOpen = openCardMenuId === groupMenuKey;
                    const isEditingName = editingPinGroupId === group.id;
                    const isDragOver = dragOverGroupKey === group.id;

                    return (
                      <div
                        key={group.id}
                        className={`craft-pin-cluster${isDragOver ? ' is-drag-over' : ''}${
                          isGroupMenuOpen ? ' is-menu-open' : ''
                        }`}
                        onDragOver={(ev) => {
                          if (!draggingPinId) return;
                          ev.preventDefault();
                          ev.dataTransfer.dropEffect = 'move';
                          if (dragOverGroupKey !== group.id) setDragOverGroupKey(group.id);
                        }}
                        onDragLeave={(ev) => {
                          if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
                            setDragOverGroupKey((cur) => (cur === group.id ? null : cur));
                          }
                        }}
                        onDrop={(ev) => {
                          ev.preventDefault();
                          handleDropPinOnGroup(group.id);
                        }}
                      >
                        <div className="craft-pin-cluster-head">
                          {isEditingName ? (
                            <input
                              type="text"
                              className="craft-pin-cluster-input"
                              aria-label={`Rename group ${group.name}`}
                              value={editPinGroupName}
                              maxLength={MAX_PINNED_GROUP_NAME}
                              autoFocus
                              onChange={(ev) => setEditPinGroupName(ev.target.value)}
                              onBlur={() => handleCommitRenamePinGroup(group.id)}
                              onKeyDown={(ev) => {
                                if (ev.key === 'Enter') handleCommitRenamePinGroup(group.id);
                                if (ev.key === 'Escape') {
                                  setEditingPinGroupId(null);
                                  setEditPinGroupName('');
                                }
                              }}
                            />
                          ) : (
                            <button
                              type="button"
                              className="craft-pin-cluster-title"
                              title="Click to rename group"
                              onClick={() => {
                                setEditingPinGroupId(group.id);
                                setEditPinGroupName(group.name);
                              }}
                            >
                              {group.name}
                            </button>
                          )}

                          <div className="craft-pin-cluster-menu-wrap">
                            <button
                              type="button"
                              className="craft-pin-cluster-more"
                              aria-label={`Options for group ${group.name}`}
                              aria-expanded={isGroupMenuOpen}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setOpenMenu(null);
                                setOpenCardMenuId(isGroupMenuOpen ? null : groupMenuKey);
                              }}
                            >
                              <MoreDotsIcon />
                            </button>

                            {isGroupMenuOpen && (
                              <div
                                className="craft-popover craft-popover--card"
                                role="menu"
                                onClick={(ev) => ev.stopPropagation()}
                              >
                                {group.sites.length > 0 && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="craft-popover-item"
                                    onClick={() => {
                                      setOpenCardMenuId(null);
                                      void handleOpenAllLinks(group.sites, group.name);
                                    }}
                                  >
                                    Open all ({group.sites.length})
                                  </button>
                                )}
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="craft-popover-item"
                                  onClick={() => {
                                    setOpenCardMenuId(null);
                                    setEditingPinGroupId(group.id);
                                    setEditPinGroupName(group.name);
                                  }}
                                >
                                  Rename group
                                </button>
                                {groupIndex > 0 && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="craft-popover-item"
                                    onClick={() => {
                                      setOpenCardMenuId(null);
                                      onUpdatePinnedGroups(
                                        reorderPinnedGroup(pinnedGroups, group.id, -1)
                                      );
                                    }}
                                  >
                                    Move left
                                  </button>
                                )}
                                {groupIndex < partitionedPins.groups.length - 1 && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="craft-popover-item"
                                    onClick={() => {
                                      setOpenCardMenuId(null);
                                      onUpdatePinnedGroups(
                                        reorderPinnedGroup(pinnedGroups, group.id, 1)
                                      );
                                    }}
                                  >
                                    Move right
                                  </button>
                                )}
                                <div className="craft-popover-sep" />
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="craft-popover-item is-danger"
                                  onClick={() => handleDeletePinGroup(group.id, group.name)}
                                >
                                  Delete group
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="craft-pin-cluster-items">
                          {group.sites.length > 0 ? (
                            group.sites.map((site) => renderGroupedPinTile(site, 26))
                          ) : (
                            <div className="craft-pin-cluster-empty">Drop pins here</div>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {(partitionedPins.ungrouped.length > 0 || draggingPinId) && (
                    <div
                      className={`craft-pin-cluster craft-pin-cluster--ungrouped${
                        dragOverGroupKey === '__ungrouped__' ? ' is-drag-over' : ''
                      }`}
                      onDragOver={(ev) => {
                        if (!draggingPinId) return;
                        ev.preventDefault();
                        ev.dataTransfer.dropEffect = 'move';
                        if (dragOverGroupKey !== '__ungrouped__') {
                          setDragOverGroupKey('__ungrouped__');
                        }
                      }}
                      onDragLeave={(ev) => {
                        if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
                          setDragOverGroupKey((cur) => (cur === '__ungrouped__' ? null : cur));
                        }
                      }}
                      onDrop={(ev) => {
                        ev.preventDefault();
                        handleDropPinOnGroup(null);
                      }}
                    >
                      {partitionedPins.groups.length > 0 && (
                        <div className="craft-pin-cluster-head craft-pin-cluster-head--quiet">
                          <span className="craft-pin-cluster-title is-static">
                            {draggingPinId && partitionedPins.ungrouped.length === 0
                              ? 'Ungroup'
                              : 'Other'}
                          </span>
                        </div>
                      )}
                      <div className="craft-pin-cluster-items">
                        {partitionedPins.ungrouped.length > 0 ? (
                          partitionedPins.ungrouped.map((site) => renderGroupedPinTile(site, 26))
                        ) : (
                          <div className="craft-pin-cluster-empty">Drop to ungroup</div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            ) : (
              <div className="craft-pinned-shelf">
                {pinnedSites.map((site) => {
                  const safeHref = isSafeUrl(site.url) ? site.url : '#';
                  return (
                    <div key={site.id} className="craft-pinned-item">
                      <a
                        href={safeHref}
                        className="craft-pinned-link"
                        rel="noopener noreferrer"
                        title={site.url}
                        onClick={(ev) => {
                          if (!isSafeUrl(site.url)) ev.preventDefault();
                        }}
                      >
                        <span className="craft-pinned-tile">
                          <OriginalFavicon url={site.url} title={site.title} size={30} />
                        </span>
                        <span className="craft-pinned-label">{site.title}</span>
                      </a>
                      <div className="craft-pinned-actions">
                        <button
                          type="button"
                          className="craft-pinned-action-btn"
                          title={`Edit ${site.title}`}
                          aria-label={`Edit ${site.title}`}
                          onClick={(ev) => {
                            ev.preventDefault();
                            ev.stopPropagation();
                            handleStartEditLink(site);
                          }}
                        >
                          <EditIcon />
                        </button>
                        <button
                          type="button"
                          className="craft-pinned-action-btn"
                          title={`Unpin ${site.title}`}
                          aria-label={`Unpin ${site.title}`}
                          onClick={(ev) => {
                            ev.preventDefault();
                            ev.stopPropagation();
                            onTogglePinPage(site.id);
                          }}
                        >
                          <CloseIcon size={10} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <p className="craft-empty-hint">
              Nothing pinned yet. Hover over a page below and click Pin.
            </p>
          )}
        </section>
      )}

      {/* Section 2: Pages — Dedicated Unpinned Loose Sites (ZERO pinned duplicates, NEVER mixed with Folders) */}
      {showPagesSection && (
        <section className="craft-bm-section" aria-labelledby="bm-sec-pages">
          <CraftSectionHeader
            id="bm-sec-pages"
            title="Pages"
            count={unpinnedPages.length}
            rightAction={
              <button
                ref={(el) => {
                  navButtonRefs.current.set('pages', el);
                }}
                type="button"
                className={`craft-section-action${
                  sheet?.kind === 'pages' || (!isSheetOpen && selectedIndex === 0)
                    ? ' is-selected'
                    : ''
                }`}
                onClick={() => openSheetTarget({ kind: 'pages' })}
              >
                {unpinnedPages.length > VISIBLE_PAGES_LIMIT
                  ? `All pages (${unpinnedPages.length})`
                  : 'All pages'}
                <ChevronIcon className="craft-section-action-chevron" />
              </button>
            }
          />

          {visibleUnpinnedPages.length > 0 ? (
            <div className="craft-pages-grid">
              {visibleUnpinnedPages.map((site) => {
                const host = shortHost(site.url);
                const safeHref = isSafeUrl(site.url) ? site.url : '#';
                const menuKey = `page:${site.id}`;
                const isMenuOpen = openCardMenuId === menuKey;
                const isOnBar = site.onBookmarksBar;

                return (
                  <div
                    key={site.id}
                    className={`craft-page-card${isMenuOpen ? ' is-menu-open' : ''}`}
                  >
                    <a
                      href={safeHref}
                      className="craft-page-anchor"
                      rel="noopener noreferrer"
                      title={site.url}
                      onClick={(ev) => {
                        if (!isSafeUrl(site.url)) ev.preventDefault();
                      }}
                    >
                      <span className="craft-page-logo">
                        <OriginalFavicon url={site.url} title={site.title} size={18} />
                      </span>
                      <span className="craft-page-info">
                        <span className="craft-page-name">{site.title}</span>
                        {host && <span className="craft-page-domain">{host}</span>}
                      </span>
                    </a>

                    <div className="craft-page-hover-actions">
                      <button
                        type="button"
                        className="craft-card-icon-btn"
                        title="Pin to shelf"
                        aria-label={`Pin ${site.title}`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onTogglePinPage(site.id);
                        }}
                      >
                        <PinIcon />
                      </button>

                      <div className="craft-card-menu-anchor">
                        <button
                          type="button"
                          className="craft-card-more-btn"
                          title="Page options"
                          aria-label={`Options for ${site.title}`}
                          aria-haspopup="menu"
                          aria-expanded={isMenuOpen}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            setOpenMenu(null);
                            setOpenCardMenuId((prev) => (prev === menuKey ? null : menuKey));
                          }}
                        >
                          <MoreDotsIcon />
                        </button>

                        {isMenuOpen && (
                          <div
                            className="craft-popover craft-popover--card"
                            role="menu"
                            onClick={(ev) => ev.stopPropagation()}
                          >
                            <button
                              type="button"
                              role="menuitem"
                              className="craft-popover-item"
                              onClick={() => {
                                setOpenCardMenuId(null);
                                onTogglePinPage(site.id);
                              }}
                            >
                              Pin to shelf
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="craft-popover-item"
                              onClick={() => handleStartEditLink(site)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="craft-popover-item"
                              onClick={() => {
                                setOpenCardMenuId(null);
                                void handleTogglePageBarLocation(site);
                              }}
                            >
                              {isOnBar ? `Move off ${BROWSER_NAME} bar` : `Show on ${BROWSER_NAME} bar`}
                            </button>
                            {showBookmarkToTaskAction && (
                              <button
                                type="button"
                                role="menuitem"
                                className="craft-popover-item"
                                onClick={() => {
                                  setOpenCardMenuId(null);
                                  onSendBookmarkToTask(site);
                                }}
                              >
                                + Add as task
                              </button>
                            )}
                            <div className="craft-popover-sep" />
                            <button
                              type="button"
                              role="menuitem"
                              className="craft-popover-item is-danger"
                              onClick={() => void handleDeleteLink(site)}
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="craft-empty-hint">
              {q ? 'No unpinned pages match.' : 'All loose pages are pinned or empty.'}
            </p>
          )}
        </section>
      )}

      {/* Section 3: Folders — Craft macOS Tactile Rounded Folder Cards (exact user casing, ZERO On bar tags) */}
      {(!q || filteredFolders.length > 0) && (
        <section className="craft-bm-section" aria-labelledby="bm-sec-folders">
          <CraftSectionHeader
            id="bm-sec-folders"
            title="Folders"
            count={filteredFolders.length}
          />

          {filteredFolders.length === 0 ? (
            <p className="craft-empty-hint">No folders yet. Click New to add one.</p>
          ) : (
            <div className="craft-folders-grid">
              {filteredFolders.map((folder, idx) => {
                const navIdx = folderNavOffset + idx;
                const isSelected = !isSheetOpen && selectedIndex === navIdx;
                const isOpenInSheet = sheet?.kind === 'folder' && sheet.id === folder.id;
                const menuKey = `folder:${folder.id}`;
                const isMenuOpen = openCardMenuId === menuKey;
                const previewLinks = getFolderPreviewLinks(folder, 3);

                return (
                  <div
                    key={folder.id}
                    draggable
                    onDragStart={(ev) => {
                      ev.dataTransfer.effectAllowed = 'move';
                      ev.dataTransfer.setData('text/plain', `folder:${folder.id}`);
                      setDraggingFolderId(folder.id);
                      setOpenCardMenuId(null);
                    }}
                    onDragEnd={() => {
                      setDraggingFolderId(null);
                      setDragOverFolderId(null);
                    }}
                    onDragOver={(ev) => {
                      if (!draggingFolderId || draggingFolderId === folder.id) return;
                      ev.preventDefault();
                      ev.dataTransfer.dropEffect = 'move';
                      if (dragOverFolderId !== folder.id) {
                        setDragOverFolderId(folder.id);
                      }
                    }}
                    onDragLeave={(ev) => {
                      if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
                        setDragOverFolderId((cur) => (cur === folder.id ? null : cur));
                      }
                    }}
                    onDrop={(ev) => {
                      if (!draggingFolderId || draggingFolderId === folder.id) return;
                      ev.preventDefault();
                      void handleDropFolderOnFolder(folder);
                    }}
                    className={`craft-folder-card${
                      isSelected || isOpenInSheet ? ' is-selected' : ''
                    }${isMenuOpen ? ' is-menu-open' : ''}${
                      draggingFolderId === folder.id ? ' is-dragging-folder' : ''
                    }${dragOverFolderId === folder.id ? ' is-drop-target' : ''}`}
                  >
                    <button
                      ref={(el) => {
                        navButtonRefs.current.set(menuKey, el);
                      }}
                      type="button"
                      className="craft-folder-hit"
                      aria-current={isOpenInSheet ? 'true' : undefined}
                      onClick={() => openNavRow({ key: menuKey, kind: 'folder', folder })}
                    >
                      <span className="craft-folder-meta">
                        <span className="craft-folder-name">{folder.title}</span>
                        <span className="craft-folder-sub">{formatFolderSubtitle(folder)}</span>
                      </span>
                      {previewLinks.length > 0 && (
                        <span className="craft-folder-favs" aria-hidden="true">
                          {previewLinks.map((link) => (
                            <span key={link.id} className="craft-folder-fav-pip">
                              <OriginalFavicon url={link.url} title={link.title} size={13} />
                            </span>
                          ))}
                        </span>
                      )}
                    </button>

                    <div className="craft-card-menu-anchor">
                      <button
                        type="button"
                        className="craft-card-more-btn"
                        title="Folder options"
                        aria-label={`Options for ${folder.title}`}
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setOpenMenu(null);
                          setOpenCardMenuId((prev) => (prev === menuKey ? null : menuKey));
                        }}
                      >
                        <MoreDotsIcon />
                      </button>

                      {isMenuOpen && (
                        <div
                          className="craft-popover craft-popover--card"
                          role="menu"
                          onClick={(ev) => ev.stopPropagation()}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            className="craft-popover-item"
                            onClick={() => {
                              setOpenCardMenuId(null);
                              void handleOpenAllInFolder(folder);
                            }}
                          >
                            Open all in tabs
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="craft-popover-item"
                            onClick={() =>
                              openSheetTarget(
                                { kind: 'folder', id: folder.id },
                                { renameTitle: folder.title }
                              )
                            }
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="craft-popover-item"
                            onClick={() => {
                              setOpenCardMenuId(null);
                              void handleToggleFolderBarLocation(folder);
                            }}
                          >
                            {folder.onBookmarksBar
                              ? `Move off ${BROWSER_NAME} bar`
                              : `Show on ${BROWSER_NAME} bar`}
                          </button>
                          <div className="craft-popover-sep" />
                          <button
                            type="button"
                            role="menuitem"
                            className="craft-popover-item is-danger"
                            onClick={() =>
                              openSheetTarget(
                                { kind: 'folder', id: folder.id },
                                { confirmDelete: true }
                              )
                            }
                          >
                            Delete folder
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Deep Search Link Matches (only while filtering) */}
      {q && searchLinkMatches.length > 0 && (
        <section className="craft-bm-section" aria-labelledby="bm-sec-matches">
          <CraftSectionHeader
            id="bm-sec-matches"
            title="Matching links"
            count={searchLinkMatches.length}
          />
          <div className="craft-search-links-card">
            {searchLinkMatches.map(({ link, source }) => {
              const host = shortHost(link.url);
              const safeHref = isSafeUrl(link.url) ? link.url : '#';
              return (
                <a
                  key={`${source}-${link.id}`}
                  href={safeHref}
                  className="craft-search-link-row"
                  rel="noopener noreferrer"
                  title={link.url}
                  onClick={(ev) => {
                    if (!isSafeUrl(link.url)) ev.preventDefault();
                  }}
                >
                  <span className="craft-sheet-link-fav">
                    <OriginalFavicon url={link.url} title={link.title} size={20} />
                  </span>
                  <span className="craft-sheet-link-text">
                    <span className="craft-sheet-link-title">{link.title}</span>
                    {host && <span className="craft-sheet-link-host">{host}</span>}
                  </span>
                  <span className="craft-search-link-path">{source}</span>
                </a>
              );
            })}
          </div>
        </section>
      )}

      {q && !hasAnySearchResults && (
        <div className="craft-empty-search">No bookmarks or folders match “{query}”.</div>
      )}

      {/* CENTERED Translucent macOS Sheet Modal (NEVER a right drawer!) */}
      {isSheetOpen && (
        <div
          className="craft-modal-backdrop"
          onMouseDown={(ev) => {
            if (ev.target === ev.currentTarget) closeSheet();
          }}
        >
          <div
            ref={sheetPanelRef}
            tabIndex={-1}
            className="craft-sheet-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="craft-sheet-title"
            onClick={(ev) => ev.stopPropagation()}
          >
            {/* Sheet Header */}
            <header className="craft-sheet-header">
              <div className="craft-sheet-title-area">
                {sheet?.kind === 'folder' ? <FolderGlyph size="sm" /> : <PagesGlyph />}
                <div className="craft-sheet-title-stack">
                  {renamingInSheet && sheet?.kind === 'folder' ? (
                    <>
                      <h2 id="craft-sheet-title" className="sr-only">
                        Rename {activeFolder?.title}
                      </h2>
                      <form
                        className="craft-sheet-rename-form"
                        onSubmit={(ev) => {
                          ev.preventDefault();
                          void handleCommitRenameInSheet();
                        }}
                      >
                        <input
                          type="text"
                          className="craft-rename-input"
                          aria-label="Folder name"
                          value={renameDraft}
                          onChange={(ev) => setRenameDraft(ev.target.value)}
                          onKeyDown={(ev) => {
                            if (ev.key === 'Escape') {
                              ev.stopPropagation();
                              setRenamingInSheet(false);
                            }
                          }}
                          autoFocus
                        />
                        <button type="submit" className="mac-btn mac-btn--primary">
                          Save
                        </button>
                        <button
                          type="button"
                          className="mac-btn"
                          onClick={() => setRenamingInSheet(false)}
                        >
                          Cancel
                        </button>
                      </form>
                    </>
                  ) : (
                    <>
                      <h2 id="craft-sheet-title" className="craft-sheet-title">
                        {sheetTitle}
                      </h2>
                      <div className="craft-sheet-subtitle">{sheetSubtitle}</div>
                    </>
                  )}
                </div>
              </div>

              <div className="craft-sheet-toolbar">
                {sheet?.kind === 'folder' && activeFolder ? (
                  <button
                    type="button"
                    className="mac-btn"
                    onClick={() => void handleOpenAllInFolder(activeFolder)}
                  >
                    <ExternalOpenIcon />
                    <span>Open all</span>
                  </button>
                ) : (
                  sheetLinks.length > 0 && (
                    <button
                      type="button"
                      className="mac-btn"
                      onClick={() => void handleOpenAllPages()}
                    >
                      <ExternalOpenIcon />
                      <span>Open all</span>
                    </button>
                  )
                )}

                <button
                  type="button"
                  className="mac-btn mac-btn--primary"
                  onClick={() => {
                    setAddingInSheet((prev) => !prev);
                    setFormError(null);
                    setSheetMenuOpen(false);
                  }}
                >
                  <PlusIcon />
                  <span>Add link</span>
                </button>

                {sheet?.kind === 'folder' && activeFolder && (
                  <div className="craft-menu-anchor">
                    <button
                      type="button"
                      className={`craft-modal-icon-btn${sheetMenuOpen ? ' is-active' : ''}`}
                      aria-label="Folder options"
                      aria-haspopup="menu"
                      aria-expanded={sheetMenuOpen}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setSheetMenuOpen((prev) => !prev);
                      }}
                    >
                      <MoreDotsIcon />
                    </button>

                    {sheetMenuOpen && (
                      <div
                        className="craft-popover craft-popover--sheet"
                        role="menu"
                        onClick={(ev) => ev.stopPropagation()}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className="craft-popover-item"
                          onClick={() => {
                            setSheetMenuOpen(false);
                            setRenameDraft(activeFolder.title);
                            setRenamingInSheet(true);
                          }}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="craft-popover-item"
                          onClick={() => {
                            setSheetMenuOpen(false);
                            void handleToggleFolderBarLocation(activeFolder);
                          }}
                        >
                          {activeFolder.onBookmarksBar
                            ? `Remove from ${BROWSER_NAME} bar`
                            : `Show on ${BROWSER_NAME} bar`}
                        </button>
                        <div className="craft-popover-sep" />
                        <button
                          type="button"
                          role="menuitem"
                          className="craft-popover-item is-danger"
                          onClick={handleRequestDeleteActiveFolder}
                        >
                          Delete folder
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  className="craft-modal-icon-btn"
                  onClick={closeSheet}
                  aria-label="Close dialog"
                >
                  <CloseIcon />
                </button>
              </div>
            </header>

            {/* Folder Delete Confirmation Banner */}
            {confirmDeleteFolder && sheet?.kind === 'folder' && activeFolder && (
              <div className="craft-confirm-banner" role="alertdialog" aria-label="Confirm delete">
                <span className="craft-confirm-text">
                  Delete “{activeFolder.title}” and everything in it? This can’t be undone.
                  {Boolean(activeFolder.hiddenLinkCount) &&
                    ` It also holds ${activeFolder.hiddenLinkCount} link${
                      activeFolder.hiddenLinkCount === 1 ? '' : 's'
                    } Puncta doesn’t show, like bookmarklets and local files.`}
                </span>
                <div className="craft-confirm-actions">
                  <button
                    type="button"
                    className="mac-btn"
                    onClick={() => setConfirmDeleteFolder(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="mac-btn mac-btn--danger"
                    onClick={() => void handleConfirmDeleteActiveFolder()}
                  >
                    Delete
                  </button>
                </div>
              </div>
            )}

            {/* Inline + Add link Form inside Sheet */}
            {addingInSheet && (
              <form className="craft-sheet-add-form" onSubmit={handleAddLinkInSheet}>
                <div className="craft-sheet-add-fields">
                  <input
                    type="text"
                    className="craft-input"
                    placeholder="Title (optional)"
                    aria-label="Link title"
                    value={sheetLinkTitle}
                    onChange={(ev) => setSheetLinkTitle(ev.target.value)}
                    autoFocus
                  />
                  <input
                    type="text"
                    className="craft-input"
                    placeholder="https://example.com"
                    aria-label="Link URL"
                    value={sheetLinkUrl}
                    onChange={(ev) => setSheetLinkUrl(ev.target.value)}
                  />
                  <button type="submit" className="mac-btn mac-btn--primary">
                    Save
                  </button>
                  <button
                    type="button"
                    className="mac-btn"
                    onClick={() => {
                      setAddingInSheet(false);
                      setFormError(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
                {sheet?.kind === 'pages' && (
                  <label className="craft-checkbox-row">
                    <input
                      type="checkbox"
                      checked={sheetPageOnBar}
                      onChange={(ev) => setSheetPageOnBar(ev.target.checked)}
                    />
                    <span>Show on {BROWSER_NAME} bookmarks bar</span>
                  </label>
                )}
                {formError && (
                  <div className="craft-form-error" role="alert">
                    {formError}
                  </div>
                )}
              </form>
            )}

            {/* Sheet Scrollable Body */}
            <div className="craft-sheet-body">
              {sheetLinks.length === 0 &&
                (sheet?.kind !== 'folder' || (activeFolder?.subfolders.length ?? 0) === 0) && (
                  <p className="craft-sheet-empty">
                    Empty for now. Click Add link to save one here.
                  </p>
                )}

              {sheetLinks.length > 0 && (
                <ul className="craft-sheet-link-list">
                  {sheetLinks.map((link, idx) => {
                    const host = shortHost(link.url);
                    const safeHref = isSafeUrl(link.url) ? link.url : '#';
                    const isPinned = pinnedSet.has(link.id);
                    const isOnBar = link.onBookmarksBar;
                    const isKbSelected = sheetLinkIndex === idx;

                    return (
                      <li
                        key={link.id}
                        className={`craft-sheet-link-row${isKbSelected ? ' is-kb-selected' : ''}`}
                      >
                        <a
                          ref={(el) => {
                            sheetLinkRefs.current.set(link.id, el);
                          }}
                          href={safeHref}
                          className="craft-sheet-link-anchor"
                          rel="noopener noreferrer"
                          title={link.url}
                          onClick={(ev) => {
                            if (!isSafeUrl(link.url)) ev.preventDefault();
                          }}
                        >
                          <span className="craft-sheet-link-fav">
                            <OriginalFavicon url={link.url} title={link.title} size={24} />
                          </span>
                          <span className="craft-sheet-link-text">
                            <span className="craft-sheet-link-title">{link.title}</span>
                            {host && <span className="craft-sheet-link-host">{host}</span>}
                          </span>
                        </a>

                        <div className="craft-sheet-link-actions">
                          {sheet?.kind === 'pages' && (
                            <>
                              <button
                                type="button"
                                className={`craft-row-action${isPinned ? ' is-on' : ''}`}
                                title={isPinned ? 'Unpin from Pinned' : 'Pin to Pinned shelf'}
                                aria-label={
                                  isPinned ? `Unpin ${link.title}` : `Pin ${link.title}`
                                }
                                onClick={() => onTogglePinPage(link.id)}
                              >
                                {isPinned ? 'Unpin' : 'Pin'}
                              </button>
                              <button
                                type="button"
                                className="craft-row-action"
                                title={
                                  isOnBar
                                    ? `Move off ${BROWSER_NAME} top bar (keep in Puncta)`
                                    : `Show on ${BROWSER_NAME} top bar`
                                }
                                aria-label={
                                  isOnBar
                                    ? `Move ${link.title} off ${BROWSER_NAME} bar`
                                    : `Show ${link.title} on ${BROWSER_NAME} bar`
                                }
                                onClick={() => void handleTogglePageBarLocation(link)}
                              >
                                {isOnBar ? 'Move off bar' : 'Show on bar'}
                              </button>
                            </>
                          )}
                          {showBookmarkToTaskAction && (
                            <button
                              type="button"
                              className="craft-row-action"
                              title="Add as task to active note"
                              aria-label={`Add ${link.title} as task`}
                              onClick={() => onSendBookmarkToTask(link)}
                            >
                              + Task
                            </button>
                          )}
                          <button
                            type="button"
                            className="craft-row-action"
                            title="Edit link"
                            aria-label={`Edit ${link.title}`}
                            onClick={() => handleStartEditLink(link)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="craft-row-action is-danger"
                            title="Delete link"
                            aria-label={`Delete ${link.title}`}
                            onClick={() => void handleDeleteLink(link)}
                          >
                            Delete
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {sheet?.kind === 'folder' && activeFolder && activeFolder.subfolders.length > 0 && (
                <div className="craft-subfolders-wrap">
                  {activeFolder.subfolders.map((sub) => (
                    <SubfolderBlock
                      key={sub.id}
                      subfolder={sub}
                      query={query}
                      showBookmarkToTaskAction={showBookmarkToTaskAction}
                      onSendBookmarkToTask={onSendBookmarkToTask}
                      onStartEditLink={handleStartEditLink}
                      onDeleteLink={(l) => void handleDeleteLink(l)}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Quiet Sheet Footer */}
            <footer className="craft-sheet-footer">
              <span>
                {totalSheetItemCount} {totalSheetItemCount === 1 ? 'item' : 'items'} · Esc to close
              </span>
            </footer>
          </div>
        </div>
      )}

      {/* Clean Edit Bookmark Modal (keeps .modal-card for unified dialog styling) */}
      {editingLink && (
        <div
          className="modal-backdrop"
          onMouseDown={(ev) => {
            if (ev.target === ev.currentTarget) setEditingLink(null);
          }}
        >
          <form
            className="modal-card bm-edit-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bm-edit-modal-title"
            onSubmit={handleSaveEditLink}
          >
            <div className="modal-header">
              <h2 id="bm-edit-modal-title">Edit bookmark</h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setEditingLink(null)}
                aria-label="Close"
              >
                <CloseIcon />
              </button>
            </div>
            <div className="bm-modal-body">
              <div className="bm-field-group">
                <label className="bm-field-label" htmlFor="bm-edit-title">
                  Title
                </label>
                <input
                  id="bm-edit-title"
                  type="text"
                  className="craft-input"
                  value={editTitle}
                  onChange={(ev) => setEditTitle(ev.target.value)}
                  placeholder="e.g. GitHub"
                  autoFocus
                />
              </div>

              <div className="bm-field-group">
                <label className="bm-field-label" htmlFor="bm-edit-url">
                  URL
                </label>
                <input
                  id="bm-edit-url"
                  type="text"
                  className="craft-input"
                  value={editUrl}
                  onChange={(ev) => setEditUrl(ev.target.value)}
                />
              </div>

              {editingIsLoosePage && (
                <label className="craft-checkbox-row">
                  <input
                    type="checkbox"
                    checked={editOnBar}
                    onChange={(ev) => setEditOnBar(ev.target.checked)}
                  />
                  <span>Show on {BROWSER_NAME} bookmarks bar</span>
                </label>
              )}

              {formError && (
                <div className="craft-form-error" role="alert">
                  {formError}
                </div>
              )}

              <div className="bm-modal-footer">
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => setEditingLink(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Save
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Undo Delete HUD Toast */}
      {undoToast && (
        <div className="bm-undo-toast" role="status" aria-live="polite">
          <span>Removed “{undoToast.snapshot.title}”</span>
          <button type="button" className="bm-undo-btn" onClick={() => void handleUndoDelete()}>
            Undo
          </button>
        </div>
      )}
    </main>
  );
};
