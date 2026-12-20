// Pure Thread Map model: schema normalization, deterministic local timeline &
// branch/merge heuristics, AI JSON response parsing anchored to real turns,
// to-do deduplication/merging, and SVG Bézier flow-graph geometry.
// Shared by host (`src/host/chat-map.js`) and client (`src/client/chat-map-app.js`).

export const CHAT_MAP_VERSION = 1
export const CHAT_MAP_MARKER = 'ds-bot/chat-map'
export const MAX_LANES = 3
export const MAX_NODES = 60
export const MAX_TODOS = 80
export const MAX_DISMISSED = 120

const VALID_KINDS = new Set(['origin', 'step', 'branch', 'merge', 'decision', 'open'])
const VALID_STATUSES = new Set(['done', 'active', 'open', 'parked'])
const VALID_BRANCH_STATUSES = new Set(['active', 'merged', 'open', 'parked'])
const VALID_TODO_SOURCES = new Set(['ai', 'heuristic', 'session', 'room', 'user'])

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'will', 'would',
  'could', 'should', 'about', 'what', 'when', 'where', 'which', 'their', 'there',
  'then', 'than', 'into', 'just', 'like', 'also', 'some', 'more', 'very', 'here',
  'been', 'were', 'they', 'them', 'your', 'please', 'help', 'make', 'need', 'want',
  'does', 'dont', 'cant', 'wont', 'lets', 'okay', 'sure', 'thanks', 'thank',
])

const CJK_STOP_CHAR = /[的了是在我你他她它这那有和与也就都还把被让给对从到吧呢啊吗呀哦嘛个下上中里]/u

const CONTINUATION_RE = /^(?:ok(?:ay)?|yes|yep|yeah|no|nope|sure|thanks|thank you|go ahead|continue|proceed|looks good|lgtm|nice|great|done|next|try again|retry|好的|好|行|可以|嗯|谢谢|感谢|继续|接着|再试试|重试|明白了|收到|没问题|就这样|对|是的|不是)[!！。.,，?？\s]*$/iu

const BRANCH_START_RE = /^(?:btw\b|by the way\b|side note\b|quick question\b|off[- ]?topic\b|separately\b|unrelated\b|tangent\b|before we forget\b|one more thing\b|also[,]?\s+(?:can|could|quick|unrelated)|顺便|对了|另外(?:问|看|有|说)?|题外话|插一句|插个话|先问(?:一?个|下)|先看(?:一?下)|换个话题|岔开(?:一下|说)?|稍微偏一下|暂停一下|顺带)/iu

const MERGE_BACK_RE = /^(?:back to\b|anyway[s]?\b|returning to\b|resuming\b|resume\b|ok(?:ay)?[,]?\s+back\b|now back\b|getting back\b|回到|说回|回到刚才|回到之前|继续刚才|继续之前|接着刚才|拉回来|回归(?:正题|主线)|收回来|主线继续|回到正题|切回)/iu

const DECISION_RE = /(?:decided\s+to|let'?s\s+go\s+with|settled\s+on|final\s+decision|conclusion:|agreed\s+to|we'?ll\s+use|拍板|定下来|就按这个|结论[：:]|确定(?:采用|使用|方案)|最终方案|决定(?:采用|改用|先做))/iu

const TODO_CUE_RE = /^(?:(?:todo|fixme|action|follow[- ]?up|next step|remaining|leftover|reminder)\s*[:：-]\s*|待办\s*[:：]\s*|遗留(?:事项|问题)?\s*[:：]\s*|后续(?:需要|再|记得|待)?\s*[:：]?\s*|稍后(?:需要|再|记得)?\s*|别忘了\s*|记得(?:之后|后面|回头|再)?\s*|回头(?:再|把)?\s*|还需要\s*|尚未\s*|remember to\s+|don'?t forget to\s+|still need to\s+|need to later\s+|follow up on\s+|we should also\s+)/iu

const CHECKBOX_OPEN_RE = /^\s*(?:[-*+]|\d+\.)\s+\[\s\]\s+(.+)$/
const CHECKBOX_DONE_RE = /^\s*(?:[-*+]|\d+\.)\s+\[[xX]\]\s+(.+)$/
const QUESTION_DEFERRED_RE = /(?:later|afterwards|follow[- ]?up|pending|unresolved|todo|稍后|回头|待定|待确认|以后再|后续再|先记着|先放着|还没修|还没测|未解决|未完成)/iu
const INLINE_TODO_RE = /(?:^|[。！？.!?\n]\s*)(?:(?:TODO|FIXME)\s*[:：]\s*|(?:待办|遗留(?:事项|问题)?|后续待办)\s*[:：]\s*)(.+?)(?=(?:[。！？\n]|[.!?](?:\s|$)|$))/giu

function toOptionalInt(value) {
  if (Number.isInteger(value)) return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^-?\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10)
      if (Number.isSafeInteger(parsed)) return parsed
    }
  }
  return null
}

function latestTurnOf(ordered) {
  const current = ordered.filter(item => item.isCurrentPart !== false)
  const pool = current.length > 0 ? current : ordered
  return pool.reduce((best, item) => (
    Number.isInteger(item.turn) && (best === null || item.turn > best) ? item.turn : best
  ), null)
}

export function clipText(raw, max = 120) {
  const clean = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, Math.max(1, max - 1)).trimEnd()}…`
}

export function cleanSentence(raw, max = 96) {
  const text = String(raw ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[#>*\-\d.\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (text === '') return ''
  const firstBreak = text.search(/[。！？\n]|(?:\.\s)/)
  const base = firstBreak > 8 && firstBreak <= max ? text.slice(0, firstBreak).trim() : text
  return clipText(base, max)
}

export function normalizeFingerprint(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[`*_~[\]()#>*.,!?;:'"“”‘’。，！？；：、\-\s]+/g, '')
    .trim()
}

/**
 * Pure non-reversible 64-bit fingerprint hash so dismissed tombstones match
 * without retaining deleted to-do plaintext on disk.
 */
