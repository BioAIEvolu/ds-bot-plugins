import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply as applyHost, createRouteHandler, THREAD_MAP_ROUTE } from '../index.js'
import { createThreadMapService, chatMapFile } from '../src/host.js'
import { streamLlmFallback } from '../src/utils.js'
import { apply as applyUi } from '../ui/index.js'
import {
  applyBranchCollapse,
  buildHeuristicMap,
  computeFlowGraph,
  fingerprintHash,
  lineageOf,
  mergeTodos,
  parseAiChatMap,
} from '../ui/shared.js'

test('shared graph, summary cleaner, code-fence handling, and closing courtesy filter hold all regressions', () => {
  const turns = [
    { turn: 1, partIndex: 0, sessionId: 'b1', prompt: '这次发布失败的原因是什么？', response: '这次发布失败的原因是签名证书已过期。' },
    { turn: 2, partIndex: 0, sessionId: 'b1', prompt: '顺便看下脚本报错', response: '```bash\nnpm run build\n```\n实际原因是缓存路径权限不足。' },
    { turn: 3, partIndex: 0, sessionId: 'b1', prompt: '还有其他限制吗？', response: '还有什么需要我做的吗？' },
    { turn: 4, partIndex: 0, sessionId: 'b1', prompt: '回到发布流程', response: '证书已过期。' },
  ]
  const map = buildHeuristicMap({ scopeId: 'b1', scopeKind: 'bot', range: 'current', turns })
  assert.equal(map.nodes.length, 4)
  // Non-restatement answer preserved
  assert.match(map.nodes[0].summary, /签名证书已过期/)
  // Code fence stripped so summary picks conclusion after fence
  assert.match(map.nodes[1].summary, /缓存路径权限不足/)
  assert.doesNotMatch(map.nodes[1].summary, /```/)
  // Pure closing courtesy stripped
  assert.equal(map.nodes[2].summary, '')
  // Short substantive answer preserved
  assert.match(map.nodes[3].summary, /证书已过期/)

  const parsed = parseAiChatMap(JSON.stringify({
    origin: { title: '发布排查', summary: '定位证书问题', turn: 1 },
    branches: [
      { id: 'main', label: '主线', status: 'active' },
      { id: 'b1', label: '脚本报错', status: 'merged', forkFromNodeId: 'n1', mergeIntoNodeId: 'n4' },
    ],
    nodes: [
      { id: 'n1', title: '发布失败原因', summary: '证书过期', kind: 'origin', status: 'done', branchId: 'main', parentId: null, turn: 1, partIndex: 0 },
      { id: 'n2', title: '脚本报错', summary: '权限不足', kind: 'branch', status: 'done', branchId: 'b1', parentId: 'n1', turn: 2, partIndex: 0 },
      { id: 'n3', title: '其他限制', summary: '', kind: 'branch', status: 'done', branchId: 'b1', parentId: 'n2', turn: 3, partIndex: 0 },
      { id: 'n4', title: '回到发布', summary: '更新证书', kind: 'merge', status: 'active', branchId: 'main', parentId: 'n1', mergeFromBranchId: 'b1', mergeFromNodeId: 'n3', turn: 4, partIndex: 0 },
    ],
    todos: [{ text: '续签生产证书', done: false, nodeId: 'n4', turn: 4 }],
  }), { scopeId: 'b1', scopeKind: 'bot', range: 'current', turns })

  assert.ok(parsed)
  assert.equal(parsed.nodes[3].kind, 'merge')
  const collapsed = applyBranchCollapse(parsed.nodes, new Set(['b1']))
  assert.equal(collapsed.visibleNodes.length, 3)
  assert.equal(collapsed.hiddenCountByHead.get('n2'), 1)

  const graph = computeFlowGraph(parsed.nodes, { n1: 20, n2: 68, n3: 116, n4: 164 })
  assert.equal(graph.points.length, 4)
  assert.ok(graph.edges.some(e => e.kind === 'fork'))
  assert.ok(graph.edges.some(e => e.kind === 'merge'))
  const lin = lineageOf(parsed.nodes, graph.edges, 'n4')
  assert.ok(lin.nodeIds.has('n1') && lin.nodeIds.has('n3') && lin.nodeIds.has('n4'))
})

test('host plugin registers via ctx.dsBotPlugins + connection.fetch, enforces route guards, stores 0600 in pluginDataDir, and disposes cleanly', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsb-tmap-plugin-'))
  try {
    const pluginDataDir = join(home, 'plugin-data', 'ext_thread-map')
    let registeredPlugin = null
    let registeredRoute = null
    let routeDisposed = false
    let deleteHookRemoved = false
    const deleteHooks = []
    const roomTodos = [{ id: 'rt-1', text: 'Verify staging deploy', done: false }]

    const fakeToken = ['sk', '1234567890abcdef1234567890'].join('-')
    const eventsBySession = {
      b1: [
        { seq: 1, type: 'turn/start', data: { turn: 17 }, time: 1000 },
        { seq: 2, type: 'user/message', data: { content: [{ type: 'text', text: `Check token ${fakeToken}` }] }, time: 1001 },
        { seq: 3, type: 'assistant/message', data: { content: [{ type: 'text', text: 'TODO: Rotate the staging token' }] }, time: 1002 },
        { seq: 4, type: 'turn/end', data: { turn: 17 }, time: 1003 },
      ],
    }

    let readOnlyReason
    const rt = {
      home,
      readOnly: () => readOnlyReason,
      load: async () => {},
      botOf: id => (id === 'b1' ? { id: 'b1', name: 'Chief', sessionId: 'b1', parts: ['b1'] } : undefined),
      roomOf: id => (id === 'r1' ? { id: 'r1', name: 'Launch', sessionId: 'r1', todos: roomTodos } : undefined),
      partsOf: id => (id === 'b1' ? [{ sessionId: 'b1' }] : []),
      chatOwners: new Map([['b1', 'b1']]),
      roomOwners: new Map([['r1', 'r1']]),
      pastOwners: new Map(),
      displayItems: (sid, events, _session, seedTurn) => {
        let curTurn = seedTurn
        const items = []
        for (const ev of events) {
          if (ev.type === 'turn/start') curTurn = ev.data?.turn
          else if (ev.type === 'user/message') items.push({ kind: 'user', seq: ev.seq, turn: curTurn, text: ev.data.content[0].text, time: ev.time })
          else if (ev.type === 'assistant/message') items.push({ kind: 'bot', seq: ev.seq, turn: curTurn, text: ev.data.content[0].text, time: ev.time })
        }
        return items
      },
      teamWriteLease: () => 'lease-1',
      assertTeamWriteLease: () => {},
      onBotDelete: (fn) => {
        deleteHooks.push(fn)
        return () => { deleteHookRemoved = true }
      },
      setRoomTodoDone: async (_roomId, _id, _done) => {
        throw new Error('simulated state.json write failure')
      },
      removeRoomTodo: async (_roomId, _id) => {
        throw new Error('simulated remove failure')
      },
    }

    const ctx = {
      sessionController: {
        page: async ({ address, beforeSeq }) => {
          const all = eventsBySession[address?.sessionId] ?? []
          if (beforeSeq === undefined) {
            return { records: all.slice(1).map(event => ({ event })), hasMore: true }
          }
          // Force >MAX_PAGES_PER_PART (14) backward pages so findSeedTurn triggers
          if (beforeSeq > 2) {
            return { records: [{ event: { seq: beforeSeq - 1, type: 'tool/result', data: {}, time: 1000 } }], hasMore: true }
          }
          return { records: all.slice(0, 1).map(event => ({ event })), hasMore: false }
        },
      },
      connection: {
        fetch: {
          register: (spec) => {
            registeredRoute = spec
            return () => { routeDisposed = true }
          },
        },
      },
      dsBotPlugins: {
        registerPlugin: (spec) => {
          registeredPlugin = spec
          return () => {}
        },
      },
      effect: () => {},
    }

    applyHost(ctx)
    assert.ok(registeredPlugin, 'plugin registers with dsBotPlugins')
    assert.equal(registeredPlugin.id, 'ext:thread-map')

    const disposers = []
    registeredPlugin.mount({
      ctx,
      rt,
      pluginDataDir: () => pluginDataDir,
      onDispose: fn => disposers.push(fn),
    })

    assert.equal(registeredRoute.path, THREAD_MAP_ROUTE)
    assert.deepEqual(registeredRoute.methods, ['POST'])

    const callRoute = async (body, method = 'POST') => {
      const req = new Request(`http://127.0.0.1${THREAD_MAP_ROUTE}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
      })
      const res = await registeredRoute.fetch(req)
      return { status: res.status, json: await res.json() }
    }

    // Method & action & payload guards
    assert.equal((await callRoute({}, 'GET')).status, 405)
    assert.equal((await callRoute({ action: 'evil' })).status, 400)
    assert.equal((await callRoute('x'.repeat(70 * 1024))).status, 400)

    // Read exercises real turn 17 recovery (never fake T1) and secret masking
    const readRes = await callRoute({ action: 'read', payload: { sessionId: 'b1', range: 'current' } })
    assert.equal(readRes.status, 200)
    assert.equal(readRes.json.ok, true)
    const map = readRes.json.value.map
    assert.equal(map.nodes.length, 1)
    assert.equal(map.nodes[0].turn, 17)
    assert.equal(JSON.stringify(map).includes(fakeToken), false)

    // Add + remove to-do persists 0600 inside pluginDataDir with hash-only tombstone (no plaintext retained)
    const secretText = 'Delete secret prod-key-987654321'
    const addRes = await callRoute({ action: 'todo', payload: { sessionId: 'b1', action: 'add', text: secretText } })
    assert.equal(addRes.status, 200)
    const added = addRes.json.value.todos.find(item => item.text === secretText)
    assert.ok(added)

    const remRes = await callRoute({ action: 'todo', payload: { sessionId: 'b1', action: 'remove', id: added.id, text: added.text, source: added.source } })
    assert.equal(remRes.status, 200)
    assert.equal(remRes.json.value.todos.some(item => item.text === secretText), false)

    const filePath = join(pluginDataDir, chatMapFile('b1'))
    const info = await stat(filePath)
    if (process.platform !== 'win32') assert.equal(info.mode & 0o777, 0o600)
    const rawDisk = await readFile(filePath, 'utf8')
    assert.doesNotMatch(rawDisk, /prod-key-987654321/, 'tombstone must not persist deleted plaintext')

    // Read-only mode blocks mutations with 403 while reads remain allowed
    readOnlyReason = 'locked by another window'
    assert.equal((await callRoute({ action: 'todo', payload: { sessionId: 'b1', action: 'add', text: 'blocked' } })).status, 403)
    assert.equal((await callRoute({ action: 'read', payload: { sessionId: 'b1' } })).status, 200)
    readOnlyReason = undefined

    // Room todo failure must propagate (not swallowed)
    const roomRead = await callRoute({ action: 'read', payload: { sessionId: 'r1' } })
    assert.equal(roomRead.status, 200)
    const roomTodo = roomRead.json.value.map.todos.find(item => item.syncedRoomTodoId === 'rt-1')
    assert.ok(roomTodo, 'room todo should be surfaced on group read')
    const failRoom = await callRoute({
      action: 'todo',
      payload: { sessionId: 'r1', action: 'toggle', id: roomTodo.id, source: 'room', syncedRoomTodoId: 'rt-1' },
    })
    assert.equal(failRoom.status, 500)
    assert.equal(failRoom.json.ok, false)

    // Clean teardown disposes route and onBotDelete hook
    for (const fn of disposers) await fn()
    assert.equal(routeDisposed, true)
    assert.equal(deleteHookRemoved, true)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('hash-only tombstones suppress rediscovered heuristic to-dos without storing plaintext', () => {
  const hash = fingerprintHash('Check prod certificate')
  const { visible, stored } = mergeTodos(
    [{ id: 'tm-1', fpHash: hash, dismissed: true, updatedAt: 100 }],
    [{ text: 'Check prod certificate', source: 'heuristic' }],
    { now: 200 },
  )
  assert.equal(visible.length, 0)
  assert.equal(stored[0].text, undefined)
  assert.equal(stored[0].fpHash, hash)
})

