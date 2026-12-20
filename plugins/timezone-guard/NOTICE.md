# Third-party notice

This side app is an adaptation of **A/时差保安 (timezone-guard)**.

- Author: FineCat (GitHub `LiuChen19960902`)
- Source: <https://github.com/MiniMax-AI/MiniMax-Code-MiniApps/tree/main/plugins/liuchen19960902/timezone-guard>
- Licence: MIT, Copyright (c) 2026 FineCat — full text in [`licenses/timezone-guard-MIT.txt`](licenses/timezone-guard-MIT.txt)
- Third-party code inside the upstream package: none declared

The repository as a whole is Apache-2.0. This directory keeps the upstream MIT
notice because it contains MIT-derived material; the MIT licence permits
redistribution inside an Apache-2.0 work as long as the notice is retained.

## What was adapted

| Upstream file | Here | Change |
| --- | --- | --- |
| `miniapp/client/time.js` | `ui/lib/time.js` | Same rules; UMD wrapper replaced by ES module exports; storage key namespaced. |
| `miniapp/client/cities.js` | `ui/lib/cities.js` | Data unchanged; the two `window.*` globals became ES module exports. |
| `miniapp/client/app.js` (index, scoring, clock reading, wording) | `ui/lib/search.js`, `ui/lib/clock.js`, `ui/lib/bands.js`, `ui/lib/diff.js`, `ui/lib/prefs.js` | Same logic, split into importable modules. |
| `miniapp/client/app.js` (DOM rendering) | `ui/pane.js` | Rewritten as React using the host's `ctx.get('react')`. |
| `miniapp/client/styles.css` | `ui/style.js` | Rewritten for a narrow sidebar on `--bt-*` host tokens. |
| `miniapp/client/index.html` (SVG sprite) | `ui/lib/icons.js` | Icons inlined so no id can collide with the host page. |
| `miniapp/node/server.mjs` | — | Dropped: a side app runs in the renderer and needs no backend. |
| `test/time.test.mjs` | `test/time.test.js` | Same cases against the ES module. |

## Behaviour that changed on purpose

- **No theme toggle.** The host owns light, dark and custom themes through
  `--bt-*` tokens, so the panel follows the host instead of keeping its own.
- **No Node process, no window.** The original served a page from its own
  loopback server; a side app is an ES module in the renderer.
- **The clock tick runs only while the pane is visible and active**, as the host
  requires; the reading is recomputed from the wall clock when it comes back.
- **Storage key** is `ds-bot-plugin-timezone-guard:prefs` instead of the
  original page's key, so nothing can collide with other host storage.
- **The interface stays Chinese**, as upstream documents: the city tables and the
  verdict wording are Chinese.