export function fingerprintHash(text) {
  const fp = normalizeFingerprint(text)
  if (!fp) return ''
  let h1 = 0x811c9dc5
  let h2 = 0x6c62272e
  for (let i = 0; i < fp.length; i += 1) {
    const code = fp.charCodeAt(i)
    h1 ^= code
    h1 = Math.imul(h1, 0x01000193) >>> 0
    h2 ^= code ^ (i & 0xff)
    h2 = Math.imul(h2, 0x9e3779b1) >>> 0
  }
  return `h_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}

export function tokenize(text) {
  const source = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .toLowerCase()
  const tokens = new Set()
  for (const match of source.matchAll(/[a-z0-9_/-]{2,}/g)) {
    const word = match[0].replace(/^[_/-]+|[_/-]+$/g, '')
    if (word.length >= 2 && !STOP_WORDS.has(word) && !/^\d+$/.test(word)) {
      tokens.add(word)
    }
  }
  for (const match of source.matchAll(/\p{Script=Han}+/gu)) {
    const chars = [...match[0]].filter(ch => !CJK_STOP_CHAR.test(ch))
    if (chars.length === 1) continue
    for (let i = 0; i < chars.length - 1; i += 1) {
      tokens.add(chars[i] + chars[i + 1])
    }
  }
  return tokens
}

function similarity(a, b) {
  if (!a || !b || a.size === 0 || b.size === 0) return 0
  let common = 0
  const smaller = a.size <= b.size ? a : b
  const larger = a.size <= b.size ? b : a
  for (const tok of smaller) {
    if (larger.has(tok)) common += 1
  }
  if (common === 0) return 0
  const jaccard = common / (a.size + b.size - common)
  const overlap = common / Math.min(a.size, b.size)
  return jaccard * 0.45 + overlap * 0.55
}

function addTokens(target, source, limit = 140) {
  if (!source) return
  for (const tok of source) {
    if (target.size >= limit) break
    target.add(tok)
  }
}

const LEAD_FILLER_RE = /^(?:请帮我|麻烦帮我|可以帮我|能不能帮我|帮我|麻烦|请问|问一下|问下|看一下|看下|那先|先把|先帮我|please\s+(?:help me\s+)?|can you\s+|could you\s+|help me\s+)/iu
const REPLY_FILLER_RE = /^(?:好的|好|收到|明白了|没问题|可以|嗯|ok(?:ay)?|sure|got it|understood)[,，:：!！.\s]+/iu
const CLOSING_COURTESY_RE = /^(?:(?:anything else(?:\s+i can help with)?|let me know if (?:you need|there(?:'s| is)) anything(?: else)?|is there anything else(?:\s+i can help with)?|how else can i help(?:\s+you)?)|(?:还有(?:别的|其他|什么)(?:需要(?:我(?:做|帮|处理|看|盯))?|要我(?:帮|做|处理|看|盯)|可以帮(?:你)?)(?:的)?(?:吗|么)?|需要我继续(?:做|处理|帮)?(?:吗|么)?|有需要随时告诉我))[?？!！。.\s]*$/iu

function stripPivotPrefix(text) {
  return String(text ?? '')
    .replace(BRANCH_START_RE, '')
    .replace(MERGE_BACK_RE, '')
    .replace(/^(?:的|那个|这个|一下|下|[,，:：、\s-])+/, '')
    .replace(LEAD_FILLER_RE, '')
    .replace(/^[，,：:\s]+/, '')
    .trim()
}

function conciseClause(raw, max = 38) {
  const cleaned = cleanSentence(raw, max * 2)
  if (!cleaned) return ''
  const clauseBreak = cleaned.search(/[，,;；。！？!?]/)
  const base = clauseBreak >= 8 && clauseBreak <= max ? cleaned.slice(0, clauseBreak).trim() : cleaned
  return clipText(base, max)
}

function makeTitleFromTurn(turn, fallbackIndex) {
  const prompt = conciseClause(stripPivotPrefix(turn?.prompt ?? '') || turn?.prompt || '', 38)
  if (prompt) return prompt
  const response = conciseClause(String(turn?.response ?? '').replace(REPLY_FILLER_RE, ''), 38)
  if (response) return response
  return `Turn ${Number.isInteger(turn?.turn) ? turn.turn : fallbackIndex + 1}`
}

function makeSummaryFromTurn(turn, title) {
  const titleFp = normalizeFingerprint(title)
  const strippedPrompt = stripPivotPrefix(turn?.prompt ?? '') || String(turn?.prompt ?? '')
  const promptFp = normalizeFingerprint(strippedPrompt)
  const rawReply = String(turn?.response ?? '').trim()
  if (rawReply && !CONTINUATION_RE.test(rawReply)) {
    const lines = rawReply
      .replace(/```[\s\S]*?```/g, '\n')
      .split(/\r?\n/)
      .map(line => cleanSentence(line.replace(REPLY_FILLER_RE, ''), 68))
      .filter((line) => {
        if (!line || CONTINUATION_RE.test(line) || CLOSING_COURTESY_RE.test(line)) return false
        const fp = normalizeFingerprint(line)
        return fp.length >= 2 && fp !== titleFp && fp !== promptFp
      })
    if (lines.length > 0) return lines[0]
  }
  const prompt = cleanSentence(strippedPrompt, 68)
  const cleanPromptFp = normalizeFingerprint(prompt)
  if (prompt && cleanPromptFp.length >= 6 && cleanPromptFp !== titleFp && (!titleFp || !cleanPromptFp.includes(titleFp))) {
    return prompt
  }
  return ''
}

function extractTurnTodoCandidates(turn) {
  const out = []
  const seen = new Set()
  const push = (raw, done = false) => {
    const text = clipText(
      String(raw ?? '')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/^\s*[-*+•]\s+/, '')
        .replace(/\s+/g, ' ')
        .trim(),
      140,
    )
    const fp = normalizeFingerprint(text)
    if (fp.length < 4 || seen.has(fp)) return
    seen.add(fp)
    out.push({ text, done })
  }
  const chunks = [turn?.prompt ?? '', turn?.response ?? '']
  for (const chunk of chunks) {
    let inFence = false
    for (const rawLine of String(chunk).split(/\r?\n/)) {
      const trimmed = rawLine.trim()
      if (trimmed.startsWith('```')) {
        inFence = !inFence
        continue
      }
      if (inFence || trimmed === '') continue
      const openBox = CHECKBOX_OPEN_RE.exec(rawLine)
      if (openBox) {
        push(openBox[1], false)
        continue
      }
      const doneBox = CHECKBOX_DONE_RE.exec(rawLine)
      if (doneBox) {
        push(doneBox[1], true)
        continue
      }
      const lineBody = trimmed.replace(/^(?:[-*+•]|\d+\.)\s+/, '')
      if (lineBody.length >= 6 && lineBody.length <= 180 && TODO_CUE_RE.test(lineBody)) {
        const cleaned = lineBody.replace(/^(?:todo|fixme|action|follow[- ]?up|next step|remaining|leftover|reminder|待办|遗留(?:事项|问题)?)\s*[:：-]\s*/iu, '').trim()
        if (cleaned.length >= 4) {
          push(cleaned, false)
          continue
        }
      }
      for (const match of lineBody.matchAll(INLINE_TODO_RE)) {
        const body = String(match[1] ?? '').trim()
        if (body.length >= 4) push(body, false)
      }
    }
  }
  return out
}

function makeTodoId(prefix, fp, index) {
  let hash = 2166136261
  const input = `${prefix}:${fp || index}`
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `${prefix}_${(hash >>> 0).toString(36)}`
}

/**
 * Merge newly extracted to-dos with previously persisted user state.
 * User-added items, checked toggles, dismissed tombstones, and room-todo links survive refreshes.
 */