test('UI plugin registers ONLY into sidebar.right.pane.tab with teamOnly, localized label, and safe CSS', () => {
  const styles = []
  const slots = []
  let activeLang = 'zh'
  const mockReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: init => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useMemo: fn => fn(),
    useCallback: fn => fn,
    useRef: init => ({ current: init }),
  }
  const mockLocale = {
    getLocale: () => ({ active: activeLang }),
    subscribe: () => () => {},
  }
  applyUi({
    get: name => (name === 'react' ? mockReact : name === 'locale' ? mockLocale : undefined),
    style: css => styles.push(css),
    slot: (spec, component) => slots.push({ spec, component }),
  })

  assert.equal(styles.length, 1)
  assert.doesNotMatch(styles[0], /url\(|@import/i, 'CSS must contain no remote fetches')
  assert.match(styles[0], /--bt-main/, 'CSS uses DS Bot native --bt-* tokens')

  assert.equal(slots.length, 1)
  assert.equal(slots[0].spec.name, 'sidebar.right.pane.tab')
  assert.equal(slots[0].spec.id, 'thread-map')
  assert.equal(slots[0].spec.meta.teamOnly, true)
  assert.equal(slots[0].spec.meta.label(), '对话脉络')
  activeLang = 'en'
  assert.equal(slots[0].spec.meta.label(), 'Thread map')

  // Render empty non-team fallback cleanly without crashing
  const emptyTree = slots[0].component({
    sessionId: 'classic-1',
    team: { useRoster: sel => sel({ byId: {}, roomsById: {} }) },
    actions: {},
    visible: true,
    active: true,
  })
  assert.equal(emptyTree.props.className, 'dsb-tmap')
})

