import React, { useEffect, useRef, useState } from 'react';
import {
  ACCENT_PRESETS,
  type AccentValue,
  type CanvasTone,
  type DayStartHour,
  type DefaultViewMode,
  type EditorFontSize,
  type NoteMeta,
  type PinnedGroupsStyle,
  type SyncStatus,
  type ThemeMode,
} from '../types';
import { isAccentPreset, isValidHexColor } from '../utils/urlGuard';
import { useModalFocus } from '../utils/useModalFocus';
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
import { BROWSER_NAME, SYNC_NAME } from '../utils/browser';

interface SettingsModalProps {
  isOpen: boolean;
  theme: ThemeMode;
  canvasTone: CanvasTone;
  fontSize: EditorFontSize;
  accent: AccentValue;
  defaultView: DefaultViewMode;
  dayStartHour: DayStartHour;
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
  onChangeDayStartHour: (hour: DayStartHour) => void;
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
  onImportMarkdown: (content: string) => boolean;
  onExportFullBackup: () => void;
  onImportFullBackup: (rawJson: string) => string | null;
  onNotify: (msg: string) => void;
}

type SettingsTab = 'appearance' | 'behavior' | 'bookmarks' | 'data';

const MAX_MD_IMPORT_BYTES = 512_000;
const WARN_SYNC_IMPORT_BYTES = 90_000;
const MAX_JSON_IMPORT_BYTES = 2_000_000;

const TABS: ReadonlyArray<{ id: SettingsTab; label: string }> = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'behavior', label: 'Behavior' },
  { id: 'bookmarks', label: 'Bookmarks' },
  { id: 'data', label: 'Data' },
];

const THEMES: ReadonlyArray<{ id: ThemeMode; label: string }> = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

const CANVAS_TONES: ReadonlyArray<{ id: CanvasTone; label: string }> = [
  { id: 'crisp', label: 'Ceramic' },
  { id: 'soft', label: 'White' },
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
  { id: 'last', label: 'Last' },
];

const DAY_START_HOURS: ReadonlyArray<{ id: DayStartHour; label: string }> = [
  { id: 0, label: '00:00' },
  { id: 3, label: '03:00' },
  { id: 4, label: '04:00' },
  { id: 5, label: '05:00' },
];

const PIN_LAYOUTS: ReadonlyArray<{ id: PinnedGroupsStyle; label: string }> = [
  { id: 'rail', label: 'Side rail' },
  { id: 'pods', label: 'Pods' },
  { id: 'dock', label: 'Dock' },
];