export function mergeTodos(existingTodos = [], extracted = [], { roomTodos = [], now = Date.now() } = {}) {
  const prevList = Array.isArray(existingTodos) ? existingTodos : []
  const dismissedByHash = new Map()
  const prevByFp = new Map()
  const prevByRoomId = new Map()
  const userItems = []

  for (const item of prevList) {
    if (!item || typeof item !== 'object') continue
    if (item.dismissed === true) {
      const fpHash = typeof item.fpHash === 'string' && item.fpHash
        ? item.fpHash
        : fingerprintHash(clipText(item.text ?? '', 180))
      if (fpHash) {
        dismissedByHash.set(fpHash, {
          id: typeof item.id === 'string' && item.id ? item.id : `dm_${fpHash.slice(2, 12)}`,
          fpHash,
          dismissed: true,
          updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : now,
        })
      }
      continue
    }
    const text = clipText(item.text, 180)
    const fp = normalizeFingerprint(text)
    if (!text) continue
    const normalized = {
      id: typeof item.id === 'string' && item.id ? item.id : makeTodoId('td', fp, prevByFp.size),
      text,
      done: item.done === true,
      source: VALID_TODO_SOURCES.has(item.source) ? item.source : 'heuristic',
      nodeId: typeof item.nodeId === 'string' && item.nodeId ? item.nodeId : null,
      turn: Number.isInteger(item.turn) ? item.turn : null,
      sessionId: typeof item.sessionId === 'string' && item.sessionId ? item.sessionId : null,
      messageId: typeof item.messageId === 'string' && item.messageId ? item.messageId : null,
      snippet: clipText(item.snippet ?? '', 120),
      syncedRoomTodoId: typeof item.syncedRoomTodoId === 'string' && item.syncedRoomTodoId ? item.syncedRoomTodoId : null,
      createdAt: Number.isFinite(item.createdAt) ? item.createdAt : now,
      updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : now,
    }
    if (normalized.syncedRoomTodoId) prevByRoomId.set(normalized.syncedRoomTodoId, normalized)
    if (normalized.source === 'user') userItems.push(normalized)
    if (fp && !prevByFp.has(fp)) prevByFp.set(fp, normalized)
  }

  const out = []
  const seenFp = new Set()

  const addEntry = (entry) => {
    const text = clipText(entry?.text, 180)
    const fp = normalizeFingerprint(text)
    if (!fp || seenFp.has(fp)) return
    if (entry.source !== 'user' && entry.source !== 'room' && dismissedByHash.has(fingerprintHash(text))) return
    const prev = (entry.syncedRoomTodoId ? prevByRoomId.get(entry.syncedRoomTodoId) : undefined) ?? prevByFp.get(fp)
    seenFp.add(fp)
    out.push({
      id: prev?.id ?? (typeof entry.id === 'string' && entry.id ? entry.id : makeTodoId(entry.source === 'room' ? 'rt' : 'td', fp, out.length)),
      text: prev?.source === 'user' ? prev.text : text,
      done: (entry.source === 'room' || entry._roomSynced === true) ? entry.done === true : (prev ? prev.done : entry.done === true),
      source: prev?.source === 'user' ? 'user' : (VALID_TODO_SOURCES.has(entry.source) ? entry.source : 'heuristic'),
      nodeId: entry.nodeId ?? prev?.nodeId ?? null,
      turn: Number.isInteger(entry.turn) ? entry.turn : (prev?.turn ?? null),
      sessionId: entry.sessionId ?? prev?.sessionId ?? null,
      messageId: entry.messageId ?? prev?.messageId ?? null,
      snippet: clipText(entry.snippet || prev?.snippet || '', 120),
      syncedRoomTodoId: entry._clearRoomSync === true ? null : (entry.syncedRoomTodoId ?? prev?.syncedRoomTodoId ?? null),
      createdAt: prev?.createdAt ?? now,
      updatedAt: prev?.updatedAt ?? now,
    })
  }

  const hasRoomTodos = Array.isArray(roomTodos)
  const roomById = new Map()
  const roomByFp = new Map()
  if (hasRoomTodos) {
    for (const rtItem of roomTodos) {
      if (!rtItem || typeof rtItem !== 'object' || typeof rtItem.text !== 'string') continue
      const rtFp = normalizeFingerprint(clipText(rtItem.text, 180))
      if (typeof rtItem.id === 'string' && rtItem.id) roomById.set(rtItem.id, rtItem)
      if (rtFp && !roomByFp.has(rtFp)) roomByFp.set(rtFp, rtItem)
    }
  }

  // Keep user-created items first so manual notes are never dropped on budget caps.
  // When reconciling against live group to-dos, let the authoritative room item drive
  // `done` and clear dangling `syncedRoomTodoId` values if the room item was removed.
  for (const item of userItems) {
    if (hasRoomTodos && item.syncedRoomTodoId) {
      const liveRoom = roomById.get(item.syncedRoomTodoId) ?? roomByFp.get(normalizeFingerprint(item.text))
      if (liveRoom) {
        addEntry({
          ...item,
          done: liveRoom.done === true,
          syncedRoomTodoId: typeof liveRoom.id === 'string' && liveRoom.id ? liveRoom.id : item.syncedRoomTodoId,
          _roomSynced: true,
        })
      } else {
        addEntry({ ...item, syncedRoomTodoId: null, _clearRoomSync: true })
      }
    } else {
      addEntry(item)
    }
  }

  // Include active shared room to-dos when inspecting a group chat.
  for (const rtItem of Array.isArray(roomTodos) ? roomTodos : []) {
    if (!rtItem || typeof rtItem !== 'object' || typeof rtItem.text !== 'string') continue
    const fpHash = fingerprintHash(clipText(rtItem.text, 180))
    if (fpHash && dismissedByHash.has(fpHash) && rtItem.done === true) continue
    addEntry({
      text: rtItem.text,
      done: rtItem.done === true,
      source: 'room',
      syncedRoomTodoId: typeof rtItem.id === 'string' ? rtItem.id : null,
      createdAt: Number.isFinite(rtItem.createdAt) ? rtItem.createdAt : now,
    })
  }

  for (const item of Array.isArray(extracted) ? extracted : []) {
    if (out.length >= MAX_TODOS) break
    addEntry(item)
  }

  // Carry forward previously ticked extracted items if user completed them and they stay relevant.
  for (const prev of prevList) {
    if (out.length >= MAX_TODOS) break
    if (!prev || prev.dismissed === true || prev.source === 'user' || prev.source === 'room') continue
    if (prev.done !== true) continue
    const fp = normalizeFingerprint(prev.text)
    if (!fp || seenFp.has(fp)) continue
    const normalized = prevByFp.get(fp)
    if (!normalized) continue
    seenFp.add(fp)
    out.push(normalized)
  }

  const tombstones = [...dismissedByHash.values()].slice(-MAX_DISMISSED)
  return {
    visible: out.slice(0, MAX_TODOS),
    stored: [...out.slice(0, MAX_TODOS), ...tombstones],
  }
}

export function visibleTodosOf(todos) {
  if (!Array.isArray(todos)) return []
  return todos.filter(item => item && typeof item === 'object' && item.dismissed !== true && typeof item.text === 'string' && item.text.trim() !== '')
}

export function fingerprintTurns(turns) {
  if (!Array.isArray(turns) || turns.length === 0) return 'empty'
  let hash = 0x811c9dc5
  const mix = (str) => {
    for (let i = 0; i < str.length; i += 1) {
      hash ^= str.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193) >>> 0
    }
  }
  for (const item of turns) {
    mix(`${item?.sessionId ?? ''}|${item?.partIndex ?? 0}|${item?.turn ?? ''}|${item?.messageId ?? ''}|${(item?.prompt ?? '').length}|${(item?.response ?? '').length}\n`)
  }
  const last = turns.at(-1)
  const first = turns[0]
  return `${turns.length}:${first?.sessionId ?? ''}:${first?.turn ?? ''}:${last?.sessionId ?? ''}:${last?.turn ?? ''}:${hash.toString(16)}`
}

function chooseSideLane(openBranches) {
  const used = new Set(openBranches.map(b => b.lane))
  for (let lane = 1; lane < MAX_LANES; lane += 1) {
    if (!used.has(lane)) return lane
  }
  return 1
}

function assignBranchLanes(branches, nodes) {
  const indexByNode = new Map(nodes.map((node, index) => [node.id, index]))
  const intervals = []
  for (const branch of branches) {
    if (branch.id === 'main') {
      branch.lane = 0
      continue
    }
    const members = nodes.filter(node => node.branchId === branch.id)
    if (members.length === 0) {
      branch.lane = 1
      continue
    }
    const start = Math.min(...members.map(node => indexByNode.get(node.id) ?? 0))
    const mergeIdx = branch.mergeIntoNodeId ? indexByNode.get(branch.mergeIntoNodeId) : undefined
    const end = mergeIdx !== undefined
      ? mergeIdx
      : Math.max(...members.map(node => indexByNode.get(node.id) ?? start))
    intervals.push({ branch, start, end })
  }
  intervals.sort((a, b) => a.start - b.start || a.end - b.end)
  const laneEnds = Array.from({ length: MAX_LANES }, () => -1)
  for (const item of intervals) {
    let picked = 1
    let foundFree = false
    for (let lane = 1; lane < MAX_LANES; lane += 1) {
      if (laneEnds[lane] < item.start) {
        picked = lane
        foundFree = true
        break
      }
    }
    if (!foundFree) {
      let earliest = 1
      for (let lane = 2; lane < MAX_LANES; lane += 1) {
        if (laneEnds[lane] < laneEnds[earliest]) earliest = lane
      }
      picked = earliest
    }
    item.branch.lane = picked
    laneEnds[picked] = Math.max(laneEnds[picked], item.end)
  }
  const laneByBranch = new Map(branches.map(b => [b.id, b.lane]))
  for (const node of nodes) {
    node.lane = node.branchId === 'main' ? 0 : (laneByBranch.get(node.branchId) ?? 1)
  }
}

