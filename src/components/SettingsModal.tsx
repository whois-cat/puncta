import React, { useEffect, useRef, useState } from 'react';
import {
  ACCENT_PRESETS,
  type AccentValue,
  type CanvasTone,
  type DefaultViewMode,
  type EditorFontSize,
  type NoteMeta,
  type PinnedGroupsStyle,
  type SyncStatus,
  type ThemeMode,
} from '../types';
import { isAccentPreset, isValidHexColor } from '../utils/urlGuard';
import {
  hasNotificationsPermission,
  loadPomodoroState,
  requestNotificationsPermissionDetailed,
  savePomodoroState,
  subscribePomodoroChanges,
  type PomodoroState,
} from '../pomodoro/pomodoroEngine';
import {
  clearSavedVaultFolder,
  getSavedVaultFolderName,
  isFolderSyncSupported,
  pickAndExportToFolder,
  syncToSavedFolder,
} from '../storage/folderSync';

interface SettingsModalProps {
  isOpen: boolean;
  theme: ThemeMode;
  canvasTone: CanvasTone;
  fontSize: EditorFontSize;
  accent: AccentValue;
  defaultView: DefaultViewMode;
  hoverSwitchTabs: boolean;
  zenShowQuoteFallback: boolean;
  showBookmarkToTaskAction: boolean;
  enablePinnedGroups: boolean;
  pinnedGroupsStyle: PinnedGroupsStyle;
  hasPinnedGroups: boolean;
  localOnly: boolean;
  activeNote: NoteMeta | undefined;
  allNotes: NoteMeta[];
  allContents: Record<string, string>;
  syncStatus: SyncStatus;
  onClose: () => void;
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeCanvasTone: (tone: CanvasTone) => void;
  onChangeFontSize: (size: EditorFontSize) => void;
  onChangeAccent: (accent: AccentValue) => void;
  onChangeDefaultView: (view: DefaultViewMode) => void;
  onToggleHoverSwitchTabs: (enabled: boolean) => void;
  onToggleQuoteFallback: (enabled: boolean) => void;
  onToggleBookmarkToTask: (enabled: boolean) => void;
  onTogglePinnedGroups: (enabled: boolean) => void;
  onChangePinnedGroupsStyle: (style: PinnedGroupsStyle) => void;
  onClearPinnedGroups: () => void;
  onToggleLocalOnly: (enabled: boolean) => void;
  onToggleDailyReset: (noteId: string, enabled: boolean) => void;
  onManualResetChecks: (noteId: string) => void;
  onCopyActiveMarkdown: () => void;
  onExportActiveMarkdown: () => void;
  onExportAllMarkdown: () => void;
  onImportMarkdown: (content: string) => void;
  onExportFullBackup: () => void;
  onImportFullBackup: (rawJson: string) => string | null;
  onNotify: (msg: string) => void;
}

const MAX_MD_IMPORT_BYTES = 512_000;
const WARN_SYNC_IMPORT_BYTES = 90_000;
const MAX_JSON_IMPORT_BYTES = 2_000_000;

const THEMES: ReadonlyArray<{ id: ThemeMode; label: string }> = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

const CANVAS_TONES: ReadonlyArray<{ id: CanvasTone; label: string }> = [
  { id: 'crisp', label: 'Ceramic gray' },
  { id: 'soft', label: 'Pure white' },
];

const FONT_SIZES: ReadonlyArray<{ id: EditorFontSize; label: string }> = [
  { id: 'sm', label: 'S' },
  { id: 'md', label: 'M' },
  { id: 'lg', label: 'L' },
  { id: 'xl', label: 'XL' },
];

