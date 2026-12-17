// Panel styles for the Pomodoro sit timer side app.
//
// Layout follows pomodoro-sit-timer by 1602WinXP, MIT License (Copyright (c)
// 2026 1602WinXP, see ../licenses/pomodoro-sit-timer-MIT.txt), rewritten for a
// narrow sidebar: one column, host theme tokens, no page-level selectors.
//
// Every colour comes from a --bt-* token so light, dark and custom themes work.

export const PANEL_CSS = `
.pmt-root {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 14px;
  height: 100%;
  box-sizing: border-box;
  padding: 14px;
  overflow: auto;
  color: var(--bt-ink);
  font-family: var(--bt-font);
  font-size: 13px;
  line-height: 1.5;
}
/* The panel takes focus so its shortcuts work; a ring around the whole pane
   would only add noise, and the controls inside keep their own rings. */
.pmt-root:focus,
.pmt-root:focus-visible { outline: none; }

.pmt-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  column-gap: 12px;
  row-gap: 4px;
  align-items: start;
}
.pmt-title { grid-column: 1; margin: 0; font-size: 15px; line-height: 22px; font-weight: 600; }
.pmt-lang {
  grid-column: 2;
  grid-row: 1;
  justify-self: end;
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.pmt-lang-btn {
  border: 0;
  padding: 2px 5px;
  border-radius: 6px;
  background: transparent;
  color: var(--bt-ink-2);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.pmt-lang-btn:hover { background: var(--bt-hover); color: var(--bt-ink); }
.pmt-lang-btn[aria-pressed="true"] { color: var(--bt-ink); font-weight: 600; }
.pmt-lang-sep { color: var(--bt-ink-2); user-select: none; }
.pmt-sub { grid-column: 1 / -1; margin: 0; color: var(--bt-ink-2); font-size: 12px; line-height: 18px; }
.pmt-head-stat { grid-column: 1 / -1; display: flex; align-items: baseline; gap: 8px; }
.pmt-head-num {
  font-family: var(--bt-mono);
  font-size: 20px;
  line-height: 26px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.pmt-head-label { color: var(--bt-ink-2); font-size: 11px; line-height: 16px; }

.pmt-alert {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--bt-warn);
  border-radius: 12px;
  background: color-mix(in srgb, var(--bt-warn) 10%, transparent);
}
.pmt-alert-icon { flex: none; width: 18px; height: 18px; margin-top: 2px; color: var(--bt-warn); }
.pmt-alert-title { display: block; font-size: 14px; line-height: 20px; font-weight: 600; }
.pmt-alert-text { margin: 2px 0 0; color: var(--bt-ink-2); font-size: 12px; line-height: 18px; }

.pmt-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--bt-line);
  border-radius: 12px;
  background: var(--bt-card);
}
.pmt-timer-card { align-items: center; gap: 4px; }
.pmt-timer {
  font-family: var(--bt-mono);
  font-size: 44px;
  line-height: 1.15;
  font-weight: 600;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}
.pmt-timer.is-idle,
.pmt-timer.is-paused { color: var(--bt-ink-2); }
.pmt-timer.is-reminded { color: var(--bt-warn); }
.pmt-timer-sub {
  margin: 0;
  min-height: 21px;
  color: var(--bt-ink-2);
  font-size: 12px;
  line-height: 21px;
  text-align: center;
}
.pmt-progress {
  width: 100%;
  height: 6px;
  margin: 10px 0 12px;
  border: 1px solid var(--bt-line);
  border-radius: 999px;
  background: var(--bt-main);
  overflow: hidden;
}
.pmt-progress-fill {
  height: 100%;
  width: 0;
  border-radius: 999px;
  background: var(--bt-accent);
  transition: width 150ms ease-out, background-color 150ms ease-out;
}
.pmt-progress-fill.is-reminded { background: var(--bt-warn); }

.pmt-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.pmt-actions-start { justify-content: flex-start; }
.pmt-btn {
  height: 36px;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: 8px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.pmt-btn:focus-visible,
.pmt-preset:focus-visible,
.pmt-lang-btn:focus-visible,
.pmt-input:focus-visible {
  outline: 2px solid var(--bt-accent);
  outline-offset: 1px;
}
.pmt-btn-primary { min-width: 132px; background: var(--bt-ink); color: var(--bt-main); }
.pmt-btn-secondary { border-color: var(--bt-line); background: var(--bt-main); color: var(--bt-ink); }
.pmt-btn-secondary:hover { border-color: var(--bt-line-2); }
.pmt-btn-danger { border-color: var(--bt-line); background: transparent; color: var(--bt-danger); }
.pmt-btn-danger:hover { border-color: var(--bt-danger); }
.pmt-hint { margin: 8px 0 0; color: var(--bt-ink-2); font-size: 12px; line-height: 18px; text-align: center; }
.pmt-hint kbd {
  display: inline-block;
  padding: 0 6px;
  border: 1px solid var(--bt-line-2);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: var(--bt-main);
  color: var(--bt-ink);
  font-family: var(--bt-mono);
  font-size: 11px;
  line-height: 16px;
}

.pmt-card-title { margin: 0; font-size: 14px; line-height: 20px; font-weight: 600; }
.pmt-card-hint { margin: 0; color: var(--bt-ink-2); font-size: 12px; line-height: 18px; }
.pmt-field { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; }
.pmt-field-label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--bt-ink-2);
  font-size: 12px;
  line-height: 16px;
}
.pmt-input {
  width: 92px;
  height: 36px;
  box-sizing: border-box;
  padding: 0 10px;
  border: 1px solid var(--bt-line);
  border-radius: 8px;
  background: var(--bt-main);
  color: var(--bt-ink);
  font-family: var(--bt-mono);
  font-size: 14px;
}
.pmt-input:hover { border-color: var(--bt-line-2); }
.pmt-presets { display: flex; flex-wrap: wrap; gap: 6px; }
.pmt-preset {
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--bt-line);
  border-radius: 8px;
  background: var(--bt-main);
  color: var(--bt-ink-2);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.pmt-preset:hover { color: var(--bt-ink); }
.pmt-preset[aria-pressed="true"] { border-color: var(--bt-line-2); color: var(--bt-ink); font-weight: 600; }
.pmt-error { margin: 0; color: var(--bt-danger); font-size: 12px; line-height: 18px; }

.pmt-stats { display: flex; gap: 24px; }
.pmt-stat-value {
  font-family: var(--bt-mono);
  font-size: 22px;
  line-height: 28px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.pmt-stat-caption { color: var(--bt-ink-2); font-size: 12px; line-height: 16px; }
.pmt-confirm {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--bt-danger);
  border-radius: 8px;
}
.pmt-confirm-text { flex: 1 1 100%; font-size: 12px; line-height: 18px; }

@container (min-width: 420px) {
  .pmt-timer { font-size: 56px; }
}
@media (prefers-reduced-motion: reduce) {
  .pmt-root * { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
}
`
