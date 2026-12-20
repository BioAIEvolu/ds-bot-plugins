# dsbot-thread-map

Standalone DS Bot Side App / Mini App plugin that adds **Thread Map (对话脉络)** under the right sidebar **`+`** menu:

- **Starting goal** pinned at the top of long conversations
- **Branch / merge flowchart timeline** with click-to-jump navigation to exact chat messages
- **Leftover to-do checklist** with one-click insert to chat composer and optional group to-do sync

## Architecture

- **Host plugin (`index.js` + `src/host.js`)**: registers via `ctx.dsBotPlugins.registerPlugin(...)` and serves authenticated `POST /api/dsbot-thread-map` over `ctx.connection.fetch.register`. Persists per-scope maps atomically (`0600`) under `pluginHost.pluginDataDir()`.
- **UI plugin (`ui/index.js` + `ui/shared.js`)**: declared via `package.json` `"dsBot": { "ui": { "entry": "./ui/index.js" } }`, registers solely into `sidebar.right.pane.tab` (`teamOnly: true`) so it appears only inside the right sidebar `+` menu — zero chat-header chrome, zero core coupling.

## Install locally in DS Bot

1. Open **Settings → Plugins → Add → DSH package** and enter the package name or local folder path (e.g., `./dsbot-thread-map`).
2. Open any Bot or group chat, open the right sidebar, and click **`+` → Thread map (对话脉络)**.

## Test

```bash
npm test
```