const ToggleSwitch: React.FC<{
  checked: boolean;
  disabled?: boolean;
  ariaLabel: string;
  onChange: (checked: boolean) => void;
}> = ({ checked, disabled, ariaLabel, onChange }) => (
  <label className="settings-switch">
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(ev) => onChange(ev.target.checked)}
    />
    <span className="settings-switch-slider" aria-hidden="true" />
  </label>
);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  theme,
  canvasTone,
  fontSize,
  accent,
  defaultView,
  dayStartHour,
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
  onChangeDayStartHour,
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
  const cardRef = useModalFocus<HTMLDivElement>();
  const mdFileInputRef = useRef<HTMLInputElement>(null);
  const jsonFileInputRef = useRef<HTMLInputElement>(null);
  const colorInputRef = useRef<HTMLInputElement>(null);

  const [activeTab, setActiveTab] = useState<SettingsTab>('appearance');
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
      // Ask first, with nothing awaited before it: Firefox only allows this right inside the click.
      // When the permission is already there, the browser says yes without a prompt.
      const res = await requestNotificationsPermissionDetailed();
      if (!res.granted) {
        if (!(await hasNotificationsPermission())) {
          setNotifPermGranted(false);
          if (res.denied) {
            setNotifHint(
              `Notifications were denied. Enable alerts for ${BROWSER_NAME} in browser or system settings.`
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
  const customHex = isCustomAccent ? accent : '#F5C518';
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
      setImportError(`File is too large (${sizeKb} KB). Maximum Markdown import size is 512 KB.`);
      return;
    }

    const isLargeForSync = file.size > WARN_SYNC_IMPORT_BYTES && !localOnly;
    const sizeKb = Math.round(file.size / 1024);

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const imported = onImportMarkdown(reader.result);
        if (imported && isLargeForSync) {
          const warnMsg = `Imported ${sizeKb} KB. ${SYNC_NAME} holds 100 KB, so large notes may stay on this device.`;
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
      const sizeKb = Math.round(file.size / 1024);
      setImportError(`Backup file is too large (${sizeKb} KB). Maximum JSON backup size is 2 MB.`);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const err = onImportFullBackup(reader.result);
        if (err) setImportError(err);
      }
    };
    reader.onerror = () => {
      setImportError('Could not read the selected backup file.');
    };
    reader.readAsText(file);
  };

  const runVaultExport = (picker: boolean) => {
    setVaultSyncing(true);
    setImportError(null);
    const action =
      picker || !vaultFolderName
        ? pickAndExportToFolder(allNotes, allContents)
        : syncToSavedFolder(allNotes, allContents);
    void action
      .then((res) => {
        if (!res) return;
        setVaultFolderName(res.folderName);
        onNotify(
          res.keptFiles.length > 0
            ? `Saved to "${res.folderName}". Left untouched: ${res.keptFiles.join(', ')}`
            : `Saved ${res.count} .md sheets to "${res.folderName}"`
        );
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : 'Could not write to folder.';
        setImportError(msg);
      })
      .finally(() => setVaultSyncing(false));
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Puncta Settings"
      onMouseDown={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div ref={cardRef} tabIndex={-1} className="modal-card settings-modal settings-modal--craft">
        <div className="settings-craft-header">
          <div className="settings-craft-brand">
            <span className="settings-brand-dot" aria-hidden="true" />
            <h2>Settings</h2>
          </div>
          <button
            type="button"
            className="icon-close-btn"
            onClick={onClose}
            aria-label="Close settings"
          >
            ×
          </button>
        </div>

        <div className="settings-pills-wrap">
          <div className="settings-top-pills" role="tablist" aria-label="Settings sections">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className={`settings-pill-btn${activeTab === tab.id ? ' is-active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-craft-body" role="tabpanel">
          {activeTab === 'appearance' && (
            <div className="settings-tab-stack">
              <div className="settings-group">
                <div className="settings-group-label">Theme &amp; Canvas</div>
                <div className="settings-group-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-title">Theme</span>
                      <span className="settings-row-desc">Match system or lock light / dark</span>
                    </div>
                    <div className="settings-inline-seg" role="radiogroup" aria-label="Theme mode">
                      {THEMES.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="radio"
                          aria-checked={theme === item.id}
                          className={theme === item.id ? 'is-active' : ''}
                          onClick={() => onChangeTheme(item.id)}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-title">Background tone</span>
                      <span className="settings-row-desc">Soft ceramic gray or crisp white</span>
                    </div>
                    <div
                      className="settings-inline-seg"
                      role="radiogroup"
                      aria-label="Background tone"
                    >
                      {CANVAS_TONES.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="radio"
                          aria-checked={canvasTone === item.id}
                          className={canvasTone === item.id ? 'is-active' : ''}
                          onClick={() => onChangeCanvasTone(item.id)}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-title">Text size</span>
                      <span className="settings-row-desc">Scale editor typography</span>
                    </div>
                    <div className="settings-inline-seg" role="radiogroup" aria-label="Text size">
                      {FONT_SIZES.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="radio"
                          aria-checked={fontSize === item.id}
                          className={fontSize === item.id ? 'is-active' : ''}
                          onClick={() => onChangeFontSize(item.id)}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-group-label">Accent</div>
                <div className="settings-group-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-title">Highlight color</span>
                      <span className="settings-row-desc">Checkboxes, active edges &amp; dots</span>
                    </div>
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
                          if (isValidHexColor(ev.target.value)) onChangeAccent(ev.target.value);
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'behavior' && (
            <div className="settings-tab-stack">
              <div className="settings-group">
                <div className="settings-group-label">Navigation</div>
                <div className="settings-group-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-title">New tab starts on</span>
                      <span className="settings-row-desc">Default screen when opening a tab</span>
                    </div>
                    <div
                      className="settings-inline-seg"
                      role="radiogroup"
                      aria-label="Default new tab view"
                    >
                      {DEFAULT_VIEWS.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="radio"
                          aria-checked={defaultView === item.id}
                          className={defaultView === item.id ? 'is-active' : ''}
                          onClick={() => onChangeDefaultView(item.id)}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-title">Switch tabs on hover</span>
                      <span className="settings-row-desc">
                        Move between views and sheets without clicking
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={hoverSwitchTabs}
                      ariaLabel="Switch tabs on hover"
                      onChange={onToggleHoverSwitchTabs}
                    />
                  </div>
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-group-label">
                  Focus &amp; {activeNote ? `Sheet (${activeNote.title})` : 'Routine'}
                </div>
                <div className="settings-group-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-title">Day starts at</span>
                      <span className="settings-row-desc">
                        When Daily routines reset (night owls: keep 04:00)
                      </span>
                    </div>
                    <div
                      className="settings-inline-seg"
                      role="radiogroup"
                      aria-label="Day start hour"
                    >
                      {DAY_START_HOURS.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="radio"
                          aria-checked={dayStartHour === item.id}
                          className={dayStartHour === item.id ? 'is-active' : ''}
                          onClick={() => onChangeDayStartHour(item.id)}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {activeNote && (
                    <div className="settings-row">
                      <div className="settings-row-info">
                        <span className="settings-row-title">Daily reset · {activeNote.title}</span>
                        <span className="settings-row-desc">
                          Uncheck finished tasks every morning
                        </span>
                      </div>
                      <div className="settings-row-actions">
                        <button
                          type="button"
                          className="subtle-btn"
                          onClick={() => onManualResetChecks(activeNote.id)}
                        >
                          Reset now
                        </button>
                        <ToggleSwitch
                          checked={activeNote.dailyReset}
                          ariaLabel={`Daily reset for ${activeNote.title}`}
                          onChange={(checked) => onToggleDailyReset(activeNote.id, checked)}
                        />
                      </div>
                    </div>
                  )}

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-title">Pomodoro system alerts</span>
                      <span className="settings-row-desc">
                        Get a notification when a session or break ends
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={Boolean(pomo?.notificationsEnabled && notifPermGranted)}
                      disabled={!pomo || notifRequesting}
                      ariaLabel="Pomodoro system alerts"
                      onChange={(checked) => void handleTogglePomoAlerts(checked)}
                    />
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-title">Calm quote</span>
                      <span className="settings-row-desc">
                        Show a short quote on the Hide all screen
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={zenShowQuoteFallback}
                      ariaLabel="Calm quote"
                      onChange={onToggleQuoteFallback}
                    />
                  </div>
                </div>
                {notifHint && (
                  <div className="settings-feedback is-error" role="status">
                    {notifHint}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'bookmarks' && (
            <div className="settings-tab-stack">
              <div className="settings-group">
                <div className="settings-group-label">Pinned Links</div>
                <div className="settings-group-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-title">Group pinned links</span>
                      <span className="settings-row-desc">
                        Sort pinned sites into groups like Mail, Dev or Media
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={enablePinnedGroups}
                      ariaLabel="Group pinned links"
                      onChange={onTogglePinnedGroups}
                    />
                  </div>

                  {enablePinnedGroups && (
                    <div className="settings-row">
                      <div className="settings-row-info">
                        <span className="settings-row-title">Groups layout</span>
                        <span className="settings-row-desc">How groups look on the board</span>
                      </div>
                      <div
                        className="settings-inline-seg"
                        role="radiogroup"
                        aria-label="Pinned groups layout"
                      >
                        {PIN_LAYOUTS.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            role="radio"
                            aria-checked={pinnedGroupsStyle === item.id}
                            className={pinnedGroupsStyle === item.id ? 'is-active' : ''}
                            onClick={() => onChangePinnedGroupsStyle(item.id)}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {enablePinnedGroups && hasPinnedGroups && (
                    <div className="settings-row">
                      <div className="settings-row-info">
                        <span className="settings-row-title">Reset group assignments</span>
                        <span className="settings-row-desc">
                          Links stay pinned, just without groups
                        </span>
                      </div>
                      <button
                        type="button"
                        className="subtle-btn"
                        onClick={onClearPinnedGroups}
                      >
                        Reset groups
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-group-label">Actions</div>
                <div className="settings-group-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-title">Send bookmarks to tasks</span>
                      <span className="settings-row-desc">
                        Add a button that turns a bookmark into a task
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={showBookmarkToTaskAction}
                      ariaLabel="Send bookmarks to tasks"
                      onChange={onToggleBookmarkToTask}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'data' && (
            <div className="settings-tab-stack">
              <div className="settings-group">
                <div className="settings-group-label">Storage &amp; Privacy</div>
                <div className="settings-group-card">
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <span className="settings-row-title">Local-only mode</span>
                      <span className="settings-row-desc">
                        Keep everything on this device and turn off {SYNC_NAME}
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={localOnly}
                      ariaLabel="Local-only mode"
                      onChange={onToggleLocalOnly}
                    />
                  </div>

                  <div className="settings-row settings-row--stack">
                    <div className="settings-quota-head">
                      <span className="settings-row-title">
                        {isLocalOnlyStatus ? 'Local storage' : `${SYNC_NAME} quota`}
                      </span>
                      <span className="settings-row-desc">
                        {localOnly ? `${usedKb} KB` : `${usedKb} / ${quotaKb} KB (${pct}%)`}
                      </span>
                    </div>
                    {!localOnly && (
                      <div className="quota-track" aria-hidden="true">
                        <div
                          className={`quota-fill${pct >= 80 ? ' is-warn' : ''}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                    {!localOnly && syncStatus.message && (
                      <span className="settings-row-desc">{syncStatus.message}</span>
                    )}
                  </div>
                </div>
              </div>

              {isFolderSyncSupported() && (
                <div className="settings-group">
                  <div className="settings-group-label">Obsidian / Local Folder</div>
                  <div className="settings-group-card">
                    <div className="settings-row">
                      <div className="settings-row-info">
                        <span className="settings-row-title">
                          {vaultFolderName ? `Connected: ${vaultFolderName}` : 'Export to folder'}
                        </span>
                        <span className="settings-row-desc">
                          One .md file per sheet. Your own files are never overwritten.
                        </span>
                      </div>
                      <div className="settings-row-actions">
                        <button
                          type="button"
                          className="subtle-btn settings-btn-accent"
                          disabled={vaultSyncing}
                          onClick={() => runVaultExport(false)}
                        >
                          {vaultSyncing
                            ? 'Saving…'
                            : vaultFolderName
                              ? 'Save now'
                              : 'Choose folder'}
                        </button>
                        {vaultFolderName && (
                          <>
                            <button
                              type="button"
                              className="subtle-btn"
                              disabled={vaultSyncing}
                              onClick={() => runVaultExport(true)}
                            >
                              Change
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
                    </div>
                  </div>
                </div>
              )}

              <div className="settings-group">
                <div className="settings-group-label">Markdown &amp; Backups</div>
                <div className="settings-group-card">
                  <div className="settings-row">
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
                        Backup (.json)
                      </button>
                      <button
                        type="button"
                        className="subtle-btn"
                        onClick={() => jsonFileInputRef.current?.click()}
                      >
                        Restore (.json)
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
                  </div>
                </div>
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
            </div>
          )}
        </div>

        <div className="settings-craft-footer">
          <span className="settings-footer-status">
            <span className={`settings-status-dot${isLocalOnlyStatus ? ' is-local' : ''}`} />
            {isLocalOnlyStatus
              ? `Local-only · ${usedKb} KB`
              : `${SYNC_NAME} · ${usedKb} / ${quotaKb} KB`}
          </span>
          {vaultFolderName ? (
            <button
              type="button"
              className="settings-footer-link"
              onClick={() => setActiveTab('data')}
            >
              Obsidian: {vaultFolderName}
            </button>
          ) : (
            <span className="settings-footer-muted">No servers · no tracking</span>
          )}
        </div>
      </div>
    </div>
  );
};
