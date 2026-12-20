// Entry of the Pomodoro sit timer side app.
//
// Declares one sidebar tab through the documented `sidebar.right.pane.tab` slot.
// The plugin has no host-side half: the timer runs entirely in the renderer.

import { closeAudio } from './lib/chime.js'
import { TabIcon } from './lib/icons.js'
import { createPane } from './pane.js'
import { PANEL_CSS } from './style.js'

export function apply(ctx) {
  const React = ctx.get('react')
  if (!React || typeof React.createElement !== 'function') {
    throw new TypeError('ds-bot-plugin-pomodoro-timer: the host did not provide the react service')
  }
  const h = React.createElement
  ctx.style(PANEL_CSS)
  ctx.slot({
    name: 'sidebar.right.pane.tab',
    id: 'pomodoro-timer',
    meta: {
      label: '番茄钟',
      icon: props => TabIcon(h, props),
      width: { min: 300, initial: 360, max: 520 },
      teamOnly: false,
    },
  }, createPane(React))
  ctx.effect?.(() => () => closeAudio())
}
