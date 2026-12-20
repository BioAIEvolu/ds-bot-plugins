// Panel styles for the Timezone Guard side app.
//
// Layout follows A/时差保安 (timezone-guard) by FineCat, MIT License
// (Copyright (c) 2026 FineCat, see ../licenses/timezone-guard-MIT.txt), rewritten
// for a narrow sidebar: one column, host theme tokens, no page-level selectors.
//
// Every colour comes from a --bt-* token so light, dark and custom themes work.
// The green band is mixed toward the ink because --bt-green alone is too light
// for text on a light card.

export const PANEL_CSS = `
.tzg-root {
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
.tzg-root[data-band="green"] { --tzg-band: color-mix(in srgb, var(--bt-green) 62%, var(--bt-ink)); }
.tzg-root[data-band="yellow"] { --tzg-band: var(--bt-warn); }
.tzg-root[data-band="red"] { --tzg-band: var(--bt-danger); }
.tzg-root[data-band="neutral"] { --tzg-band: var(--bt-ink-2); }

.tzg-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.tzg-title {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 15px;
  line-height: 22px;
  font-weight: 600;
}
.tzg-title-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tzg-icon-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--bt-ink-2);
  cursor: pointer;
}
.tzg-icon-btn:hover { background: var(--bt-hover); color: var(--bt-ink); }
.tzg-icon-btn:focus-visible,
.tzg-seg-btn:focus-visible,
.tzg-combo-input:focus-visible {
  outline: 2px solid var(--bt-accent);
  outline-offset: 1px;
}

.tzg-seg {
  flex: none;
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--bt-line);
  border-radius: 8px;
  background: var(--bt-card);
}
.tzg-seg-btn {
  border: 0;
  border-radius: 6px;
  padding: 3px 8px;
  background: transparent;
  color: var(--bt-ink-2);
  font-family: var(--bt-mono);
  font-size: 11px;
  line-height: 16px;
  cursor: pointer;
}
.tzg-seg-btn:hover { color: var(--bt-ink); }
.tzg-seg-btn[aria-pressed="true"] {
  background: var(--bt-ink);
  color: var(--bt-main);
  font-weight: 600;
}

.tzg-rule { height: 0; margin: 0; border: 0; border-top: 1px solid var(--bt-line); }

.tzg-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.tzg-field-label { color: var(--bt-ink-2); font-size: 11px; line-height: 15px; }
.tzg-combo { position: relative; }
.tzg-combo-input {
  width: 100%;
  height: 32px;
  box-sizing: border-box;
  padding: 0 26px 0 10px;
  border: 1px solid var(--bt-line);
  border-radius: 8px;
  background: var(--bt-card);
  color: var(--bt-ink);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
}
.tzg-combo-input::placeholder { color: var(--bt-ink-2); }
.tzg-combo-input:hover { border-color: var(--bt-line-2); }
.tzg-combo-chevron {
  position: absolute;
  top: 50%;
  right: 8px;
  width: 14px;
  height: 14px;
  color: var(--bt-ink-2);
  pointer-events: none;
  transform: translateY(-50%);
}
.tzg-combo-list {
  position: absolute;
  z-index: 20;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  max-height: 220px;
  margin: 0;
  padding: 4px;
  overflow-y: auto;
  list-style: none;
  border: 1px solid var(--bt-line);
  border-radius: 10px;
  background: var(--bt-card);
  box-shadow: var(--bt-card-shadow, 0 6px 20px -8px rgba(0, 0, 0, .28));
}
.tzg-combo-list[hidden] { display: none; }
.tzg-combo-option {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 5px 8px;
  border-radius: 6px;
  cursor: pointer;
}
.tzg-combo-option:hover,
.tzg-combo-option[data-active="true"] { background: var(--bt-hover); }
.tzg-combo-option[aria-selected="true"] { background: var(--bt-active, var(--bt-hover)); }
.tzg-combo-option-title { color: var(--bt-ink); font-size: 13px; line-height: 18px; }
.tzg-combo-option-sub { color: var(--bt-ink-2); font-size: 11px; line-height: 15px; }
.tzg-combo-empty {
  position: absolute;
  z-index: 20;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  margin: 0;
  padding: 9px 10px;
  border: 1px solid var(--bt-line);
  border-radius: 10px;
  background: var(--bt-card);
  color: var(--bt-ink-2);
  font-size: 12px;
  line-height: 18px;
}
.tzg-combo-empty[hidden] { display: none; }

.tzg-verdict { display: flex; align-items: flex-start; gap: 9px; }
.tzg-verdict-dot {
  flex: none;
  width: 10px;
  height: 10px;
  margin-top: 8px;
  border-radius: 50%;
  background: var(--tzg-band);
}
.tzg-verdict-title {
  margin: 0;
  color: var(--tzg-band);
  font-size: 22px;
  line-height: 28px;
  font-weight: 600;
}
.tzg-verdict-detail { margin: 4px 0 0; color: var(--bt-ink-2); font-size: 12px; line-height: 18px; }
.tzg-verdict-extra { margin: 2px 0 0; color: var(--bt-ink-2); font-size: 11px; line-height: 16px; }

.tzg-clocks { display: grid; grid-template-columns: 1fr; gap: 12px; }
.tzg-clock { min-width: 0; }
.tzg-clock-role { margin: 0 0 3px; color: var(--bt-ink-2); font-size: 11px; line-height: 15px; }
.tzg-clock-city {
  margin: 0 0 8px;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.tzg-clock-sky { flex: none; width: 18px; height: 18px; color: var(--bt-ink); }
.tzg-clock-name {
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tzg-clock-time {
  margin: 0;
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-family: var(--bt-mono);
  font-size: 24px;
  line-height: 30px;
  font-variant-numeric: tabular-nums;
}
.tzg-clock-period { color: var(--bt-ink-2); font-family: var(--bt-font); font-size: 11px; line-height: 16px; }
.tzg-clock-date { margin: 3px 0 0; color: var(--bt-ink-2); font-size: 11px; line-height: 16px; }
.tzg-clock-zone {
  margin: 1px 0 0;
  color: var(--bt-ink-2);
  font-size: 11px;
  line-height: 15px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tzg-dayline { --tzg-hour-gap: 2px; }
.tzg-dayline-label { margin: 0 0 9px; color: var(--bt-ink-2); font-size: 11px; line-height: 15px; }
.tzg-hour-bar { display: grid; grid-template-columns: repeat(24, 1fr); gap: var(--tzg-hour-gap); }
.tzg-hour-cell { aspect-ratio: 1; display: grid; place-items: center; border-radius: 4px; }
.tzg-hour-icon { width: 80%; height: 80%; color: var(--bt-ink-2); }
.tzg-hour-cell[data-tone="night"] .tzg-hour-icon { color: var(--bt-ink); }
.tzg-hour-cell[data-now="true"] { background: var(--tzg-band); }
.tzg-hour-cell[data-now="true"] .tzg-hour-icon { color: var(--bt-main); }
.tzg-hour-ticks { position: relative; height: 14px; margin-top: 8px; }
.tzg-hour-ticks span {
  position: absolute;
  top: 0;
  transform: translateX(-50%);
  color: var(--bt-ink-2);
  font-family: var(--bt-mono);
  font-size: 10px;
  line-height: 14px;
}
.tzg-hour-ticks span:nth-child(1) { left: 0; transform: none; }
.tzg-hour-ticks span:nth-child(2) { left: calc(25% + var(--tzg-hour-gap) * 0.25); }
.tzg-hour-ticks span:nth-child(3) { left: calc(50% + var(--tzg-hour-gap) * 0.5); }
.tzg-hour-ticks span:nth-child(4) { left: calc(75% + var(--tzg-hour-gap) * 0.75); }
.tzg-hour-ticks span:nth-child(5) { left: 100%; transform: translateX(-100%); }

.tzg-fact { display: flex; align-items: baseline; gap: 10px; }
.tzg-fact dt { flex: none; color: var(--bt-ink-2); font-size: 11px; line-height: 16px; }
.tzg-fact dd { margin: 0; min-width: 0; color: var(--bt-ink); font-size: 12px; line-height: 18px; }

@container (max-width: 320px) {
  .tzg-dayline { --tzg-hour-gap: 1px; }
  .tzg-hour-icon { width: 100%; height: 100%; }
}
@container (min-width: 400px) {
  .tzg-clocks { grid-template-columns: 1fr 1fr; gap: 0; }
  .tzg-clock { padding: 0 14px; }
  .tzg-clock:first-child { padding-left: 0; }
  .tzg-clock:last-child { padding-right: 0; border-left: 1px solid var(--bt-line); }
}
@media (prefers-reduced-motion: reduce) {
  .tzg-root * { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
}
`