test('streamLlmFallback exposes blocks() and maps abort/timeout errors to aborted finish', async () => {
  const okRes = await streamLlmFallback({
    llm: {
      async *stream() {
        yield { type: 'text-delta', delta: '{"ok":' }
        yield { type: 'text', text: 'true}' }
        yield { type: 'finish', finish: { kind: 'stop' } }
      },
    },
  }, {})
  assert.equal(typeof okRes.blocks, 'function')
  assert.deepEqual(okRes.blocks(), [{ type: 'text', text: '{"ok":true}' }])
  assert.equal(okRes.finish.kind, 'stop')

  const abortedRes = await streamLlmFallback({
    llm: {
      async *stream() {
        const err = new Error('Timed out')
        err.name = 'TimeoutError'
        throw err
      },
    },
  }, {})
  assert.equal(typeof abortedRes.blocks, 'function')
  assert.deepEqual(abortedRes.blocks(), [])
  assert.equal(abortedRes.finish.kind, 'aborted')

  // Stream that finishes normally after signal is already aborted must not accept partial output
  const ac = new AbortController()
  const postAbortRes = await streamLlmFallback({
    llm: {
      async *stream() {
        yield { type: 'text-delta', delta: '{"partial":' }
        ac.abort()
      },
    },
  }, { signal: ac.signal })
  assert.deepEqual(postAbortRes.blocks(), [])
  assert.equal(postAbortRes.finish.kind, 'aborted')
})

