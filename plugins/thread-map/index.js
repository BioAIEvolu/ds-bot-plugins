// DS Bot native plugin entry for Thread Map (Side App / Mini App).
// Host half: registers via `ctx.dsBotPlugins.registerPlugin(...)` and mounts
// its own authenticated Fetch route `POST /api/dsbot-thread-map` on `ctx.connection`.
// UI half: declared in package.json `dsBot.ui` (`./ui/index.js`) and registered
// into `sidebar.right.pane.tab` so it appears cleanly under the right sidebar `+` button.
import { createThreadMapService } from './src/host.js'

export const name = 'dsbot-thread-map'
export const inject = {
  dsBotPlugins: { required: true },
  connection: { required: true },
  sessionController: { required: false },
  llm: { required: false },
}

export const THREAD_MAP_ROUTE = '/api/dsbot-thread-map'
const MAX_BODY_BYTES = 64 * 1024
const ACTIONS = new Map([
  ['read', { endpoint: 'chat-map-read', readOnly: true }],
  ['analyze', { endpoint: 'chat-map-analyze', readOnly: false }],
  ['cancel', { endpoint: 'chat-map-cancel', readOnly: false }],
  ['todo', { endpoint: 'chat-map-todo', readOnly: false }],
  ['reset', { endpoint: 'chat-map-reset', readOnly: false }],
])

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

async function readBoundedText(request) {
  const rawLen = request.headers?.get?.('content-length')
  if (rawLen !== null && rawLen !== undefined && rawLen !== '') {
    const declared = Number(rawLen)
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      throw Object.assign(new Error('Request payload exceeds the 64 KiB limit.'), { code: 'bot/invalid' })
    }
  }
  if (request.body && typeof request.body.getReader === 'function') {
    const reader = request.body.getReader()
    const chunks = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        total += value.byteLength
        if (total > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => {})
          throw Object.assign(new Error('Request payload exceeds the 64 KiB limit.'), { code: 'bot/invalid' })
        }
        chunks.push(value)
      }
    } finally {
      try { reader.releaseLock() } catch { /* ignore */ }
    }
    return Buffer.concat(chunks.map(chunk => Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))).toString('utf8')
  }
  const raw = await request.text()
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
    throw Object.assign(new Error('Request payload exceeds the 64 KiB limit.'), { code: 'bot/invalid' })
  }
  return raw
}

async function readBoundedJson(request) {
  const raw = await readBoundedText(request)
  if (raw.trim() === '') return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw Object.assign(new Error('Request body must be a JSON object.'), { code: 'bot/invalid' })
    }
    return parsed
  } catch (error) {
    if (error?.code === 'bot/invalid') throw error
    throw Object.assign(new Error('Invalid JSON payload.'), { code: 'bot/invalid' })
  }
}

export function createRouteHandler({ service, rt }) {
  return async (request) => {
    if (request.method !== 'POST') {
      return jsonResponse({ ok: false, error: { code: 'bot/invalid', message: 'Method not allowed.' } }, 405)
    }
    try {
      const body = await readBoundedJson(request)
      const actionKey = typeof body.action === 'string' ? body.action.trim() : ''
      const spec = ACTIONS.get(actionKey)
      if (!spec) {
        return jsonResponse({ ok: false, error: { code: 'bot/invalid', message: `Unknown thread-map action "${actionKey}".` } }, 400)
      }
      await rt?.load?.()
      const isReadOnly = typeof rt?.readOnly === 'function' ? rt.readOnly() !== undefined : rt?.readOnly === true
      if (!spec.readOnly && isReadOnly) {
        return jsonResponse({ ok: false, error: { code: 'bot/read-only', message: 'This window is read-only.' } }, 403)
      }
      const value = await service.handleEndpoint(spec.endpoint, body.payload ?? {}, request.signal)
      return jsonResponse({ ok: true, value }, 200)
    } catch (error) {
      const code = typeof error?.code === 'string' && error.code ? error.code : 'thread-map/error'
      const status = code === 'bot/invalid' ? 400
        : code === 'bot/read-only' ? 403
          : code === 'bot/not-found' ? 404
            : code === 'bot/refused' ? 409
              : 500
      return jsonResponse({
        ok: false,
        error: { code, message: error?.message || String(error) },
      }, status)
    }
  }
}

export function apply(ctx) {
  let unregisterPlugin = null
  const register = () => {
    if (unregisterPlugin) return
    const plugins = ctx.dsBotPlugins ?? ctx.get?.('dsBotPlugins')
    if (!plugins || typeof plugins.registerPlugin !== 'function') return
    unregisterPlugin = plugins.registerPlugin({
      id: 'ext:thread-map',
      name: 'Thread Map',
      description: 'Branching conversation timeline, click-to-jump navigation, and leftover to-dos under the right sidebar + menu.',
      version: '0.1.0',
      category: 'productivity',
      packageName: 'dsbot-thread-map',
      supportsPerBot: false,
      locales: {
        zh: {
          name: '对话脉络',
          description: '在右侧边栏 + 号打开对话流程图，追踪初始目标、话题分叉收拢、点击跳转与遗留待办。',
        },
      },
      mount(host) {
        const connection = host.ctx?.connection ?? ctx.connection ?? ctx.get?.('connection')
        const dataDir = typeof host.pluginDataDir === 'function' ? host.pluginDataDir() : undefined
        const service = createThreadMapService({
          ctx: host.ctx ?? ctx,
          rt: host.rt,
          dataDir,
        })
        let stopRoute = null
        if (typeof connection?.fetch?.register === 'function') {
          stopRoute = connection.fetch.register({
            path: THREAD_MAP_ROUTE,
            methods: ['POST'],
            requestBody: 'streaming',
            fetch: createRouteHandler({ service, rt: host.rt }),
          })
        } else {
          host.rt?.warn?.('dsbot-thread-map: connection.fetch.register unavailable; route disabled')
        }
        host.onDispose(async () => {
          try { stopRoute?.() } catch { /* ignore */ }
          await service.dispose()
        })
      },
    })
  }

  register()
  const offService = ctx.on?.('internal/service', (key) => {
    if (key === 'dsBotPlugins' && !unregisterPlugin) register()
  })
  ctx.effect?.(() => () => {
    try { offService?.() } catch { /* ignore */ }
    try { unregisterPlugin?.() } catch { /* ignore */ }
    unregisterPlugin = null
  }, 'dsbot-thread-map')
}