function compactLongNodes(inputNodes, branches) {
  const idRemap = new Map()
  const resolveId = (id) => {
    let cur = id
    const seen = new Set()
    while (cur && idRemap.has(cur) && !seen.has(cur)) {
      seen.add(cur)
      cur = idRemap.get(cur)
    }
    return cur
  }
  let current = inputNodes.map(node => ({ ...node }))
  const target = 20
  if (current.length > target) {
    const referenced = new Set()
    for (const node of current) {
      if (node.mergeFromNodeId) referenced.add(node.mergeFromNodeId)
      for (const mid of node.mergeFromNodeIds ?? []) referenced.add(mid)
    }
    for (const branch of branches) {
      if (branch.forkFromNodeId) referenced.add(branch.forkFromNodeId)
      if (branch.mergeIntoNodeId) referenced.add(branch.mergeIntoNodeId)
    }
    while (current.length > target) {
      const result = []
      let foldedAny = false
      let i = 0
      while (i < current.length) {
        const cur = current[i]
        const next = current[i + 1]
        const canFold = next !== undefined
          && result.length + (current.length - i) > target
          && cur.kind === 'step'
          && next.kind === 'step'
          && cur.branchId === next.branchId
          && cur.partIndex === next.partIndex
          && !referenced.has(cur.id)
          && !referenced.has(next.id)
          && i + 1 < current.length - 1
        if (canFold) {
          const merged = {
            ...cur,
            endTurn: next.endTurn ?? next.turn ?? cur.endTurn ?? cur.turn,
            summary: next.summary || cur.summary,
            time: cur.time ?? next.time,
          }
          idRemap.set(next.id, merged.id)
          // Re-parent any child that pointed at `next` to `merged.id`.
          for (let j = i + 2; j < current.length; j += 1) {
            if (current[j].parentId === next.id) current[j] = { ...current[j], parentId: merged.id }
          }
          result.push(merged)
          foldedAny = true
          i += 2
        } else {
          result.push(cur)
          i += 1
        }
      }
      current = result
      if (!foldedAny) break
    }
  }
  if (current.length > MAX_NODES) {
    // Always preserve the opening origin node alongside the most recent tail.
    current = [current[0], ...current.slice(-(MAX_NODES - 1))]
    const kept = new Set(current.map(node => node.id))
    const byId = new Map(current.map(node => [node.id, node]))
    const lastSeen = new Map()
    for (let i = 0; i < current.length; i += 1) {
      const node = { ...current[i] }
      if (i === 0) {
        node.parentId = null
        node.mergeFromNodeId = null
        node.mergeFromBranchId = null
        delete node.mergeFromNodeIds
        delete node.mergeFromBranchIds
      } else {
        if (!node.parentId || !kept.has(node.parentId)) {
          node.parentId = lastSeen.get(node.branchId) ?? lastSeen.get('main') ?? current[0].id
        }
        const rawMerges = Array.isArray(node.mergeFromNodeIds)
          ? node.mergeFromNodeIds
          : (node.mergeFromNodeId ? [node.mergeFromNodeId] : [])
        const validMerges = rawMerges.filter(mid => kept.has(mid) && mid !== node.parentId)
        node.mergeFromNodeId = validMerges[0] ?? null
        if (validMerges.length > 0) {
          node.mergeFromNodeIds = validMerges
          const validBranches = [...new Set(validMerges.map(mid => byId.get(mid)?.branchId).filter(b => b && b !== node.branchId))]
          node.mergeFromBranchId = validBranches[0] ?? null
          if (validBranches.length > 0) node.mergeFromBranchIds = validBranches
          else delete node.mergeFromBranchIds
        } else {
          delete node.mergeFromNodeIds
          node.mergeFromBranchId = null
          delete node.mergeFromBranchIds
        }
      }
      lastSeen.set(node.branchId, node.id)
      current[i] = node
    }
    for (const branch of branches) {
      if (branch.forkFromNodeId && !kept.has(branch.forkFromNodeId)) branch.forkFromNodeId = null
      if (branch.mergeIntoNodeId && !kept.has(branch.mergeIntoNodeId)) branch.mergeIntoNodeId = null
    }
  }
  return { nodes: current, resolveId }
}

/**
 * Deterministic instant timeline builder. Zero LLM cost; extracts origin,
 * topic branches + merges, decisions, and actionable leftover to-dos.
 */
