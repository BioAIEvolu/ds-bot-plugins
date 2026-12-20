// Entry of the Timezone Guard side app.
//
// Declares one sidebar tab through the documented `sidebar.right.pane.tab` slot.
// The plugin has no host-side half: every calculation happens in the renderer.

import { TabIcon } from './lib/icons.js'
import { createPane } from './pane.js'
import { PANEL_CSS } from './style.js'

export function apply(ctx) {
  const React = ctx.get('react')
  if (!React || typeof React.createElement !== 'function') {
    throw new TypeError('ds-bot-plugin-timezone-guard: the host did not provide the react service')
  }
  const h = React.createElement
  ctx.style(PANEL_CSS)
  ctx.slot({
    name: 'sidebar.right.pane.tab',
    id: 'timezone-guard',
    meta: {
      label: '时差保安',
      icon: props => TabIcon(h, props),
      width: { min: 300, initial: 360, max: 520 },
      teamOnly: false,
    },
  }, createPane(React))
}
