// Inline SVG icons for the Timezone Guard side app.
//
// The sun, half sun and moon shapes come from A/时差保安 (timezone-guard) by
// FineCat, MIT License. Copyright (c) 2026 FineCat. See
// ../../licenses/timezone-guard-MIT.txt. They are inlined instead of referenced
// through a document-level sprite so no id can collide with the host page.

/** Sun: the target city is in its day band. */
export function SunIcon(h, props) {
  return h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', ...props },
    h('circle', { cx: 12, cy: 12, r: 5.2, fill: 'currentColor' }),
    h('g', { stroke: 'currentColor', strokeWidth: 2.6, strokeLinecap: 'round' },
      h('path', { d: 'M12 4.9V1.6M12 19.1v3.3M5 8.7 2.1 7.1M19 8.7l2.9-1.6M5 15.3l-2.9 1.6M19 15.3l2.9 1.6' })))
}

/** Half sun on the horizon: early morning or evening. */
export function DuskIcon(h, props) {
  return h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', ...props },
    h('path', { fill: 'currentColor', d: 'M5.6 15.4a6.4 6.4 0 0 1 12.8 0Z' }),
    h('path', { stroke: 'currentColor', strokeWidth: 2.6, strokeLinecap: 'round', d: 'M2.8 15.4h18.4' }))
}

/** Moon: the target city is in its night band. */
export function MoonIcon(h, props) {
  return h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', ...props },
    h('path', { fill: 'currentColor', d: 'M20.4 14.4A8.6 8.6 0 0 1 9.6 3.6 8.6 8.6 0 1 0 20.4 14.4Z' }))
}

/** The icon a band shows next to its city and inside its hour cells. */
export function skyIcon(h, sky, props) {
  if (sky === 'sun') return SunIcon(h, props)
  if (sky === 'moon') return MoonIcon(h, props)
  return DuskIcon(h, props)
}

export function SwapIcon(h, props) {
  return h('svg', {
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false', ...props,
  }, h('path', { d: 'M7 8.5h11l-3.2-3.2M17 15.5H6l3.2 3.2' }))
}

export function ChevronIcon(h, props) {
  return h('svg', {
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false', ...props,
  }, h('path', { d: 'm6 9 6 6 6-6' }))
}

/** The side app's tab icon. */
export function TabIcon(h, props) {
  const size = props?.size ?? 16
  return h('svg', {
    width: size, height: size, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': 'true', focusable: 'false',
  },
  h('circle', { cx: 10, cy: 10, r: 7.2 }),
  h('path', { d: 'M10 5.8V10l2.8 2' }))
}