export function buildHeuristicMap({
  scopeId,
  scopeKind = 'bot',
  sessionId,
  range = 'current',
  turns = [],
  existingTodos = [],
  roomTodos = [],
  hasEarlierParts = false,
  now = Date.now(),
}) {
  const ordered = Array.isArray(turns) ? turns.filter(Boolean) : []
  const latestTurn = latestTurnOf(ordered)
  const latestFingerprint = fingerprintTurns(ordered)

  if (ordered.length === 0) {
    const mergedTodos = mergeTodos(existingTodos, [], { roomTodos, now })
    return {
      version: CHAT_MAP_VERSION,
      scopeId: String(scopeId ?? ''),
      scopeKind: scopeKind === 'room' ? 'room' : 'bot',
      sessionId: String(sessionId ?? ''),
      mode: 'heuristic',
      scopeRange: range === 'all' ? 'all' : 'current',
      analyzedAt: now,
      sourceTurnCount: 0,
      latestTurn: null,
      latestFingerprint,
      hasEarlierParts: Boolean(hasEarlierParts),
      origin: null,
      branches: [],
      nodes: [],
      todos: mergedTodos.visible,
      _storedTodos: mergedTodos.stored,
      model: null,
    }
  }

  const mainBranch = {
    id: 'main',
    label: 'Main thread',
    lane: 0,
    status: 'active',
    forkFromNodeId: null,
    mergeIntoNodeId: null,
    tokens: new Set(),
    tailNodeId: null,
  }
  const branches = [mainBranch]
  const nodes = []
  const extractedTodos = []
  let activeBranch = mainBranch
  let mainNodeCount = 0
  let branchSeq = 0

  for (let i = 0; i < ordered.length; i += 1) {
    const item = ordered[i]
    const nodeId = `n${i + 1}`
    const promptText = String(item.prompt ?? '').trim()
    const responseText = String(item.response ?? '').trim()
    const promptTokens = tokenize(promptText)
    const turnTokens = tokenize(`${promptText}\n${responseText}`)
    const isLast = i === ordered.length - 1
    const title = makeTitleFromTurn(item, i)
    const summary = makeSummaryFromTurn(item, title)
    const isContinuation = promptText !== '' && CONTINUATION_RE.test(promptText)
    const explicitBranch = i > 0 && BRANCH_START_RE.test(promptText)
    const explicitMerge = i > 0 && activeBranch.id !== 'main' && MERGE_BACK_RE.test(promptText)
    const isDecision = i > 0 && (DECISION_RE.test(promptText) || DECISION_RE.test(responseText))

    let kind = i === 0 ? 'origin' : 'step'
    let parentId = null
    let mergeFromBranchId = null
    let mergeFromNodeId = null
    let mergeFromBranchIds = []
    let mergeFromNodeIds = []

    if (i === 0) {
      addTokens(mainBranch.tokens, turnTokens)
      mainNodeCount = 1
      mainBranch.tailNodeId = nodeId
      activeBranch = mainBranch
    } else if (activeBranch.id === 'main') {
      const simMain = similarity(promptTokens, mainBranch.tokens)
      const openSides = branches.filter(b => b.id !== 'main' && b.status === 'open')
      let bestOpen = null
      let bestOpenSim = 0
      for (const side of openSides) {
        const s = similarity(promptTokens, side.tokens)
        if (s > bestOpenSim) {
          bestOpenSim = s
          bestOpen = side
        }
      }
      const lexicalFork = !isContinuation
        && mainNodeCount >= 2
        && promptTokens.size >= 6
        && mainBranch.tokens.size >= 10
        && simMain < 0.03
        && !(bestOpen && bestOpenSim >= 0.22)

      if (bestOpen && !explicitBranch && bestOpenSim >= 0.24 && bestOpenSim > simMain + 0.1) {
        activeBranch = bestOpen
        parentId = bestOpen.tailNodeId ?? mainBranch.tailNodeId
        kind = 'branch'
        bestOpen.tailNodeId = nodeId
        addTokens(bestOpen.tokens, turnTokens)
      } else if (explicitBranch || lexicalFork) {
        branchSeq += 1
        const lane = chooseSideLane(openSides)
        const nextBranch = {
          id: `b${branchSeq}`,
          label: clipText(title, 34),
          lane,
          status: 'open',
          forkFromNodeId: mainBranch.tailNodeId,
          mergeIntoNodeId: null,
          tokens: new Set(),
          tailNodeId: nodeId,
        }
        addTokens(nextBranch.tokens, turnTokens)
        branches.push(nextBranch)
        parentId = mainBranch.tailNodeId
        kind = 'branch'
        activeBranch = nextBranch
      } else {
        parentId = mainBranch.tailNodeId
        kind = isDecision ? 'decision' : 'step'
        mainBranch.tailNodeId = nodeId
        mainNodeCount += 1
        addTokens(mainBranch.tokens, turnTokens)
      }
    } else {
      const simMain = similarity(promptTokens, mainBranch.tokens)
      const simBranch = similarity(promptTokens, activeBranch.tokens)
      const lexicalReturn = !isContinuation
        && !explicitBranch
        && promptTokens.size >= 3
        && simMain >= 0.16
        && simMain > simBranch + 0.06

      if (explicitMerge || lexicalReturn) {
        const closing = activeBranch
        closing.status = 'merged'
        closing.mergeIntoNodeId = nodeId
        mergeFromBranchId = closing.id
        mergeFromNodeId = closing.tailNodeId
        mergeFromBranchIds = [closing.id]
        mergeFromNodeIds = closing.tailNodeId ? [closing.tailNodeId] : []
        parentId = mainBranch.tailNodeId
        kind = 'merge'
        activeBranch = mainBranch
        mainBranch.tailNodeId = nodeId
        mainNodeCount += 1
        addTokens(mainBranch.tokens, turnTokens)
      } else if (explicitBranch && simBranch < 0.14) {
        const openSides = branches.filter(b => b.id !== 'main' && b.status === 'open')
        branchSeq += 1
        const lane = chooseSideLane(openSides)
        const nextBranch = {
          id: `b${branchSeq}`,
          label: clipText(title, 34),
          lane,
          status: 'open',
          forkFromNodeId: mainBranch.tailNodeId,
          mergeIntoNodeId: null,
          tokens: new Set(),
          tailNodeId: nodeId,
        }
        addTokens(nextBranch.tokens, turnTokens)
        branches.push(nextBranch)
        parentId = mainBranch.tailNodeId
        kind = 'branch'
        activeBranch = nextBranch
      } else {
        parentId = activeBranch.tailNodeId
        kind = isDecision ? 'decision' : 'branch'
        activeBranch.tailNodeId = nodeId
        addTokens(activeBranch.tokens, turnTokens)
      }
    }

    const node = {
      id: nodeId,
      title,
      summary,
      kind,
      status: isLast ? 'active' : 'done',
      branchId: activeBranch.id,
      lane: activeBranch.lane,
      parentId,
      mergeFromBranchId,
      mergeFromNodeId,
      ...(mergeFromBranchIds.length > 0 ? { mergeFromBranchIds } : {}),
      ...(mergeFromNodeIds.length > 0 ? { mergeFromNodeIds } : {}),
      turn: Number.isInteger(item.turn) ? item.turn : null,
      endTurn: null,
      sessionId: typeof item.sessionId === 'string' ? item.sessionId : String(sessionId ?? ''),
      messageId: typeof item.messageId === 'string' && item.messageId ? item.messageId : null,
      role: item.role === 'response' ? 'response' : 'prompt',
      snippet: clipText(item.snippet || promptText || responseText, 120),
      speaker: typeof item.speaker === 'string' && item.speaker ? item.speaker : null,
      partIndex: Number.isInteger(item.partIndex) ? item.partIndex : 0,
      isCurrentPart: item.isCurrentPart !== false,
      time: Number.isFinite(item.time) ? item.time : null,
    }
    nodes.push(node)

    for (const candidate of extractTurnTodoCandidates(item)) {
      extractedTodos.push({
        text: candidate.text,
        done: candidate.done,
        source: 'heuristic',
        nodeId,
        turn: node.turn,
        sessionId: node.sessionId,
        messageId: node.messageId,
        snippet: node.snippet,
      })
    }
  }

  // Flag trailing nodes on unmerged non-active side branches as open/unresolved.
  for (const branch of branches) {
    if (branch.id === 'main' || branch.status !== 'open') continue
    const tail = nodes.find(node => node.id === branch.tailNodeId)
    if (tail && tail.status !== 'active') {
      tail.status = 'open'
      if (tail.kind === 'branch' && QUESTION_DEFERRED_RE.test(`${tail.title} ${tail.summary}`)) {
        tail.kind = 'open'
      }
    }
  }

  const cleanBranches = branches.map(({ tokens: _tokens, tailNodeId: _tail, ...rest }) => rest)
  const { nodes: compacted, resolveId } = compactLongNodes(nodes, cleanBranches)
  const usedBranches = new Set(['main', ...compacted.map(node => node.branchId)])
  const finalBranches = cleanBranches.filter(branch => usedBranches.has(branch.id))
  assignBranchLanes(finalBranches, compacted)

  const first = compacted[0]
  const firstTurn = ordered[0]
  const origin = first
    ? {
        title: first.title,
        summary: clipText(cleanSentence(firstTurn?.prompt || firstTurn?.response || first.summary || first.title, 200), 200),
        nodeId: first.id,
        turn: first.turn,
        sessionId: first.sessionId,
        messageId: first.messageId,
        snippet: first.snippet,
      }
    : null

  const validNodeIds = new Set(compacted.map(n => n.id))
  const mappedTodos = extractedTodos.map((item) => {
    const resolved = item.nodeId ? resolveId(item.nodeId) : null
    return resolved && validNodeIds.has(resolved) ? { ...item, nodeId: resolved } : { ...item, nodeId: null }
  })
  const mergedTodos = mergeTodos(existingTodos, mappedTodos, { roomTodos, now })

  return {
    version: CHAT_MAP_VERSION,
    scopeId: String(scopeId ?? ''),
    scopeKind: scopeKind === 'room' ? 'room' : 'bot',
    sessionId: String(sessionId ?? ''),
    mode: 'heuristic',
    scopeRange: range === 'all' ? 'all' : 'current',
    analyzedAt: now,
    sourceTurnCount: ordered.length,
    latestTurn,
    latestFingerprint,
    hasEarlierParts: Boolean(hasEarlierParts),
    origin,
    branches: finalBranches,
    nodes: compacted,
    todos: mergedTodos.visible,
    _storedTodos: mergedTodos.stored,
    model: null,
  }
}

function extractJsonObject(rawText) {
  const raw = String(rawText ?? '').trim()
  if (!raw) return null
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  const candidates = fenced ? [fenced[1].trim(), raw] : [raw]
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch { /* continue scanning */ }
  }
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(raw.slice(start, end + 1))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch { /* invalid JSON */ }
  }
  return null
}

function matchRealTurn(turns, rawTurn, rawPartIndex) {
  if (!Array.isArray(turns) || turns.length === 0) return null
  if (Number.isInteger(rawTurn)) {
    if (Number.isInteger(rawPartIndex)) {
      const exactPart = turns.find(item => item.turn === rawTurn && item.partIndex === rawPartIndex)
      if (exactPart) return exactPart
    }
    const exactCurrent = turns.find(item => item.turn === rawTurn && item.isCurrentPart !== false)
    if (exactCurrent) return exactCurrent
    const exactAny = turns.find(item => item.turn === rawTurn)
    if (exactAny) return exactAny
    // Snap to closest valid turn so no node is left unclickable.
    let best = turns[0]
    let bestDiff = Infinity
    for (const item of turns) {
      if (!Number.isInteger(item.turn)) continue
      const diff = Math.abs(item.turn - rawTurn)
      if (diff < bestDiff) {
        bestDiff = diff
        best = item
      }
    }
    return best
  }
  return null
}