test('mergeTodos reconciles authoritative room done state and clears removed syncedRoomTodoId', () => {
  const { visible } = mergeTodos(
    [
      { id: 'u1', text: 'Shared item', done: false, source: 'user', syncedRoomTodoId: 'rt-1' },
      { id: 'u2', text: 'Deleted on room', done: false, source: 'user', syncedRoomTodoId: 'rt-gone' },
    ],
    [],
    { roomTodos: [{ id: 'rt-1', text: 'Shared item', done: true }], now: 300 },
  )
  const u1 = visible.find(item => item.id === 'u1')
  const u2 = visible.find(item => item.id === 'u2')
  assert.equal(u1?.done, true)
  assert.equal(u1?.syncedRoomTodoId, 'rt-1')
  assert.equal(u2?.syncedRoomTodoId, null)
})

test('legacy chat-map migration, onRoomDelete cleanup, post-load readOnly guard, streaming 64 KiB cap, and heuristic tombstone persistence', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsb-tmap-mig-'))
  try {
    const legacyDir = join(home, 'chat-map')
    const pluginDataDir = join(home, 'plugin-data', 'ext_thread-map')
    await mkdir(legacyDir, { recursive: true })
    await writeFile(join(legacyDir, chatMapFile('r1')), JSON.stringify({
      version: 1,
      maps: {},
      todos: [{ id: 'u1', text: 'Migrated manual todo', done: false, source: 'user', createdAt: 1, updatedAt: 1 }],
    }), 'utf8')

    let roomAlive = true
    let roomDeleteHook = null
    let roomDeleteDisposed = false
    let readOnlyAfterLoad = false
    let readOnlyNow = undefined

    const rt = {
      home,
      readOnly: () => readOnlyNow,
      load: async () => { if (readOnlyAfterLoad) readOnlyNow = 'locked after load' },
      botOf: id => (id === 'b1' ? { id: 'b1', name: 'Chief', sessionId: 'b1', parts: ['b1'] } : undefined),
      roomOf: id => (id === 'r1' && roomAlive ? { id: 'r1', name: 'Launch', sessionId: 'r1', todos: [] } : undefined),
      partsOf: id => (id === 'b1' ? [{ sessionId: 'b1' }] : []),
      chatOwners: new Map([['b1', 'b1']]),
      roomOwners: new Map([['r1', 'r1']]),
      pastOwners: new Map(),
      onRoomDelete: (fn) => {
        roomDeleteHook = fn
        return () => { roomDeleteDisposed = true }
      },
    }
    const service = createThreadMapService({ ctx: {}, rt, dataDir: pluginDataDir })
    const handler = createRouteHandler({ service, rt })

    // 1. Legacy manual to-do is migrated on read
    const readRes = await handler(new Request(`http://127.0.0.1${THREAD_MAP_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'read', payload: { sessionId: 'r1' } }),
    }))
    assert.equal(readRes.status, 200)
    const readJson = await readRes.json()
    assert.ok(readJson.value.map.todos.some(item => item.text === 'Migrated manual todo'))

    // 1b. Unchecking an unpersisted completed heuristic todo after a manual todo exists flips to done:false on first toggle
    const uncheckRes = await handler(new Request(`http://127.0.0.1${THREAD_MAP_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'todo',
        payload: {
          sessionId: 'r1',
          action: 'toggle',
          id: 'h-done-1',
          text: 'Completed heuristic checklist item',
          done: false,
          source: 'heuristic',
        },
      }),
    }))
    assert.equal(uncheckRes.status, 200)
    const uncheckJson = await uncheckRes.json()
    const unchecked = uncheckJson.value.todos.find(item => item.id === 'h-done-1')
    assert.equal(unchecked?.done, false)

    // 2. Removing a heuristic todo persists a hash-only tombstone without plaintext
    const secretTodo = 'Rotate heuristic secret-998877'
    const remRes = await handler(new Request(`http://127.0.0.1${THREAD_MAP_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'todo', payload: { sessionId: 'r1', action: 'remove', id: 'h-1', text: secretTodo, source: 'heuristic' } }),
    }))
    assert.equal(remRes.status, 200)
    const savedRaw = await readFile(join(pluginDataDir, chatMapFile('r1')), 'utf8')
    assert.doesNotMatch(savedRaw, /secret-998877/)
    assert.match(savedRaw, /"fpHash":/)

    // 3. Post-load readOnly transition blocks write actions with 403
    readOnlyAfterLoad = true
    const roRes = await handler(new Request(`http://127.0.0.1${THREAD_MAP_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'todo', payload: { sessionId: 'r1', action: 'add', text: 'blocked' } }),
    }))
    assert.equal(roRes.status, 403)
    readOnlyAfterLoad = false
    readOnlyNow = undefined

    // 4. Streaming body cap aborts oversized chunked stream without buffering whole payload
    let chunksPulled = 0
    const stream = new ReadableStream({
      pull(controller) {
        chunksPulled += 1
        controller.enqueue(new Uint8Array(20 * 1024).fill(97))
        if (chunksPulled >= 20) controller.close()
      },
    })
    const bigReq = new Request(`http://127.0.0.1${THREAD_MAP_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    })
    const bigRes = await handler(bigReq)
    assert.equal(bigRes.status, 400)
    assert.ok(chunksPulled <= 5, `expected early stream abort, pulled ${chunksPulled} chunks`)

    // 5. onRoomDelete removes both pluginDataDir file and legacy file
    assert.equal(typeof roomDeleteHook, 'function')
    roomAlive = false
    await roomDeleteHook('r1')
    await assert.rejects(() => stat(join(pluginDataDir, chatMapFile('r1'))), { code: 'ENOENT' })
    await assert.rejects(() => stat(join(legacyDir, chatMapFile('r1'))), { code: 'ENOENT' })

    await service.dispose()
    assert.equal(roomDeleteDisposed, true)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
