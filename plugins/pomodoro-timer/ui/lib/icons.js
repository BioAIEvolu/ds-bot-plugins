// Inline SVG icons for the Pomodoro sit timer side app.
//
// The alert triangle comes from pomodoro-sit-timer by 1602WinXP, MIT License.
// Copyright (c) 2026 1602WinXP. See ../../licenses/pomodoro-sit-timer-MIT.txt.

/** The sit reminder's warning mark. */
export function AlertIcon(h, props) {
  return h('svg', {
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2,
    'aria-hidden': 'true', focusable: 'false', ...props,
  },
  h('path', { d: 'M12 9v4M12 17h.01', strokeLinecap: 'round' }),
  h('path', { d: 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z', strokeLinejoin: 'round' }))
}

/** The side app's tab icon: a tomato with a clock hand. */
export function TabIcon(h, props) {
  const size = props?.size ?? 16
  return h('svg', {
    width: size, height: size, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': 'true', focusable: 'false',
  },
  h('path', { d: 'M10 5.6c3.5 0 6.1 2.3 6.1 5.5 0 3.2-2.6 5.5-6.1 5.5s-6.1-2.3-6.1-5.5c0-3.2 2.6-5.5 6.1-5.5Z' }),
  h('path', { d: 'M10 5.6V3M7.4 3.3c.8.6 1.7.9 2.6.9s1.8-.3 2.6-.9' }),
  h('path', { d: 'M10 8.6v2.6l1.8 1.2' }))
}
