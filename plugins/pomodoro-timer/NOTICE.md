# Third-party notice

This side app is an adaptation of **pomodoro-sit-timer** (番茄钟 · 久坐提醒).

- Author: 1602WinXP
- Source: <https://github.com/MiniMax-AI/MiniMax-Code-MiniApps/tree/main/plugins/1602winxp/pomodoro-sit-timer>
- Licence: MIT, Copyright (c) 2026 1602WinXP — full text in [`licenses/pomodoro-sit-timer-MIT.txt`](licenses/pomodoro-sit-timer-MIT.txt)
- Third-party code inside the upstream package: none declared

The repository as a whole is Apache-2.0. This directory keeps the upstream MIT
notice because it contains MIT-derived material; the MIT licence permits
redistribution inside an Apache-2.0 work as long as the notice is retained.

## What was adapted

| Upstream file | Here | Change |
| --- | --- | --- |
| `miniapp/node/server.mjs` (phases, deadline, banking) | `ui/lib/timer.js` | Same rules as pure functions over one record; the Node process and its routes are gone. |
| `miniapp/node/server.mjs` (`state.json`) | `ui/lib/store.js` | Persistence re-implemented with localStorage under namespaced keys. |
| `miniapp/client/index.html` (`STRINGS`, `t()`, language switch) | `ui/lib/strings.js`, `ui/lib/i18n.js` | The table is extracted mechanically by `scripts/extract-strings.mjs`, keeping only the 38 keys this panel uses; lookup and `{name}` substitution are unchanged. |
| `miniapp/client/index.html` (`formatClock`, `formatFocus`, `formatMinutes`) | `ui/lib/format.js` | Same arithmetic; the language is passed in instead of read from a module global. |
| `miniapp/client/index.html` (`playChime`, audio unlock) | `ui/lib/chime.js` | Notes, offsets and gain envelope unchanged; the document-level unlock listeners are replaced by the panel's own controls. |
| `miniapp/client/index.html` (markup, rendering, events) | `ui/pane.js` | Rewritten as React using the host's `ctx.get('react')`. |
| `miniapp/client/index.html` (`<style>`) | `ui/style.js` | Rewritten for a narrow sidebar on `--bt-*` host tokens. |
| `miniapp/client/index.html` (alert SVG) | `ui/lib/icons.js` | Inlined so no id can collide with the host page. The tab icon is new. |
| `miniapp/node/sounds/*.wav` | — | Not shipped; see below. |
| `miniapp/node/server.mjs`, `miniapp/node/miniapp-api.ts`, `miniapp/miniapp.json`, `package.json` | — | Dropped: a side app runs in the renderer and needs no backend. |

## Behaviour that changed on purpose

- **The deadline check keeps running while the pane is hidden.** The host asks
  side apps to stop work while hidden, and rendering does stop: the pane returns
  null. The one-second deadline check deliberately keeps running, because a sit
  reminder that only fires when the user happens to look at the sidebar is not a
  reminder. The clock is a deadline, so a throttled interval cannot drift it.
- **The pane stays mounted while hidden.** A hidden-to-visible edge is not a
  remount and never reloads the saved record.
- **The three upstream `.wav` files are not shipped.** Their provenance is not
  declared upstream, so the port keeps only the chime the page synthesised
  itself and ships no audio file at all.
- **Dropped with the backend:** the audio file or folder path box, the folder
  scan, 顺序/随机, 单曲循环, 试听, 当前曲目/下一首, 音量标准化 and every
  `err.sound.*` message. A side app has no filesystem and no network.
- **Dropped: the appearance card and the connection indicator.** The host owns
  light, dark and custom themes through `--bt-*` tokens, and there is no server
  to be connected to. The appearance card's `card.shortcut.hint` went with it;
  the timer card's own `shortcut.hint` still explains the Space key.
- **Dropped: `err.duration.range` and `err.generic`.** Both described server
  answers. The panel validates the field itself and shows `err.minutes`.
- **No `document.title` and no `document.documentElement.lang`.** The panel sets
  `lang` on its own root instead of touching the host document.
- **Space is bound on the panel root**, never on `window` or `document`, so it
  acts only while the panel has keyboard focus and never reaches the composer.
- **Storage keys** are `ds-bot-plugin-pomodoro-timer:state` and
  `ds-bot-plugin-pomodoro-timer:lang` instead of the original page's keys, so
  nothing can collide with other host storage. The original session-storage
  chime key is not needed: the panel remembers the last `reminderSeq` it chimed
  for and seeds it from the saved record.
- **Language codes are matched with `Object.hasOwn`**, so a stored value such as
  `constructor` cannot select a prototype property.
- **Kept from upstream:** the progress bar divides by the configured duration, so
  changing the duration mid-segment can leave it behind. The segment itself keeps
  its length, which is the behaviour upstream documents.
