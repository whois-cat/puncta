import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { StatsScale } from '../types';
import { buildProgressStatsView, getDailyQuote } from '../storage/statsEngine';
import {
  clampDurationMinutes,
  completePomodoroPhase,
  createDefaultPomodoroState,
  firePomodoroNotification,
  formatTimerMs,
  getEffectiveRemainingMs,
  loadPomodoroState,
  savePomodoroState,
  subscribePomodoroChanges,
  type PomodoroMode,
  type PomodoroState,
} from '../pomodoro/pomodoroEngine';

interface ZenOverlayProps {
  scale: StatsScale;
  statsByDate: Record<string, number>;
  anchorText: string;
  showQuoteFallback: boolean;
  onChangeScale: (scale: StatsScale) => void;
  onChangeAnchor: (text: string) => void;
  onExit: () => void;
}

const SCALES: ReadonlyArray<{ id: StatsScale; label: string }> = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
];

const FOCUS_PRESETS = [15, 25, 45, 50] as const;
const BREAK_PRESETS = [5, 10, 15] as const;

const MAX_WEEK_STACK_DOTS = 8;
const RING_RADIUS = 56;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function hasChromeAlarms(): boolean {
  const g = globalThis as unknown as { chrome?: { alarms?: unknown } };
  return Boolean(g.chrome?.alarms);
}