const DEFAULT_VIEWS: ReadonlyArray<{ id: DefaultViewMode; label: string }> = [
  { id: 'notes', label: 'Notes' },
  { id: 'bookmarks', label: 'Bookmarks' },
  { id: 'last', label: 'Last used' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  theme,
  canvasTone,
  fontSize,
  accent,
  defaultView,
  hoverSwitchTabs,
  zenShowQuoteFallback,
  showBookmarkToTaskAction,
  enablePinnedGroups,
  pinnedGroupsStyle,
  hasPinnedGroups,
  localOnly,
  activeNote,
  allNotes,
  allContents,
  syncStatus,
  onClose,
  onChangeTheme,
  onChangeCanvasTone,
  onChangeFontSize,
  onChangeAccent,
  onChangeDefaultView,
  onToggleHoverSwitchTabs,
  onToggleQuoteFallback,
  onToggleBookmarkToTask,
  onTogglePinnedGroups,
  onChangePinnedGroupsStyle,
  onClearPinnedGroups,
  onToggleLocalOnly,
  onToggleDailyReset,
  onManualResetChecks,
  onCopyActiveMarkdown,
  onExportActiveMarkdown,
  onExportAllMarkdown,
  onImportMarkdown,
  onExportFullBackup,
  onImportFullBackup,
  onNotify,
}) => {
  const mdFileInputRef = useRef<HTMLInputElement>(null);
  const jsonFileInputRef = useRef<HTMLInputElement>(null);
  const colorInputRef = useRef<HTMLInputElement>(null);

  const [importError, setImportError] = useState<string | null>(null);
  const [importWarning, setImportWarning] = useState<string | null>(null);

  const [pomo, setPomo] = useState<PomodoroState | null>(null);
  const [notifPermGranted, setNotifPermGranted] = useState(false);
  const [notifHint, setNotifHint] = useState<string | null>(null);
  const [notifRequesting, setNotifRequesting] = useState(false);
  const [vaultFolderName, setVaultFolderName] = useState<string | null>(null);
  const [vaultSyncing, setVaultSyncing] = useState(false);
  const pomoRef = useRef<PomodoroState | null>(null);
  pomoRef.current = pomo;
  const isRequestingRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    setImportError(null);
    setImportWarning(null);
    setNotifHint(null);

    let active = true;
    if (isFolderSyncSupported()) {
      void getSavedVaultFolderName().then((name) => {
        if (active) setVaultFolderName(name);
      });
    }
    void Promise.all([loadPomodoroState(), hasNotificationsPermission()]).then(
      ([loaded, granted]) => {
        if (!active) return;
        pomoRef.current = loaded;
        setPomo(loaded);
        setNotifPermGranted(granted);
      }
    );

    const unsubscribe = subscribePomodoroChanges((updated) => {
      if (!active) return;
      pomoRef.current = updated;
      setPomo(updated);
      if (updated.notificationsEnabled) {
        void hasNotificationsPermission().then((granted) => {
          if (active) setNotifPermGranted(granted);
        });
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [isOpen]);

  const handleTogglePomoAlerts = async (wantEnabled: boolean) => {
    if (isRequestingRef.current) return;
    const current = pomoRef.current;
    if (!current) return;

    if (!wantEnabled) {
      setNotifHint(null);
      const next: PomodoroState = { ...current, notificationsEnabled: false };
      pomoRef.current = next;
      setPomo(next);
      await savePomodoroState(next);
      return;
    }

    isRequestingRef.current = true;
    setNotifRequesting(true);
    setNotifHint(null);

    try {
      let granted = await hasNotificationsPermission();
      if (!granted) {
        const res = await requestNotificationsPermissionDetailed();
        granted = res.granted;
        if (!granted) {
          setNotifPermGranted(false);
          if (res.denied) {
            setNotifHint(
              'Notifications were denied. Enable alerts for Chrome in browser or system settings to use timer notifications.'
            );
          } else if (res.error) {
            setNotifHint(`Could not enable notifications: ${res.error}`);
          } else {
            setNotifHint('Notification permission was not granted.');
          }
          const latest = pomoRef.current;
          if (latest?.notificationsEnabled) {
            const disabled: PomodoroState = { ...latest, notificationsEnabled: false };
            pomoRef.current = disabled;
            setPomo(disabled);
            await savePomodoroState(disabled);
          }
          return;
        }
      }

      setNotifPermGranted(true);
      const latest = pomoRef.current ?? current;
      const next: PomodoroState = { ...latest, notificationsEnabled: true };
      pomoRef.current = next;
      setPomo(next);
      await savePomodoroState(next);
    } finally {
      isRequestingRef.current = false;
      setNotifRequesting(false);
    }
  };

  if (!isOpen) return null;

  const isCustomAccent = !isAccentPreset(accent) && isValidHexColor(accent);
  const customHex = isCustomAccent ? accent : '#E5B324';
  const usedKb = (syncStatus.bytesUsed / 1024).toFixed(1);
  const quotaKb = Math.round(syncStatus.quotaBytes / 1024);
  const pct = Math.min(100, Math.round((syncStatus.bytesUsed / syncStatus.quotaBytes) * 100));
  const isLocalOnlyStatus = syncStatus.state === 'local-only';

  const handleMdFileChange = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;

    setImportError(null);
    setImportWarning(null);

    if (file.size > MAX_MD_IMPORT_BYTES) {
      const sizeKb = Math.round(file.size / 1024);
      setImportError(
        `File is too large (${sizeKb} KB). Maximum Markdown import size is 512 KB.`
      );
      return;
    }

    const isLargeForSync = file.size > WARN_SYNC_IMPORT_BYTES && !localOnly;
    const sizeKb = Math.round(file.size / 1024);

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportMarkdown(reader.result);
        if (isLargeForSync) {
          const warnMsg = `Imported (${sizeKb} KB) — exceeds 90 KB; large notes may stay local-only when Chrome Sync hits 100 KB.`;
          setImportWarning(warnMsg);
          onNotify(warnMsg);
        }
      }
    };
    reader.onerror = () => {
      setImportError('Could not read the selected Markdown file.');
    };
    reader.readAsText(file);
  };

  const handleJsonFileChange = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;

    setImportError(null);
    setImportWarning(null);

    if (file.size > MAX_JSON_IMPORT_BYTES) {
      setImportError('Backup file is too large (maximum 2 MB).');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const err = onImportFullBackup(reader.result);
        if (err) {
          setImportError(err);
        }
      }
    };
    reader.onerror = () => {
      setImportError('Could not read the selected backup file.');
    };
    reader.readAsText(file);
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        <div className="modal-header">
          <h2 id="settings-title">Settings</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div className="settings-section">
          <div className="settings-label">Theme &amp; background</div>
          <div className="segmented-control" role="radiogroup" aria-label="Theme">
            {THEMES.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={theme === item.id}
                className={`segmented-btn${theme === item.id ? ' is-active' : ''}`}
                onClick={() => onChangeTheme(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="settings-subrow">
            <div
              className="segmented-control segmented-control--2"
              role="radiogroup"
              aria-label="Background tone"
            >
              {CANVAS_TONES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={canvasTone === item.id}
                  className={`segmented-btn${canvasTone === item.id ? ' is-active' : ''}`}
                  onClick={() => onChangeCanvasTone(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div
              className="segmented-control segmented-control--4"
              role="radiogroup"
              aria-label="Text size"
            >
              {FONT_SIZES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={fontSize === item.id}
                  className={`segmented-btn${fontSize === item.id ? ' is-active' : ''}`}
                  onClick={() => onChangeFontSize(item.id)}
                  title={`Text size ${item.label}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-label">New tab starts on</div>
          <div className="segmented-control" role="radiogroup" aria-label="Default new tab view">
            {DEFAULT_VIEWS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={defaultView === item.id}
                className={`segmented-btn${defaultView === item.id ? ' is-active' : ''}`}
                onClick={() => onChangeDefaultView(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-label">Accent color</div>
          <div className="accent-swatch-row" role="radiogroup" aria-label="Accent color">
            {ACCENT_PRESETS.map((preset) => {
              const isSelected = accent === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  aria-label={preset.label}
                  title={preset.label}
                  className={`accent-swatch${isSelected ? ' is-selected' : ''}`}
                  style={{
                    ['--swatch-light' as string]: preset.light,
                    ['--swatch-dark' as string]: preset.dark,
                  }}
                  onClick={() => onChangeAccent(preset.id)}
                />
              );
            })}

            <button
              type="button"
              role="radio"
              aria-checked={isCustomAccent}
              aria-label="Custom accent color"
              title={isCustomAccent ? `Custom (${customHex})` : 'Pick custom color'}
              className={`accent-swatch accent-swatch--custom${isCustomAccent ? ' is-selected' : ''}`}
              style={isCustomAccent ? { background: customHex } : undefined}
              onClick={() => colorInputRef.current?.click()}
            >
              {!isCustomAccent && '+'}
            </button>

            <input
              ref={colorInputRef}
              type="color"
              className="visually-hidden"
              value={customHex}
              aria-label="Custom hex color picker"
              onChange={(ev) => {
                const val = ev.target.value;
                if (isValidHexColor(val)) {
                  onChangeAccent(val);
                }
              }}
            />
          </div>
        </div>

        {activeNote && (
          <div className="settings-section">
            <div className="settings-label">Sheet: {activeNote.title}</div>
            <label className="settings-toggle-row">
              <span>
                <strong>Daily reset</strong>
                <small>Uncheck completed tasks automatically each morning</small>
              </span>
              <input
                type="checkbox"
                checked={activeNote.dailyReset}
                onChange={(ev) => onToggleDailyReset(activeNote.id, ev.target.checked)}
              />
            </label>
            <div className="settings-actions-row">
              <button
                type="button"
                className="subtle-btn"
                onClick={() => onManualResetChecks(activeNote.id)}
              >
                Reset checkboxes now
              </button>
            </div>
          </div>
        )}

        <div className="settings-section">
          <div className="settings-label">Optional tools</div>
          <label className="settings-toggle-row">
            <span>
              <strong>Switch tabs on hover</strong>
              <small>Glide across Notes, Bookmarks, and sheets without clicking</small>
            </span>
            <input
              type="checkbox"
              checked={hoverSwitchTabs}
              onChange={(ev) => onToggleHoverSwitchTabs(ev.target.checked)}
            />
          </label>
          <label className="settings-toggle-row settings-toggle-row--spaced">
            <span>
              <strong>Offline calm quote</strong>
              <small>Show a quiet quote on the Hide all screen</small>
            </span>
            <input
              type="checkbox"
              checked={zenShowQuoteFallback}
              onChange={(ev) => onToggleQuoteFallback(ev.target.checked)}
            />
          </label>
          <label className="settings-toggle-row settings-toggle-row--spaced">
            <span>
              <strong>Group pinned links</strong>
              <small>Organize pinned bookmarks into compact dock clusters (AI, Mail, Shop…)</small>
            </span>
            <input
              type="checkbox"
              checked={enablePinnedGroups}
              onChange={(ev) => onTogglePinnedGroups(ev.target.checked)}
            />
          </label>
          {enablePinnedGroups && (
            <div className="settings-sub-row">
              <span className="settings-sub-label">Layout</span>
              <div
                className="segmented-control segmented-control--3"
                role="radiogroup"
                aria-label="Pinned groups layout"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={pinnedGroupsStyle === 'rail'}
                  className={`segmented-btn${pinnedGroupsStyle === 'rail' ? ' is-active' : ''}`}
                  onClick={() => onChangePinnedGroupsStyle('rail')}
                >
                  Side rail
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={pinnedGroupsStyle === 'pods'}
                  className={`segmented-btn${pinnedGroupsStyle === 'pods' ? ' is-active' : ''}`}
                  onClick={() => onChangePinnedGroupsStyle('pods')}
                >
                  Pods
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={pinnedGroupsStyle === 'dock'}
                  className={`segmented-btn${pinnedGroupsStyle === 'dock' ? ' is-active' : ''}`}
                  onClick={() => onChangePinnedGroupsStyle('dock')}
                >
                  Dock
                </button>
              </div>
              {hasPinnedGroups && (
                <button
                  type="button"
                  className="subtle-btn settings-sub-reset"
                  onClick={onClearPinnedGroups}
                  title="Remove all group assignments and return pinned links to ungrouped"
                >
                  Reset groups
                </button>
              )}
            </div>
          )}
          <label className="settings-toggle-row settings-toggle-row--spaced">
            <span>
              <strong>Send bookmarks to tasks</strong>
              <small>Show a quick button on pages &amp; bookmarks to add them as tasks</small>
            </span>
            <input
              type="checkbox"
              checked={showBookmarkToTaskAction}
              onChange={(ev) => onToggleBookmarkToTask(ev.target.checked)}
            />
          </label>
          <label className="settings-toggle-row settings-toggle-row--spaced">
            <span>
              <strong>Pomodoro system alerts</strong>
              <small>Show a Chrome notification when a focus or break timer finishes</small>
            </span>
            <input
              type="checkbox"
              checked={Boolean(pomo?.notificationsEnabled && notifPermGranted)}
              disabled={!pomo || notifRequesting}
              onChange={(ev) => void handleTogglePomoAlerts(ev.target.checked)}
            />
          </label>
          {notifHint && (
            <div className="settings-feedback is-error" role="status">
              {notifHint}
            </div>
          )}
        </div>

        <div className="settings-section">
          <div className="settings-label">Data &amp; Markdown</div>
          <div className="settings-actions-row">
            <button type="button" className="subtle-btn" onClick={onCopyActiveMarkdown}>
              Copy active .md
            </button>
            <button type="button" className="subtle-btn" onClick={onExportActiveMarkdown}>
              Export active .md
            </button>
            <button type="button" className="subtle-btn" onClick={onExportAllMarkdown}>
              Export all (.md)
            </button>
            <button
              type="button"
              className="subtle-btn"
              onClick={() => mdFileInputRef.current?.click()}
            >
              Import .md
            </button>
            <button type="button" className="subtle-btn" onClick={onExportFullBackup}>
              Export backup (.json)
            </button>
            <button
              type="button"
              className="subtle-btn"
              onClick={() => jsonFileInputRef.current?.click()}
            >
              Import backup (.json)
            </button>
            <input
              ref={mdFileInputRef}
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              className="visually-hidden"
              onChange={handleMdFileChange}
            />
            <input
              ref={jsonFileInputRef}
              type="file"
              accept=".json,application/json"
              className="visually-hidden"
              onChange={handleJsonFileChange}
            />
          </div>
          {isFolderSyncSupported() && (
            <div className="settings-actions-row" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="subtle-btn"
                disabled={vaultSyncing}
                onClick={() => {
                  setVaultSyncing(true);
                  setImportError(null);
                  const action = vaultFolderName
                    ? syncToSavedFolder(allNotes, allContents)
                    : pickAndExportToFolder(allNotes, allContents);
                  void action
                    .then((res) => {
                      if (!res) return;
                      setVaultFolderName(res.folderName);
                      onNotify(`Saved ${res.count} .md sheets to "${res.folderName}"`);
                    })
                    .catch((err) => {
                      const msg = err instanceof Error ? err.message : 'Could not write to folder.';
                      setImportError(msg);
                    })
                    .finally(() => setVaultSyncing(false));
                }}
                title="Write one .md file per sheet directly into an Obsidian vault or local folder (never deletes existing files)"
              >
                {vaultSyncing
                  ? 'Saving…'
                  : vaultFolderName
                    ? `Save to "${vaultFolderName}"`
                    : 'Save to Obsidian / folder'}
              </button>
              {vaultFolderName && (
                <>
                  <button
                    type="button"
                    className="subtle-btn"
                    disabled={vaultSyncing}
                    onClick={() => {
                      setVaultSyncing(true);
                      setImportError(null);
                      void pickAndExportToFolder(allNotes, allContents)
                        .then((res) => {
                          if (!res) return;
                          setVaultFolderName(res.folderName);
                          onNotify(`Saved ${res.count} .md sheets to "${res.folderName}"`);
                        })
                        .catch((err) => {
                          const msg =
                            err instanceof Error ? err.message : 'Could not write to folder.';
                          setImportError(msg);
                        })
                        .finally(() => setVaultSyncing(false));
                    }}
                  >
                    Change folder
                  </button>
                  <button
                    type="button"
                    className="subtle-btn"
                    disabled={vaultSyncing}
                    onClick={() => {
                      void clearSavedVaultFolder().then(() => {
                        setVaultFolderName(null);
                        onNotify('Disconnected local folder');
                      });
                    }}
                  >
                    Disconnect
                  </button>
                </>
              )}
            </div>
          )}
          {importError && (
            <div className="settings-feedback is-error" role="alert">
              {importError}
            </div>
          )}
          {importWarning && (
            <div className="settings-feedback is-warn" role="status">
              {importWarning}
            </div>
          )}
        </div>

        <div className="settings-section settings-sync-box">
          <div className="settings-label">Storage &amp; sync</div>
          <label className="settings-toggle-row">
            <span>
              <strong>Local-only storage</strong>
              <small>
                Chrome Sync stores notes in your Google account unless Local-only is enabled
              </small>
            </span>
            <input
              type="checkbox"
              checked={localOnly}
              onChange={(ev) => onToggleLocalOnly(ev.target.checked)}
            />
          </label>

          <div className="settings-sync-head">
            <span>{localOnly ? 'Local storage' : 'Chrome Sync storage'}</span>
            <span>
              {isLocalOnlyStatus
                ? 'Local only'
                : `${usedKb} / ${quotaKb} KB (${pct}%)`}
            </span>
          </div>
          {!localOnly && (
            <div className="sync-meter" aria-hidden="true">
              <div
                className={`sync-meter-fill${
                  syncStatus.state === 'quota-warning' || isLocalOnlyStatus ? ' is-warn' : ''
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          )}
          {syncStatus.message && <div className="settings-sync-note">{syncStatus.message}</div>}
        </div>
      </div>
    </div>
  );
};