/**
 * Parse and strictly validate an AI-generated Thread Map JSON object against real turns.
 * Every node anchor inherits authoritative sessionId / messageId / snippet from `turns`.
 */
export function parseAiChatMap(rawText, {
  scopeId,
  scopeKind = 'bot',
  sessionId,
  range = 'current',
  turns = [],
  existingTodos = [],
  roomTodos = [],
  hasEarlierParts = false,
  model = null,
  now = Date.now(),
}) {
  const ordered = Array.isArray(turns) ? turns.filter(Boolean) : []
  if (ordered.length === 0) return null
  const parsed = extractJsonObject(rawText)
  if (!parsed || !Array.isArray(parsed.nodes) || parsed.nodes.length === 0) return null

  const rawBranches = Array.isArray(parsed.branches) ? parsed.branches : []
  const branchMap = new Map()
  branchMap.set('main', {
    id: 'main',
    label: 'Main thread',
    lane: 0,
    status: 'active',
    forkFromNodeId: null,
    mergeIntoNodeId: null,
  })
  for (const b of rawBranches) {
    if (!b || typeof b !== 'object') continue
    const id = typeof b.id === 'string' && b.id.trim() ? b.id.trim().slice(0, 32) : ''
    if (!id) continue
    const label = clipText(b.label || (id === 'main' ? 'Main thread' : id), 38)
    if (id === 'main') {
      branchMap.set('main', {
        id: 'main',
        label,
        lane: 0,
        status: 'active',
        forkFromNodeId: null,
        mergeIntoNodeId: null,
      })
      continue
    }
    const status = VALID_BRANCH_STATUSES.has(b.status) ? b.status : 'open'
    branchMap.set(id, {
      id,
      label,
      lane: 1,
      status,
      forkFromNodeId: typeof b.forkFromNodeId === 'string' ? b.forkFromNodeId.trim() || null : null,
      mergeIntoNodeId: typeof b.mergeIntoNodeId === 'string' ? b.mergeIntoNodeId.trim() || null : null,
    })
  }

  const maxTurnByPart = new Map()
  let maxRealTurn = null
  for (const item of ordered) {
    if (!Number.isInteger(item.turn)) continue
    if (maxRealTurn === null || item.turn > maxRealTurn) maxRealTurn = item.turn
    const partKey = Number.isInteger(item.partIndex) ? item.partIndex : 0
    const prevMax = maxTurnByPart.get(partKey)
    if (prevMax === undefined || item.turn > prevMax) maxTurnByPart.set(partKey, item.turn)
  }

  const seenNodeIds = new Set()
  const rawNodes = parsed.nodes.slice(0, MAX_NODES)
  const nodes = []
  for (let i = 0; i < rawNodes.length; i += 1) {
    const raw = rawNodes[i]
    if (!raw || typeof raw !== 'object') continue
    const isFirst = nodes.length === 0
    const baseId = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 32) : `n${nodes.length + 1}`
    let id = baseId
    if (seenNodeIds.has(id)) {
      let suffix = i + 1
      while (seenNodeIds.has(`${baseId}_${suffix}`)) suffix += 1
      id = `${baseId}_${suffix}`
    }
    seenNodeIds.add(id)

    const turnNum = toOptionalInt(raw.turn)
    const partIdx = toOptionalInt(raw.partIndex)
    const matched = matchRealTurn(ordered, turnNum, partIdx) ?? ordered[Math.min(nodes.length, ordered.length - 1)]
    const rawEnd = toOptionalInt(raw.endTurn)
    const partMaxTurn = maxTurnByPart.get(Number.isInteger(matched.partIndex) ? matched.partIndex : 0) ?? maxRealTurn
    const endTurn = rawEnd !== null && Number.isInteger(matched.turn) && rawEnd > matched.turn && (partMaxTurn === null || rawEnd <= partMaxTurn)
      ? rawEnd
      : null

    const rawBranchId = typeof raw.branchId === 'string' && raw.branchId.trim() ? raw.branchId.trim().slice(0, 32) : 'main'
    const branchId = isFirst ? 'main' : rawBranchId
    if (!branchMap.has(branchId)) {
      branchMap.set(branchId, {
        id: branchId,
        label: clipText(raw.branchLabel || raw.title || branchId, 38),
        lane: 1,
        status: 'open',
        forkFromNodeId: null,
        mergeIntoNodeId: null,
      })
    }
    const rawKind = VALID_KINDS.has(raw.kind) ? raw.kind : (isFirst ? 'origin' : (branchId === 'main' ? 'step' : 'branch'))
    const kind = isFirst ? 'origin' : rawKind
    const title = clipText(raw.title || makeTitleFromTurn(matched, nodes.length), 72)
    const summary = clipText(raw.summary ?? '', 160)
    const status = VALID_STATUSES.has(raw.status) ? raw.status : (i === rawNodes.length - 1 ? 'active' : 'done')

    const mergeFromList = []
    if (Array.isArray(raw.mergeFromNodeIds)) {
      for (const mid of raw.mergeFromNodeIds) {
        if (typeof mid === 'string' && mid.trim()) mergeFromList.push(mid.trim())
      }
    }
    if (typeof raw.mergeFromNodeId === 'string' && raw.mergeFromNodeId.trim() && !mergeFromList.includes(raw.mergeFromNodeId.trim())) {
      mergeFromList.unshift(raw.mergeFromNodeId.trim())
    }
    const mergeBranchList = []
    if (Array.isArray(raw.mergeFromBranchIds)) {
      for (const mb of raw.mergeFromBranchIds) {
        if (typeof mb === 'string' && mb.trim()) mergeBranchList.push(mb.trim())
      }
    }
    if (typeof raw.mergeFromBranchId === 'string' && raw.mergeFromBranchId.trim() && !mergeBranchList.includes(raw.mergeFromBranchId.trim())) {
      mergeBranchList.unshift(raw.mergeFromBranchId.trim())
    }

    nodes.push({
      id,
      title,
      summary,
      kind,
      status,
      branchId,
      lane: 0,
      parentId: typeof raw.parentId === 'string' && raw.parentId.trim() ? raw.parentId.trim() : null,
      mergeFromBranchId: mergeBranchList[0] ?? null,
      mergeFromNodeId: mergeFromList[0] ?? null,
      ...(mergeBranchList.length > 0 ? { mergeFromBranchIds: mergeBranchList } : {}),
      ...(mergeFromList.length > 0 ? { mergeFromNodeIds: mergeFromList } : {}),
      turn: Number.isInteger(matched.turn) ? matched.turn : null,
      endTurn,
      sessionId: typeof matched.sessionId === 'string' ? matched.sessionId : String(sessionId ?? ''),
      messageId: typeof matched.messageId === 'string' && matched.messageId ? matched.messageId : null,
      role: matched.role === 'response' ? 'response' : 'prompt',
      snippet: clipText(matched.snippet || matched.prompt || matched.response || '', 120),
      speaker: typeof matched.speaker === 'string' && matched.speaker ? matched.speaker : null,
      partIndex: Number.isInteger(matched.partIndex) ? matched.partIndex : 0,
      isCurrentPart: matched.isCurrentPart !== false,
      time: Number.isFinite(matched.time) ? matched.time : null,
    })
  }

  if (nodes.length === 0) return null

  // Enforce chronological DAG links (parents and merges must point strictly backward).
  const priorIds = new Set()
  const lastInBranch = new Map()
  const nodeById = new Map()
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]
    if (i === 0) {
      node.parentId = null
      node.mergeFromNodeId = null
      node.mergeFromBranchId = null
      delete node.mergeFromNodeIds
      delete node.mergeFromBranchIds
    } else {
      if (!node.parentId || !priorIds.has(node.parentId)) {
        node.parentId = lastInBranch.get(node.branchId) ?? lastInBranch.get('main') ?? nodes[i - 1].id
      }
      const validMergeNodes = []
      for (const mid of node.mergeFromNodeIds ?? (node.mergeFromNodeId ? [node.mergeFromNodeId] : [])) {
        if (priorIds.has(mid) && mid !== node.parentId && !validMergeNodes.includes(mid)) {
          validMergeNodes.push(mid)
        }
      }
      // If the model provided mergeFromBranchId without mergeFromNodeId, resolve tail node of that branch.
      for (const mb of node.mergeFromBranchIds ?? (node.mergeFromBranchId ? [node.mergeFromBranchId] : [])) {
        const tailId = lastInBranch.get(mb)
        if (mb !== 'main' && tailId && tailId !== node.parentId && priorIds.has(tailId) && !validMergeNodes.includes(tailId)) {
          validMergeNodes.push(tailId)
        }
      }
      const validMergeBranches = [...new Set(validMergeNodes.map(mid => nodeById.get(mid)?.branchId).filter(b => b && b !== node.branchId))]
      node.mergeFromNodeId = validMergeNodes[0] ?? null
      node.mergeFromBranchId = validMergeBranches[0] ?? null
      if (validMergeNodes.length > 0) {
        node.mergeFromNodeIds = validMergeNodes
        node.mergeFromBranchIds = validMergeBranches
        if (node.kind === 'step') node.kind = 'merge'
        for (const mb of validMergeBranches) {
          const b = branchMap.get(mb)
          if (b) {
            b.status = 'merged'
            b.mergeIntoNodeId = node.id
          }
        }
      } else {
        delete node.mergeFromNodeIds
        delete node.mergeFromBranchIds
      }
    }
    const b = branchMap.get(node.branchId)
    if (b && node.branchId !== 'main' && !b.forkFromNodeId) {
      b.forkFromNodeId = node.parentId
    }
    priorIds.add(node.id)
    lastInBranch.set(node.branchId, node.id)
    nodeById.set(node.id, node)
  }

  // Keep only branches referenced by at least one node (always keeping 'main').
  const usedBranches = new Set(['main', ...nodes.map(n => n.branchId)])
  const branches = [...branchMap.values()].filter(b => usedBranches.has(b.id))
  for (const branch of branches) {
    if (branch.forkFromNodeId && !nodeById.has(branch.forkFromNodeId)) branch.forkFromNodeId = null
    if (branch.mergeIntoNodeId && !nodeById.has(branch.mergeIntoNodeId)) branch.mergeIntoNodeId = null
  }
  assignBranchLanes(branches, nodes)

  const first = nodes[0]
  const rawOrigin = parsed.origin && typeof parsed.origin === 'object' ? parsed.origin : {}
  const parsedOriginTurn = toOptionalInt(rawOrigin.turn)
  const originTurn = matchRealTurn(ordered, parsedOriginTurn ?? first.turn, null) ?? ordered[0]
  const origin = {
    title: clipText(rawOrigin.title || first.title, 96),
    summary: clipText(rawOrigin.summary || first.summary || cleanSentence(originTurn?.prompt || '', 200) || first.title, 220),
    nodeId: typeof rawOrigin.nodeId === 'string' && nodeById.has(rawOrigin.nodeId) ? rawOrigin.nodeId : first.id,
    turn: Number.isInteger(originTurn?.turn) ? originTurn.turn : first.turn,
    sessionId: typeof originTurn?.sessionId === 'string' ? originTurn.sessionId : first.sessionId,
    messageId: typeof originTurn?.messageId === 'string' && originTurn.messageId ? originTurn.messageId : first.messageId,
    snippet: clipText(originTurn?.snippet || first.snippet || '', 120),
  }

  const aiTodos = []
  for (const rawTodo of Array.isArray(parsed.todos) ? parsed.todos : []) {
    if (!rawTodo || typeof rawTodo !== 'object') continue
    const text = clipText(rawTodo.text ?? rawTodo.title ?? '', 160)
    if (!text) continue
    const linkedNode = typeof rawTodo.nodeId === 'string' && nodeById.has(rawTodo.nodeId) ? nodeById.get(rawTodo.nodeId) : null
    const rawTurn = toOptionalInt(rawTodo.turn) ?? linkedNode?.turn ?? null
    const matched = rawTurn !== null ? matchRealTurn(ordered, rawTurn, linkedNode?.partIndex ?? null) : null
    aiTodos.push({
      text,
      done: rawTodo.done === true,
      source: 'ai',
      nodeId: linkedNode?.id ?? null,
      turn: Number.isInteger(matched?.turn) ? matched.turn : (linkedNode?.turn ?? null),
      sessionId: matched?.sessionId ?? linkedNode?.sessionId ?? null,
      messageId: matched?.messageId ?? linkedNode?.messageId ?? null,
      snippet: clipText(matched?.snippet || linkedNode?.snippet || '', 120),
    })
  }

  const mergedTodos = mergeTodos(existingTodos, aiTodos, { roomTodos, now })
  const latestTurn = latestTurnOf(ordered)

  return {
    version: CHAT_MAP_VERSION,
    scopeId: String(scopeId ?? ''),
    scopeKind: scopeKind === 'room' ? 'room' : 'bot',
    sessionId: String(sessionId ?? ''),
    mode: 'ai',
    scopeRange: range === 'all' ? 'all' : 'current',
    analyzedAt: now,
    sourceTurnCount: ordered.length,
    latestTurn,
    latestFingerprint: fingerprintTurns(ordered),
    hasEarlierParts: Boolean(hasEarlierParts),
    origin,
    branches,
    nodes,
    todos: mergedTodos.visible,
    _storedTodos: mergedTodos.stored,
    model: model && typeof model.provider === 'string' && typeof model.model === 'string'
      ? { provider: model.provider, model: model.model }
      : null,
  }
}