export const ZenOverlay: React.FC<ZenOverlayProps> = ({
  scale,
  statsByDate,
  anchorText,
  showQuoteFallback,
  onChangeScale,
  onChangeAnchor,
  onExit,
}) => {
  const [dateNow] = useState(() => new Date());
  const [isEditingAnchor, setIsEditingAnchor] = useState(false);
  const [draftAnchor, setDraftAnchor] = useState(anchorText);

  const [pomo, setPomo] = useState<PomodoroState>(() => createDefaultPomodoroState());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [customInput, setCustomInput] = useState('25');

  const handledEndTimeRef = useRef<number | null>(null);
  const pomoRef = useRef<PomodoroState>(pomo);
  pomoRef.current = pomo;

  useEffect(() => {
    setDraftAnchor(anchorText);
  }, [anchorText]);

  // Load persisted Pomodoro state + subscribe to live updates
  useEffect(() => {
    let active = true;

    void loadPomodoroState().then((loaded) => {
      if (!active) return;
      setPomo(loaded);
      setCustomInput(
        String(loaded.mode === 'focus' ? loaded.focusMinutes : loaded.breakMinutes)
      );
    });

    const unsubscribe = subscribePomodoroChanges((updated) => {
      if (!active) return;
      setPomo(updated);
      setNowMs(Date.now());
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Keep custom minutes field synced when mode or persisted duration changes
  const activeModeMinutes = pomo.mode === 'focus' ? pomo.focusMinutes : pomo.breakMinutes;
  useEffect(() => {
    setCustomInput(String(activeModeMinutes));
  }, [pomo.mode, activeModeMinutes]);

  // Live 1-second tick (sampled at 250ms for crisp tabular rollover) + completion handling
  useEffect(() => {
    if (pomo.status !== 'running' || pomo.endTimeMs == null) return;

    const endTime = pomo.endTimeMs;
    const isExtensionMode = hasChromeAlarms();
    const graceMs = isExtensionMode ? 5000 : 0;

    const tick = () => {
      const currentNow = Date.now();
      setNowMs(currentNow);

      const latest = pomoRef.current;
      if (
        latest.status === 'running' &&
        latest.endTimeMs === endTime &&
        currentNow >= endTime + graceMs &&
        handledEndTimeRef.current !== endTime
      ) {
        handledEndTimeRef.current = endTime;
        const finishedMode = latest.mode;
        const nextState = completePomodoroPhase(latest, currentNow);
        const nextMinutes =
          nextState.mode === 'focus' ? nextState.focusMinutes : nextState.breakMinutes;

        setPomo(nextState);
        void savePomodoroState(nextState);
        // The notification id is the same as in background.js, so the two never show up twice
        if (latest.notificationsEnabled) {
          void firePomodoroNotification(finishedMode, nextMinutes, endTime);
        }
      }
    };

    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [pomo.status, pomo.endTimeMs]);

  const model = useMemo(
    () => buildProgressStatsView(scale, statsByDate, dateNow),
    [scale, statsByDate, dateNow]
  );
  const fallbackQuote = useMemo(() => getDailyQuote(dateNow), [dateNow]);

  const totalPhaseMs = activeModeMinutes * 60_000;
  const effectiveRemainingMs = getEffectiveRemainingMs(pomo, nowMs);
  const progressRatio =
    totalPhaseMs > 0 ? Math.min(1, Math.max(0, 1 - effectiveRemainingMs / totalPhaseMs)) : 0;
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progressRatio);

  const presets = pomo.mode === 'focus' ? FOCUS_PRESETS : BREAK_PRESETS;
  const maxMinutesForMode = pomo.mode === 'focus' ? 180 : 60;

  const persistPomodoro = (next: PomodoroState) => {
    setPomo(next);
    setNowMs(Date.now());
    void savePomodoroState(next);
  };

  const handleSwitchMode = (nextMode: PomodoroMode) => {
    if (nextMode === pomo.mode) return;
    const nextMs = (nextMode === 'focus' ? pomo.focusMinutes : pomo.breakMinutes) * 60_000;
    persistPomodoro({
      ...pomo,
      mode: nextMode,
      status: 'idle',
      endTimeMs: null,
      remainingMs: nextMs,
    });
  };

  const handleStartPause = () => {
    const now = Date.now();
    if (pomo.status === 'running') {
      const remaining = getEffectiveRemainingMs(pomo, now);
      persistPomodoro({
        ...pomo,
        status: 'paused',
        endTimeMs: null,
        remainingMs: remaining > 0 ? remaining : totalPhaseMs,
      });
      return;
    }

    const baseRemaining =
      pomo.status === 'paused' && pomo.remainingMs > 0 ? pomo.remainingMs : totalPhaseMs;
    persistPomodoro({
      ...pomo,
      status: 'running',
      remainingMs: baseRemaining,
      endTimeMs: now + baseRemaining,
    });
  };

  const handleReset = () => {
    persistPomodoro({
      ...pomo,
      status: 'idle',
      endTimeMs: null,
      remainingMs: totalPhaseMs,
    });
  };

  const applyDurationMinutes = (rawMinutes: number) => {
    const clamped = clampDurationMinutes(rawMinutes, 1, maxMinutesForMode, activeModeMinutes);
    setCustomInput(String(clamped));
    const nextMs = clamped * 60_000;
    if (pomo.mode === 'focus') {
      persistPomodoro({
        ...pomo,
        focusMinutes: clamped,
        status: 'idle',
        endTimeMs: null,
        remainingMs: nextMs,
      });
    } else {
      persistPomodoro({
        ...pomo,
        breakMinutes: clamped,
        status: 'idle',
        endTimeMs: null,
        remainingMs: nextMs,
      });
    }
  };

  const handleCustomCommit = () => {
    const parsed = Number.parseInt(customInput, 10);
    if (Number.isNaN(parsed)) {
      setCustomInput(String(activeModeMinutes));
      return;
    }
    if (parsed !== activeModeMinutes) {
      applyDurationMinutes(parsed);
    } else {
      setCustomInput(String(activeModeMinutes));
    }
  };

  const commitAnchor = () => {
    setIsEditingAnchor(false);
    const cleaned = draftAnchor.replace(/[\r\n]+/g, ' ').trim().slice(0, 140);
    if (cleaned !== anchorText) {
      onChangeAnchor(cleaned);
    }
  };

  const ringStatusCaption =
    pomo.status === 'running'
      ? pomo.mode === 'focus'
        ? 'Focusing'
        : 'Resting'
      : pomo.status === 'paused'
        ? 'Paused'
        : pomo.mode === 'focus'
          ? 'Focus'
          : 'Break';

  const displayAnchor = anchorText || (showQuoteFallback ? fallbackQuote : '');
  const isAnchorPlaceholder = !displayAnchor;

  return (
    <main className="zen-view craft-zen-view" aria-label="Focus and completed dots">
      <h1 className="sr-only">Hide all — Focus timer and completed dots</h1>

      <div className="zen-topbar">
        <div className="view-switch">
          <button
            type="button"
            className="view-switch-btn view-switch-btn--zen is-active"
            onClick={onExit}
            title="Show workspace (Esc or ⌘.)"
          >
            <span className="zen-dot-icon" aria-hidden="true" />
            <span>Show</span>
          </button>
        </div>
      </div>

      <section className="zen-stage">
        {/* 1. Compact Customizable Pomodoro Focus Card */}
        <article className="pomo-card" aria-label="Pomodoro timer">
          <div className="pomo-header">
            <div className="pomo-mode-switch" role="tablist" aria-label="Timer mode">
              <button
                type="button"
                role="tab"
                aria-selected={pomo.mode === 'focus'}
                className={`pomo-mode-btn${pomo.mode === 'focus' ? ' is-active' : ''}`}
                onClick={() => handleSwitchMode('focus')}
              >
                Focus
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={pomo.mode === 'break'}
                className={`pomo-mode-btn${pomo.mode === 'break' ? ' is-active' : ''}`}
                onClick={() => handleSwitchMode('break')}
              >
                Break
              </button>
            </div>

            {pomo.completedToday > 0 && (
              <span className="pomo-sessions-badge">
                {pomo.completedToday} focused today
              </span>
            )}
          </div>

          <div className="pomo-body">
            {/* Circular SVG progress ring around tabular MM:SS */}
            <div className="pomo-ring-wrap">
              <svg
                className="pomo-ring-svg"
                width="136"
                height="136"
                viewBox="0 0 136 136"
                aria-hidden="true"
              >
                <circle className="pomo-ring-track" cx="68" cy="68" r={RING_RADIUS} />
                <circle
                  className={`pomo-ring-fill${pomo.mode === 'break' ? ' is-break' : ''}`}
                  cx="68"
                  cy="68"
                  r={RING_RADIUS}
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={strokeDashoffset}
                />
              </svg>
              <div className="pomo-ring-center">
                <span className="pomo-time-readout" aria-live="off">
                  {formatTimerMs(effectiveRemainingMs)}
                </span>
                <span className="pomo-ring-caption">{ringStatusCaption}</span>
              </div>
            </div>

            {/* Primary controls + inline presets & custom minutes */}
            <div className="pomo-controls-col">
              <div className="pomo-action-row">
                <button
                  type="button"
                  className="mac-btn mac-btn--primary pomo-primary-btn"
                  onClick={handleStartPause}
                >
                  {pomo.status === 'running' ? 'Pause' : pomo.status === 'paused' ? 'Resume' : 'Start'}
                </button>
                <button
                  type="button"
                  className="mac-btn pomo-reset-btn"
                  onClick={handleReset}
                  disabled={pomo.status === 'idle' && effectiveRemainingMs === totalPhaseMs}
                >
                  Reset
                </button>
              </div>

              <div className="pomo-duration-row" aria-label="Duration presets">
                <div className="pomo-presets">
                  {presets.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      className={`pomo-preset-btn${activeModeMinutes === mins ? ' is-active' : ''}`}
                      onClick={() => applyDurationMinutes(mins)}
                      aria-pressed={activeModeMinutes === mins}
                    >
                      {mins}m
                    </button>
                  ))}
                </div>

                <label className="pomo-custom-wrap" aria-label="Custom minutes">
                  <input
                    type="number"
                    className="pomo-custom-input"
                    min={1}
                    max={maxMinutesForMode}
                    step={1}
                    value={customInput}
                    onChange={(ev) => setCustomInput(ev.target.value)}
                    onBlur={handleCustomCommit}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter') {
                        ev.preventDefault();
                        handleCustomCommit();
                      } else if (ev.key === 'Escape') {
                        ev.stopPropagation();
                        setCustomInput(String(activeModeMinutes));
                        (ev.currentTarget as HTMLInputElement).blur();
                      }
                    }}
                  />
                  <span className="pomo-custom-unit">min</span>
                </label>
              </div>
            </div>
          </div>
        </article>

        {/* 2. Compact Circular GitHub Dot Matrix Card */}
        <article className="zen-stats-card" aria-label="Completed dots matrix">
          <div className="zen-stats-header">
            <div className="zen-caption">
              <div className="zen-primary-label">{model.headline}</div>
              <div className="zen-secondary-label">{model.subline}</div>
            </div>

            <nav className="zen-scale-switcher" aria-label="Progress period">
              {SCALES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`zen-scale-btn${scale === item.id ? ' is-active' : ''}`}
                  onClick={() => onChangeScale(item.id)}
                  aria-pressed={scale === item.id}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          </div>

          <div className="zen-matrix-stage">
            {/* Scale: DAY */}
            {model.scale === 'day' && (
              <div
                className="day-dots-stage"
                role="img"
                aria-label={`${model.headline}, ${model.subline}`}
              >
                {model.dayDotsCount === 0 ? (
                  <span className="day-dot-empty" aria-hidden="true" />
                ) : (
                  Array.from({ length: Math.min(model.dayDotsCount, 24) }, (_, idx) => (
                    <span key={idx} className="day-dot-filled" aria-hidden="true" />
                  ))
                )}
                {model.dayDotsCount > 24 && (
                  <span className="day-dot-overflow">+{model.dayDotsCount - 24}</span>
                )}
              </div>
            )}

            {/* Scale: WEEK */}
            {model.scale === 'week' && (
              <div
                className="week-dots-stage"
                role="img"
                aria-label={`${model.headline}, ${model.subline}`}
              >
                {model.weekColumns.map((col) => {
                  const visibleDots = Math.min(col.count, MAX_WEEK_STACK_DOTS);
                  const overflow =
                    col.count > MAX_WEEK_STACK_DOTS ? col.count - MAX_WEEK_STACK_DOTS : 0;
                  return (
                    <div
                      key={col.dateKey}
                      className={`week-col${col.isToday ? ' is-today' : ''}${
                        col.isFuture ? ' is-future' : ''
                      }`}
                      title={`${col.shortDay} · ${col.count} ${col.count === 1 ? 'dot' : 'dots'}`}
                    >
                      <div className="week-col-stack">
                        {overflow > 0 && <span className="week-col-overflow">+{overflow}</span>}
                        {visibleDots === 0 ? (
                          <span className="week-dot-zero" aria-hidden="true" />
                        ) : (
                          Array.from({ length: visibleDots }, (_, i) => (
                            <span key={i} className="week-dot-filled" aria-hidden="true" />
                          ))
                        )}
                      </div>
                      <span className="week-col-label">{col.shortDay}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Scale: MONTH — Compact GitHub-style circular dot calendar */}
            {model.scale === 'month' && (
              <div
                className="gh-card gh-card--month"
                role="img"
                aria-label={`${model.headline}, ${model.subline}`}
              >
                <div className="month-weekdays" aria-hidden="true">
                  <span>Mon</span>
                  <span>Tue</span>
                  <span>Wed</span>
                  <span>Thu</span>
                  <span>Fri</span>
                  <span>Sat</span>
                  <span>Sun</span>
                </div>

                <div className="month-grid">
                  {Array.from({ length: model.monthLeadingBlanks }, (_, i) => (
                    <span key={`blank-${i}`} className="month-blank" aria-hidden="true" />
                  ))}
                  {model.gridCells.map((cell) => (
                    <span
                      key={cell.key}
                      className={`stat-dot intensity-${cell.intensity}${
                        cell.isCurrent ? ' is-current' : ''
                      }${cell.isFuture ? ' is-future' : ''}`}
                      title={cell.label}
                      aria-hidden="true"
                    />
                  ))}
                </div>

                <div className="gh-legend" aria-hidden="true">
                  <span>Less</span>
                  <span className="gh-dot intensity-0" />
                  <span className="gh-dot intensity-1" />
                  <span className="gh-dot intensity-2" />
                  <span className="gh-dot intensity-3" />
                  <span className="gh-dot intensity-4" />
                  <span>More</span>
                </div>
              </div>
            )}

            {/* Scale: YEAR — Compact GitHub-style 7 x 53 circular dot contribution matrix */}
            {model.scale === 'year' && model.githubYear && (
              <div
                className="gh-card gh-card--year"
                role="img"
                aria-label={`${model.headline}, ${model.subline}`}
              >
                <div className="gh-months" aria-hidden="true">
                  {model.githubYear.monthMarkers.map((m) => (
                    <span
                      key={`${m.label}-${m.colIndex}`}
                      className="gh-month-label"
                      style={{ gridColumnStart: m.colIndex + 1 }}
                    >
                      {m.label}
                    </span>
                  ))}
                </div>

                <div className="gh-body">
                  <div className="gh-weekdays" aria-hidden="true">
                    <span>Mon</span>
                    <span />
                    <span>Wed</span>
                    <span />
                    <span>Fri</span>
                    <span />
                    <span />
                  </div>

                  <div className="gh-grid">
                    {model.githubYear.weeks.map((week, wIdx) => (
                      <div key={wIdx} className="gh-week-col">
                        {week.map((cell) => (
                          <span
                            key={cell.key}
                            className={`gh-dot intensity-${cell.intensity}${
                              cell.isCurrent ? ' is-current' : ''
                            }${cell.isFuture ? ' is-future' : ''}`}
                            title={cell.label}
                            aria-hidden="true"
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="gh-legend" aria-hidden="true">
                  <span>Less</span>
                  <span className="gh-dot intensity-0" />
                  <span className="gh-dot intensity-1" />
                  <span className="gh-dot intensity-2" />
                  <span className="gh-dot intensity-3" />
                  <span className="gh-dot intensity-4" />
                  <span>More</span>
                </div>
              </div>
            )}
          </div>
        </article>

        {/* 3. Quiet Editable Anchor / Focus Line */}
        <div className="zen-anchor-wrap">
          {isEditingAnchor ? (
            <input
              type="text"
              className="zen-anchor-input"
              aria-label="Quiet note"
              value={draftAnchor}
              maxLength={140}
              placeholder="Write a quiet intention… (Enter to save)"
              autoFocus
              onChange={(ev) => setDraftAnchor(ev.target.value)}
              onBlur={commitAnchor}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') {
                  ev.preventDefault();
                  commitAnchor();
                } else if (ev.key === 'Escape') {
                  ev.stopPropagation();
                  setDraftAnchor(anchorText);
                  setIsEditingAnchor(false);
                }
              }}
            />
          ) : (
            <button
              type="button"
              className={`zen-anchor-btn${isAnchorPlaceholder ? ' is-placeholder' : ''}`}
              onClick={() => setIsEditingAnchor(true)}
              title="Click to edit quiet note"
            >
              {displayAnchor || 'Add a quiet intention…'}
            </button>
          )}
        </div>
      </section>
    </main>
  );
};