/** Build a smooth vertical cubic Bézier path between two graph points. */
function curveBetween(x1, y1, x2, y2) {
  if (Math.abs(x1 - x2) < 0.5) return `M ${x1} ${y1} L ${x2} ${y2}`
  const dy = y2 - y1
  const bend = Math.min(Math.max(Math.abs(dy) * 0.52, 14), 34)
  if (dy > 64) {
    // Long vertical jump across intermediate rows: hug the outer/source lane cleanly
    // before sweeping horizontally right next to the destination dot.
    if (x2 > x1) {
      const shoulder = y1 + 28
      return `M ${x1} ${y1} C ${x1} ${y1 + 16}, ${x2} ${shoulder - 16}, ${x2} ${shoulder} L ${x2} ${y2}`
    }
    const approach = y2 - 28
    return `M ${x1} ${y1} L ${x1} ${approach} C ${x1} ${approach + 16}, ${x2} ${y2 - 16}, ${x2} ${y2}`
  }
  return `M ${x1} ${y1} C ${x1} ${y1 + bend}, ${x2} ${y2 - bend}, ${x2} ${y2}`
}

/**
 * Compute continuous SVG rail geometry aligned to measured row Y-centers.
 * Pure so unit tests verify fork arcs, merge arcs, open stubs, and collapsed branches.
 */
export function computeFlowGraph(visibleNodes = [], rowCenters = {}, {
  padLeft = 14,
  laneGap = 18,
  defaultRowHeight = 56,
  openBranches = null,
} = {}) {
  const list = Array.isArray(visibleNodes) ? visibleNodes : []
  const maxLane = list.reduce((best, node) => Math.max(best, Math.min(MAX_LANES - 1, Math.max(0, node?.lane ?? 0))), 0)
  const railWidth = padLeft * 2 + maxLane * laneGap
  const laneX = lane => padLeft + Math.min(MAX_LANES - 1, Math.max(0, lane ?? 0)) * laneGap
  const hasCenters = rowCenters !== null && typeof rowCenters === 'object'
  const yOf = (node, index) => {
    const measured = hasCenters && Object.hasOwn(rowCenters, node.id) ? rowCenters[node.id] : undefined
    return Number.isFinite(measured) ? measured : Math.round(index * defaultRowHeight + 22)
  }

  const pos = new Map()
  const points = []
  let maxY = 0
  for (let i = 0; i < list.length; i += 1) {
    const node = list[i]
    const x = laneX(node.lane)
    const y = yOf(node, i)
    pos.set(node.id, { x, y, node, index: i })
    points.push({ id: node.id, x, y, lane: node.lane ?? 0, kind: node.kind, status: node.status, branchId: node.branchId })
    if (y > maxY) maxY = y
  }

  const edges = []
  const seenEdge = new Set()
  const pushEdge = (fromId, toId, kind, lane, branchId) => {
    const a = pos.get(fromId)
    const b = pos.get(toId)
    if (!a || !b || a.index >= b.index) return
    const key = `${fromId}->${toId}:${kind}`
    if (seenEdge.has(key)) return
    seenEdge.add(key)
    edges.push({
      id: key,
      fromId,
      toId,
      kind,
      lane,
      branchId,
      d: curveBetween(a.x, a.y, b.x, b.y),
    })
  }

  // Continuous main spine across all visible lane-0 nodes.
  let prevMain = null
  for (const node of list) {
    if ((node.lane ?? 0) === 0) {
      if (prevMain !== null) pushEdge(prevMain.id, node.id, 'main', 0, 'main')
      prevMain = node
    }
  }

  // Fork and within-branch edges.
  const lastVisibleInBranch = new Map()
  for (const node of list) {
    if (node.branchId && node.branchId !== 'main') {
      const prevInBranch = lastVisibleInBranch.get(node.branchId)
      if (prevInBranch) {
        pushEdge(prevInBranch.id, node.id, 'branch', node.lane, node.branchId)
      } else if (node.parentId && pos.has(node.parentId)) {
        pushEdge(node.parentId, node.id, 'fork', node.lane, node.branchId)
      } else {
        const lastMain = lastVisibleInBranch.get('main')
        if (lastMain && pos.get(lastMain.id)?.index < pos.get(node.id)?.index) {
          pushEdge(lastMain.id, node.id, 'fork', node.lane, node.branchId)
        }
      }
      lastVisibleInBranch.set(node.branchId, node)
    } else if (node.branchId === 'main') {
      lastVisibleInBranch.set('main', node)
    }
  }

  // Merge-back arcs into main (or target node).
  for (const node of list) {
    const mergeNodes = Array.isArray(node.mergeFromNodeIds) && node.mergeFromNodeIds.length > 0
      ? node.mergeFromNodeIds
      : (node.mergeFromNodeId ? [node.mergeFromNodeId] : [])
    for (const mid of mergeNodes) {
      if (pos.has(mid)) {
        const src = pos.get(mid).node
        pushEdge(mid, node.id, 'merge', src.lane || 1, src.branchId || 'main')
      }
    }
    // If a branch was collapsed so its tail node is hidden, connect the branch's last visible head node.
    const mergeBranches = Array.isArray(node.mergeFromBranchIds) && node.mergeFromBranchIds.length > 0
      ? node.mergeFromBranchIds
      : (node.mergeFromBranchId ? [node.mergeFromBranchId] : [])
    for (const mb of mergeBranches) {
      const fallback = lastVisibleInBranch.get(mb)
      if (fallback && pos.get(fallback.id)?.index < pos.get(node.id)?.index) {
        const alreadyHasBranchMerge = edges.some(e => e.kind === 'merge' && e.toId === node.id && e.branchId === mb)
        if (!alreadyHasBranchMerge) {
          pushEdge(fallback.id, node.id, 'merge', fallback.lane || 1, mb)
        }
      }
    }
  }

  // Subtle trailing dashed stub for unmerged side branches that stay open.
  const openSet = openBranches instanceof Set ? openBranches : null
  const stubs = []
  for (const [branchId, tail] of lastVisibleInBranch.entries()) {
    if (branchId === 'main') continue
    const hasMerge = edges.some(e => e.kind === 'merge' && e.branchId === branchId)
    if (hasMerge) continue
    if (openSet && !openSet.has(branchId)) continue
    const p = pos.get(tail.id)
    if (!p) continue
    stubs.push({
      id: `stub:${branchId}`,
      nodeId: tail.id,
      branchId,
      lane: tail.lane || 1,
      x: p.x,
      y1: p.y + 5,
      y2: p.y + 22,
    })
    if (p.y + 24 > maxY) maxY = p.y + 24
  }

  return {
    railWidth,
    height: Math.max(0, maxY + 20),
    maxLane,
    points,
    edges,
    stubs,
  }
}

/**
 * Compute highlighted node & edge sets when hovering or selecting `focusNodeId`.
 */
export function lineageOf(nodes = [], edges = [], focusNodeId) {
  if (!focusNodeId) return null
  const nodeById = new Map(nodes.map(n => [n.id, n]))
  const start = nodeById.get(focusNodeId)
  if (!start) return null
  const nodeIds = new Set([start.id])
  const focusBranch = start.branchId

  // Include all nodes of the focused side branch.
  if (focusBranch && focusBranch !== 'main') {
    for (const n of nodes) {
      if (n.branchId === focusBranch) nodeIds.add(n.id)
    }
  }

  // Walk ancestors back to origin.
  const queue = [...nodeIds]
  while (queue.length > 0) {
    const id = queue.shift()
    const cur = nodeById.get(id)
    if (!cur) continue
    if (cur.parentId && nodeById.has(cur.parentId) && !nodeIds.has(cur.parentId)) {
      nodeIds.add(cur.parentId)
      queue.push(cur.parentId)
    }
  }

  // If a side branch merges into a main node, include that convergence node too.
  if (focusBranch && focusBranch !== 'main') {
    for (const e of edges) {
      if (e.kind === 'merge' && e.branchId === focusBranch) nodeIds.add(e.toId)
    }
  }
  // If focused node is a merge node, also light up its merged-in branch(es).
  const mergeBranches = Array.isArray(start.mergeFromBranchIds)
    ? start.mergeFromBranchIds
    : (start.mergeFromBranchId ? [start.mergeFromBranchId] : [])
  for (const mb of mergeBranches) {
    for (const n of nodes) {
      if (n.branchId === mb) nodeIds.add(n.id)
    }
  }

  const edgeIds = new Set()
  for (const e of edges) {
    if (nodeIds.has(e.fromId) && nodeIds.has(e.toId)) edgeIds.add(e.id)
  }
  return { nodeIds, edgeIds }
}

/** Collapse multi-node side branches listed in `collapsedBranches` into their fork head node. */
export function applyBranchCollapse(nodes = [], collapsedBranches = new Set()) {
  if (!collapsedBranches || collapsedBranches.size === 0) {
    return { visibleNodes: nodes, hiddenCountByHead: new Map(), branchSizes: countBranchSizes(nodes) }
  }
  const branchSizes = countBranchSizes(nodes)
  const seenHead = new Map()
  const hiddenCountByHead = new Map()
  const visibleNodes = []
  for (const node of nodes) {
    const collapsible = node.branchId !== 'main' && (branchSizes.get(node.branchId) ?? 0) > 1
    if (collapsible && collapsedBranches.has(node.branchId)) {
      const headId = seenHead.get(node.branchId)
      if (!headId) {
        seenHead.set(node.branchId, node.id)
        hiddenCountByHead.set(node.id, 0)
        visibleNodes.push(node)
      } else {
        hiddenCountByHead.set(headId, (hiddenCountByHead.get(headId) ?? 0) + 1)
      }
      continue
    }
    visibleNodes.push(node)
  }
  return { visibleNodes, hiddenCountByHead, branchSizes }
}

export function countBranchSizes(nodes = []) {
  const counts = new Map()
  for (const node of nodes) {
    if (!node?.branchId || node.branchId === 'main') continue
    counts.set(node.branchId, (counts.get(node.branchId) ?? 0) + 1)
  }
  return counts
}
