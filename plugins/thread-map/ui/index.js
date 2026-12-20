// DS Bot Side App / Mini App UI plugin for Thread Map.
// Registers into `sidebar.right.pane.tab` (`teamOnly: true`), so it appears ONLY inside
// the right sidebar `+` menu and opens as a native, closable tab inside `BotPanel`.
import { applyBranchCollapse, computeFlowGraph, lineageOf } from './shared.js'

const ROUTE = '/api/dsbot-thread-map'
const HIGHLIGHT_CLASS = 'bt-message-jump'
const HIGHLIGHT_MS = 1800

const ZH = {
  'Thread map': '对话脉络',
  'Thread map view': '对话脉络视图',
  'Flow': '流程图',
  'To-dos': '待办',
  'All parts': '全部段',
  'This part': '当前段',
  'Showing all parts ({count})': '显示全部 {count} 段',
  'Showing current part only': '仅显示当前段',
  'Re-analyze with AI': '用 AI 重新梳理',
  'Update map with AI': '用 AI 更新脉络',
  'Analyze branches and to-dos with AI': '用 AI 识别分支与遗留待办',
  'Analyze': 'AI 梳理',
  'Update': '更新',
  'Cancel': '取消',
  'Retry': '重试',
  'Show all': '显示全部',
  'Open': '未完成',
  'Done': '已完成',
  'Analyzing branches and follow-ups…': '正在梳理分支与遗留事项…',
  'No timeline yet': '还没有对话脉络',
  'Send a message and Thread map will track the starting goal, side branches, and follow-up to-dos.': '发送消息后，这里会自动记录初始目标、话题分叉收拢与遗留待办。',
  'Open a Bot or group chat to view its Thread map.': '打开一个 Bot 或群聊即可查看对话脉络。',
  'Jump to opening message': '跳回开头消息',
  'Started with': '最初想解决',
  'Conversation timeline': '对话时间轴',
  'Jump to {turn}': '跳转到 {turn}',
  'Jump to message': '跳转到消息',
  'Part {n}': '第 {n} 段',
  'Merged {label}': '已收拢：{label}',
  '+{count} hidden': '展开其余 {count} 步',
  'Fold {count}': '折叠 {count} 步',
  '1 to-do': '1 条待办',
  '{count} to-dos': '{count} 条待办',
  'This node is in an earlier part. Scroll up in the chat to load earlier messages.': '该节点位于更早的段中，请在对话区向上滚动加载更早消息。',
  'Save as to-do': '加入待办',
  'Add to chat': '带到输入框',
  'Follow up on "{title}": ': '跟进「{title}」：',
  'Add a follow-up to-do…': '添加遗留待办…',
  'Add a follow-up to-do': '添加遗留待办',
  'Add to-do': '添加待办',
  'Filtered by {title}': '已按节点筛选：{title}',
  'No leftover to-dos': '暂无遗留待办',
  'Run AI analysis to catch open items buried in replies, or add one above.': '点右上角「AI 梳理」自动提取遗留事项，或在上方手动添加。',
  'Open questions and follow-up tasks from this chat appear here.': '对话中未解决的问题与后续事项会整理在这里。',
  'Clear done': '清除已完成',
  'Shared': '已同步群待办',
  'Add to group to-dos': '同步到群待办',
  'Remove to-do': '删除待办',
  'Mark incomplete: {text}': '标为未完成：{text}',
  'Mark complete: {text}': '标为已完成：{text}',
  'Follow up on: {text}': '继续处理这项待办：{text}',
  'This window is read-only.': '当前窗口为只读模式。',
  'Thread Map host plugin is not active in this window.': '当前窗口未启用对话脉络后端插件。',
}

function resolveLang(localeService) {
  try {
    const active = localeService?.getLocale?.()?.active
    if (typeof active === 'string' && active) return active.toLowerCase()
  } catch { /* ignore */ }
  if (typeof document !== 'undefined' && document.documentElement?.lang) {
    return document.documentElement.lang.toLowerCase()
  }
  return 'en'
}

function translate(lang, key, vars) {
  const isZh = typeof lang === 'string' && lang.startsWith('zh')
  const base = isZh && Object.prototype.hasOwnProperty.call(ZH, key) ? ZH[key] : key
  if (!vars) return base
  return base.replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined ? `{${k}}` : String(vars[k])))
}

async function postAction(action, payload, signal) {
  const res = await fetch(ROUTE, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, payload: payload ?? {} }),
    signal,
  })
  let data = null
  try { data = await res.json() } catch { data = null }
  if (!res.ok || data?.ok === false) {
    const code = data?.error?.code || (res.status === 404 ? 'bot/unavailable' : 'thread-map/error')
    const msg = data?.error?.message
      || (res.status === 404 ? 'Thread Map host plugin is not active in this window.' : `HTTP ${res.status}`)
    throw Object.assign(new Error(msg), { code, status: res.status })
  }
  return data?.value
}

function currentPartOf(bot) {
  if (!bot) return ''
  const parts = Array.isArray(bot.parts) ? bot.parts : []
  if (parts.length > 0) return parts[parts.length - 1]
  return bot.sessionId ?? bot.id ?? ''
}

function turnOutlineOf(sessions, sessionId) {
  if (!sessionId || !sessions) return null
  if (typeof sessions === 'object' && !Array.isArray(sessions)) {
    const projected = sessions.projectionsBySession?.[sessionId]?.values?.turnOutline
    if (Array.isArray(projected)) return projected
    const byId = sessions.byId?.[sessionId]?.projectionValues?.turnOutline
    if (Array.isArray(byId)) return byId
    const direct = sessions[sessionId]?.turnOutline
    if (Array.isArray(direct)) return direct
  }
  if (Array.isArray(sessions)) {
    const match = sessions.find(item => item?.id === sessionId)
    return Array.isArray(match?.turnOutline) ? match.turnOutline : null
  }
  return null
}

function formatTurnLabel(turn, endTurn) {
  if (!Number.isInteger(turn)) return ''
  if (Number.isInteger(endTurn) && endTurn > turn) return `T${turn}–${endTurn}`
  return `T${turn}`
}

function sameText(a, b) {
  const norm = s => String(s ?? '').replace(/…+$/, '').replace(/\s+/g, '').trim().toLowerCase()
  const na = norm(a)
  const nb = norm(b)
  return Boolean(na && nb && na === nb)
}

function formatShortTime(ms) {
  if (!Number.isFinite(ms)) return ''
  try {
    const d = new Date(ms)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  } catch { return '' }
}

function laneToneClass(lane) {
  if (lane === 1) return 'dsb-tmap-lane-1'
  if (lane >= 2) return 'dsb-tmap-lane-2'
  return 'dsb-tmap-lane-0'
}

const normMatch = text => String(text ?? '').replace(/\s+/g, '').toLowerCase()
const rowMatchesId = (row, messageId) => row.getAttribute('data-bt-message-id') === messageId
  || (row.getAttribute('data-bt-message-ids')?.split(' ').includes(messageId) ?? false)

function findMountedMessageRow(root, { sessionId, sessionIds, strictSession = false, turn, snippet, role, group, messageId }) {
  const selector = messageId
    ? '[data-bt-message-id]'
    : Number.isInteger(turn)
      ? `[data-bt-message-turn="${turn}"]`
      : '[data-bt-message-session]'
  const allowed = !strictSession && Array.isArray(sessionIds) && sessionIds.length > 0
    ? new Set([sessionId, ...sessionIds].filter(Boolean))
    : null
  const rows = [...(root?.querySelectorAll?.(selector) ?? [])].filter((row) => {
    const rowSession = row.getAttribute('data-bt-message-session')
    return allowed ? allowed.has(rowSession) : rowSession === sessionId
  })
  const preferred = role === undefined ? rows : rows.filter(row => row.getAttribute('data-bt-message-role') === role)
  if (messageId) return preferred.find(row => rowMatchesId(row, messageId))
  if (group) return preferred[0]
  const needle = normMatch(snippet).replace(/^…/, '')
  const matched = needle ? preferred.filter(row => normMatch(row.textContent).includes(needle)) : []
  return matched[0] ?? preferred[0] ?? rows[0]
}

const activeHighlights = new WeakMap()
function highlightRow(row) {
  if (!row) return
  activeHighlights.get(row)?.()
  row.scrollIntoView?.({ block: 'center', behavior: 'instant' })
  row.classList?.add?.(HIGHLIGHT_CLASS)
  const clear = () => {
    clearTimeout(timer)
    row.classList?.remove?.(HIGHLIGHT_CLASS)
    activeHighlights.delete(row)
  }
  const timer = setTimeout(clear, HIGHLIGHT_MS)
  activeHighlights.set(row, clear)
}

const THREAD_MAP_CSS = `
.dsb-tmap{display:flex;flex-direction:column;flex:1;min-height:0;height:100%;background:var(--bt-main);color:var(--bt-ink);overflow:hidden}
.dsb-tmap-bar{flex:none;display:flex;align-items:center;gap:6px;min-height:40px;padding:4px 8px;border-bottom:.5px solid var(--bt-line);box-sizing:border-box}
.dsb-tmap-seg{display:inline-flex;align-items:center;padding:2px;border-radius:8px;background:var(--bt-hover);gap:2px}
.dsb-tmap-seg>button{height:24px;padding:0 9px;border:0;border-radius:6px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;font-weight:500;display:inline-flex;align-items:center;gap:5px;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.dsb-tmap-seg>button:hover{color:var(--bt-ink)}
.dsb-tmap-seg>button[aria-pressed=true]{background:var(--bt-main);color:var(--bt-ink);box-shadow:0 1px 2px rgba(0,0,0,.06)}
.dsb-tmap-seg>button:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-1px}
.dsb-tmap-bar-end{margin-left:auto;display:inline-flex;align-items:center;gap:4px;flex:none}
.dsb-tmap-btn{height:26px;padding:0 10px;border:1px solid var(--bt-line-2);border-radius:8px;background:transparent;color:var(--bt-ink);font:inherit;font-size:12px;display:inline-flex;align-items:center;gap:4px;cursor:pointer;transition:background-color .12s ease,border-color .12s ease}
.dsb-tmap-btn:hover:not(:disabled){background:var(--bt-hover)}
.dsb-tmap-btn:disabled{opacity:.45;cursor:default}
.dsb-tmap-btn:focus-visible,.dsb-tmap-icon-btn:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-1px}
.dsb-tmap-range{height:26px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.dsb-tmap-range:hover{background:var(--bt-hover);color:var(--bt-ink)}
.dsb-tmap-range[aria-pressed=true]{background:var(--bt-hover);color:var(--bt-ink)}
.dsb-tmap-range:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-1px}
.dsb-tmap-icon-btn{width:26px;height:26px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.dsb-tmap-icon-btn:hover{background:var(--bt-hover);color:var(--bt-ink)}
.dsb-tmap-tab-num{font-size:11px;font-weight:500;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.dsb-tmap-status{flex:none;display:flex;align-items:center;gap:8px;min-height:26px;padding:4px 12px;border-bottom:.5px solid var(--bt-line);font-size:12px;color:var(--bt-ink-2)}
.dsb-tmap-status-msg{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsb-tmap-status[data-status=error] .dsb-tmap-status-msg{color:var(--bt-danger);white-space:normal}
.dsb-tmap-link-btn{flex:none;border:0;background:none;padding:2px 6px;border-radius:6px;color:var(--bt-accent);font:inherit;font-size:11px;font-weight:500;cursor:pointer}
.dsb-tmap-link-btn:hover{background:var(--bt-hover)}
.dsb-tmap-link-btn:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-1px}

/* Restrained graph tones: monochrome trunk + single accent for side branch */
.dsb-tmap-lane-0{--tmap-lane:var(--bt-ink-2)}
.dsb-tmap-lane-1{--tmap-lane:var(--bt-accent)}
.dsb-tmap-lane-2{--tmap-lane:var(--bt-warn)}

/* Quiet borderless starting goal strip */
.dsb-tmap-goal{flex:none;display:flex;flex-direction:column;gap:2px;width:100%;padding:10px 14px 11px;border:0;border-bottom:.5px solid var(--bt-line);background:transparent;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer;box-sizing:border-box;transition:background-color .12s ease}
.dsb-tmap-goal:hover{background:var(--bt-hover)}
.dsb-tmap-goal:focus-visible,.dsb-tmap-row-hit:focus-visible,.dsb-tmap-meta-btn:focus-visible,.dsb-tmap-act:focus-visible,.dsb-tmap-clear-btn:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-1px}
.dsb-tmap-goal-top{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0}
.dsb-tmap-goal-label{font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.dsb-tmap-goal-title{font-size:13px;line-height:19px;font-weight:550;color:var(--bt-ink);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}

/* Scrollable flowchart + precision SVG Bezier rail */
.dsb-tmap-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:10px 10px 24px;box-sizing:border-box}
.dsb-tmap-flow{position:relative;min-height:48px;--tmap-rail-w:24px}
.dsb-tmap-rail{position:absolute;left:0;top:0;pointer-events:none;overflow:visible}
.dsb-tmap-edge{fill:none;stroke-linecap:round;stroke-linejoin:round;transition:opacity .15s ease,stroke-width .15s ease}
.dsb-tmap-edge-main{stroke:color-mix(in srgb,var(--bt-ink) 18%,transparent);stroke-width:1.5}
.dsb-tmap-edge-main.is-lit{stroke:var(--bt-ink-2);stroke-width:1.75}
.dsb-tmap-edge-fork,.dsb-tmap-edge-branch,.dsb-tmap-edge-merge{stroke:color-mix(in srgb,var(--tmap-lane) 58%,transparent);stroke-width:1.5}
.dsb-tmap-edge.is-lit:not(.dsb-tmap-edge-main){stroke:var(--tmap-lane);stroke-width:1.85}
.dsb-tmap-edge.is-dim,.dsb-tmap-stub.is-dim,.dsb-tmap-pt.is-dim{opacity:.22}
.dsb-tmap-stub{stroke:color-mix(in srgb,var(--tmap-lane) 52%,transparent);stroke-width:1.4;stroke-dasharray:2 3;stroke-linecap:round;transition:opacity .15s ease}

.dsb-tmap-pt{transition:opacity .15s ease}
.dsb-tmap-pt-origin{fill:var(--bt-ink);stroke:var(--bt-main);stroke-width:1.75}
.dsb-tmap-pt-fill{fill:var(--bt-ink-2);stroke:var(--bt-main);stroke-width:1.6}
.dsb-tmap-pt-decision{fill:var(--bt-ink);stroke:var(--bt-main);stroke-width:1.5}
.dsb-tmap-pt-merge-outer{fill:var(--bt-main);stroke:var(--bt-ink);stroke-width:1.6}
.dsb-tmap-pt-merge-inner{fill:var(--bt-accent)}
.dsb-tmap-pt-open{fill:var(--bt-main);stroke:var(--tmap-lane);stroke-width:1.75}
.dsb-tmap-pt-ring{fill:none;stroke:var(--bt-accent-soft);stroke-width:2.5}
.dsb-tmap-pt.is-now .dsb-tmap-pt-fill,.dsb-tmap-pt.is-selected .dsb-tmap-pt-fill{fill:var(--bt-accent)}

/* Clean borderless timeline rows */
.dsb-tmap-list{display:flex;flex-direction:column;gap:2px;padding-left:var(--tmap-rail-w,24px);min-width:0}
.dsb-tmap-row{position:relative;border-radius:8px;transition:background-color .12s ease,opacity .15s ease;min-width:0}
.dsb-tmap-row:hover,.dsb-tmap-row.is-selected{background:var(--bt-hover)}
.dsb-tmap-row.is-dim{opacity:.38}
.dsb-tmap-row-hit{display:flex;flex-direction:column;gap:2px;width:100%;padding:7px 8px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;box-sizing:border-box}
.dsb-tmap-row-hit.has-meta{padding-bottom:3px}
.dsb-tmap-row-head{position:relative;display:flex;align-items:baseline;gap:8px;min-width:0}
.dsb-tmap-dot-anchor{position:absolute;left:0;top:9px;width:1px;height:1px;pointer-events:none}
.dsb-tmap-row-title{flex:1;min-width:0;font-size:13px;line-height:18px;font-weight:500;color:var(--bt-ink);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.dsb-tmap-row.has-acts:hover .dsb-tmap-row-title,.dsb-tmap-row.has-acts:focus-within .dsb-tmap-row-title{mask-image:linear-gradient(to left,transparent 24px,#000 44px)}
.dsb-tmap-row.is-side .dsb-tmap-row-title{color:var(--bt-ink-2)}
.dsb-tmap-row.is-side:hover .dsb-tmap-row-title{color:var(--bt-ink)}
.dsb-tmap-row-sum{font-size:12px;line-height:17px;color:var(--bt-ink-2);display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.dsb-tmap-turn{flex:none;font-size:11px;line-height:16px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums;white-space:nowrap;transition:opacity .12s ease,color .12s ease}
.dsb-tmap-row.is-now .dsb-tmap-turn,.dsb-tmap-row.is-selected .dsb-tmap-turn,.dsb-tmap-goal:hover .dsb-tmap-turn{color:var(--bt-accent)}
.dsb-tmap-row-acts{position:absolute;top:4px;right:4px;display:inline-flex;align-items:center;gap:1px;background:transparent;opacity:0;pointer-events:none;transition:opacity .12s ease}
.dsb-tmap-row.has-acts:hover .dsb-tmap-row-acts,.dsb-tmap-row.has-acts:focus-within .dsb-tmap-row-acts{opacity:1;pointer-events:auto}
.dsb-tmap-row.has-acts:hover .dsb-tmap-turn,.dsb-tmap-row.has-acts:focus-within .dsb-tmap-turn{opacity:0}

/* Quiet typographic metadata (no pill soup) */
.dsb-tmap-row-meta{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:0 8px 6px;font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.dsb-tmap-meta-text{min-width:0;max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsb-tmap-meta-btn{border:0;padding:0;border-radius:4px;background:none;color:var(--bt-ink-2);font:inherit;font-size:11px;line-height:16px;font-variant-numeric:tabular-nums;cursor:pointer;transition:color .12s ease}
.dsb-tmap-meta-btn:hover{color:var(--bt-ink)}
.dsb-tmap-meta-todo:hover{color:var(--bt-accent)}
.dsb-tmap-earlier{display:flex;flex-direction:column;gap:4px;padding:0 8px 7px}
.dsb-tmap-earlier-quote{margin:0;padding:1px 0 1px 8px;border-left:2px solid var(--bt-line-2);font-size:12px;line-height:17px;color:var(--bt-ink-2);overflow-wrap:anywhere}
.dsb-tmap-earlier-note{margin:0;font-size:11px;line-height:16px;color:var(--bt-ink-2)}

/* Empty state */
.dsb-tmap-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:28px 20px;text-align:center}
.dsb-tmap-empty-title{font-size:13px;font-weight:500;color:var(--bt-ink)}
.dsb-tmap-empty-note{max-width:260px;font-size:12px;line-height:18px;color:var(--bt-ink-2)}

/* Minimal native checklist (To-dos tab) */
.dsb-tmap-todos-wrap{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}
.dsb-tmap-add{flex:none;display:flex;align-items:center;gap:8px;min-height:40px;padding:4px 12px;border-bottom:.5px solid var(--bt-line);box-sizing:border-box;transition:border-color .12s ease,box-shadow .12s ease}
.dsb-tmap-add:focus-within{border-bottom-color:var(--bt-accent);box-shadow:inset 0 -1px 0 var(--bt-accent)}
.dsb-tmap-add-ico{flex:none;display:inline-flex;color:var(--bt-ink-3);transition:color .12s ease}
.dsb-tmap-add:focus-within .dsb-tmap-add-ico{color:var(--bt-accent)}
.dsb-tmap-add-ico svg{width:14px;height:14px}
.dsb-tmap-add-in{flex:1;min-width:0;height:30px;padding:0;border:0;background:transparent;color:var(--bt-ink);font:inherit;font-size:13px;line-height:18px;outline:none}
.dsb-tmap-add-in::placeholder{color:var(--bt-ink-3)}
.dsb-tmap-filter{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 12px;border-bottom:.5px solid var(--bt-line);background:var(--bt-hover);font-size:11px;color:var(--bt-ink-2)}
.dsb-tmap-filter-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsb-tmap-todo-scroll{padding:10px 8px 24px}
.dsb-tmap-todo-sec{display:flex;flex-direction:column;gap:2px}
.dsb-tmap-todo-sec.is-done-sec{margin-top:16px;padding-top:12px;border-top:.5px solid var(--bt-line)}
.dsb-tmap-todo-head{display:flex;align-items:center;gap:6px;padding:0 8px 6px}
.dsb-tmap-sec-title{font-size:11px;font-weight:500;color:var(--bt-ink-3)}
.dsb-tmap-todo-num{font-size:11px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.dsb-tmap-clear-btn{margin-left:auto;border:0;background:none;padding:2px 6px;border-radius:6px;color:var(--bt-ink-3);font:inherit;font-size:11px;cursor:pointer}
.dsb-tmap-clear-btn:hover{background:var(--bt-hover);color:var(--bt-ink)}
.dsb-tmap-todo-list{display:flex;flex-direction:column;gap:1px}
.dsb-tmap-todo{display:flex;align-items:flex-start;gap:8px;padding:7px 8px;border-radius:8px;transition:background-color .12s ease;min-width:0}
.dsb-tmap-todo:hover,.dsb-tmap-todo.is-highlight{background:var(--bt-hover)}
.dsb-tmap-todo-check{position:relative;flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;margin-top:1px;cursor:pointer}
.dsb-tmap-cb-in{position:absolute;opacity:0;width:1px;height:1px;margin:0;pointer-events:none}
.dsb-tmap-cb{flex:none;width:15px;height:15px;border-radius:4px;border:1.5px solid var(--bt-line-2);background:transparent;color:var(--bt-accent-ink);display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;transition:background-color .12s ease,border-color .12s ease}
.dsb-tmap-cb svg{width:10px;height:10px;stroke-width:2.3;animation:dsb-tmap-pop 180ms cubic-bezier(.16,1,.3,1)}
@keyframes dsb-tmap-pop{from{scale:.5;opacity:0}}
.dsb-tmap-todo-check[data-checked] .dsb-tmap-cb{border-color:var(--bt-accent);background:var(--bt-accent)}
.dsb-tmap-cb-in:focus-visible+.dsb-tmap-cb{outline:2px solid var(--bt-accent);outline-offset:2px}
.dsb-tmap-todo-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.dsb-tmap-todo-text{font-size:13px;line-height:19px;color:var(--bt-ink);overflow-wrap:anywhere}
.dsb-tmap-todo.is-done .dsb-tmap-todo-text{text-decoration:line-through;color:var(--bt-ink-3)}
.dsb-tmap-todo-meta{display:flex;align-items:center;gap:8px;font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.dsb-tmap-todo-acts{flex:none;display:inline-flex;align-items:center;gap:1px;opacity:0;transition:opacity .12s ease}
.dsb-tmap-todo:hover .dsb-tmap-todo-acts,.dsb-tmap-todo:focus-within .dsb-tmap-todo-acts{opacity:1}
.dsb-tmap-act{width:24px;height:24px;padding:0;border:0;border-radius:6px;background:none;color:var(--bt-ink-3);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.dsb-tmap-act svg{width:13px;height:13px}
.dsb-tmap-act:hover:not(:disabled){background:var(--bt-active);color:var(--bt-ink)}
.dsb-tmap-act-del:hover:not(:disabled){color:var(--bt-danger)}
.dsb-tmap-act:disabled{opacity:.4;cursor:default}

/* Quiet skeleton state */
.dsb-tmap-skel{padding:14px 12px;display:flex;flex-direction:column;gap:14px}
.dsb-tmap-skel-row{display:flex;align-items:center;gap:12px;padding:2px 4px}
.dsb-tmap-skel-dot{width:7px;height:7px;border-radius:50%;background:var(--bt-hover);animation:dsb-tmap-pulse 1.4s ease-in-out infinite}
.dsb-tmap-skel-lines{flex:1;display:flex;flex-direction:column;gap:6px}
.dsb-tmap-skel-bar{height:10px;border-radius:4px;background:var(--bt-hover);animation:dsb-tmap-pulse 1.4s ease-in-out infinite}
.dsb-tmap-skel-bar.is-sub{height:8px;opacity:.65}
@keyframes dsb-tmap-pulse{0%,100%{opacity:.45}50%{opacity:.85}}

@media (hover:none){
  .dsb-tmap-row-acts,.dsb-tmap-todo-acts{opacity:1;pointer-events:auto}
  .dsb-tmap-row-acts{position:static;padding:0 8px 4px;background:transparent}
  .dsb-tmap-row.has-acts:hover .dsb-tmap-row-title,.dsb-tmap-row.has-acts:focus-within .dsb-tmap-row-title{mask-image:none}
  .dsb-tmap-row.has-acts:hover .dsb-tmap-turn,.dsb-tmap-row.has-acts:focus-within .dsb-tmap-turn{opacity:1}
  .dsb-tmap-act{width:32px;height:32px}
}
@media (prefers-reduced-motion:reduce){
  .dsb-tmap-cb svg,.dsb-tmap-skel-dot,.dsb-tmap-skel-bar{animation:none}
  .dsb-tmap-goal,.dsb-tmap-row,.dsb-tmap-edge,.dsb-tmap-stub,.dsb-tmap-pt,.dsb-tmap-turn,.dsb-tmap-row-acts,.dsb-tmap-meta-btn,.dsb-tmap-add,.dsb-tmap-add-ico,.dsb-tmap-todo,.dsb-tmap-cb,.dsb-tmap-todo-acts,.dsb-tmap-act{transition:none}
}
`

export function apply(ctx) {
  const react = ctx.get?.('react')
  if (!react || typeof react.createElement !== 'function') {
    throw new Error('dsbot-thread-map UI plugin requires the host react service.')
  }
  const {
    createElement: h,
    Fragment,
    useState,
    useEffect,
    useMemo,
    useCallback,
    useRef,
  } = react
  const useLayoutEffect = react.useLayoutEffect || useEffect
  const localeService = ctx.get?.('locale') ?? null

  const ThreadMapIcon = () => h('svg', {
    width: 16, height: 16, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.55, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  },
    h('circle', { cx: 6, cy: 4.5, r: 2 }),
    h('circle', { cx: 6, cy: 15.5, r: 2 }),
    h('circle', { cx: 14, cy: 10, r: 2 }),
    h('path', { d: 'M6 6.5v7' }),
    h('path', { d: 'M6 7c0 2.1 2.2 3 6 3' }),
    h('path', { d: 'M12 10c-3.8 0-6 .9-6 3' }))

  const PlusIcon = () => h('svg', {
    width: 14, height: 14, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  }, h('path', { d: 'M10 4.5v11M4.5 10h11' }))

  const CheckIcon = () => h('svg', {
    width: 10, height: 10, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
    strokeWidth: 2.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  }, h('path', { d: 'M4.5 10.5l3.5 3.5 7.5-8' }))

  const CloseIcon = () => h('svg', {
    width: 13, height: 13, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  }, h('path', { d: 'M5.5 5.5l9 9M14.5 5.5l-9 9' }))

  const RefreshIcon = () => h('svg', {
    width: 14, height: 14, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  },
    h('path', { d: 'M15.5 10a5.5 5.5 0 1 1-1.6-3.9' }),
    h('path', { d: 'M15.5 3.5v3.5H12' }))

  const SendDraftIcon = () => h('svg', {
    width: 13, height: 13, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  }, h('path', { d: 'M4.5 10h11M11 5.5L15.5 10 11 14.5' }))

  const ShareGroupIcon = () => h('svg', {
    width: 13, height: 13, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.55, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  },
    h('circle', { cx: 7.5, cy: 7.5, r: 2.5 }),
    h('path', { d: 'M3.2 15.6c.5-2.2 2.1-3.6 4.3-3.6s3.8 1.4 4.3 3.6' }),
    h('path', { d: 'M13 6.3a2.3 2.3 0 0 1 0 4.2M14.5 12.6c1.1.5 1.9 1.5 2.2 3' }))

  function useLang() {
    const [lang, setLang] = useState(() => resolveLang(localeService))
    useEffect(() => {
      if (!localeService || typeof localeService.subscribe !== 'function') return undefined
      return localeService.subscribe(() => setLang(resolveLang(localeService)))
    }, [])
    return lang
  }

  function useActiveTranscriptTurn(sessionId, enabled) {
    const [activeTurn, setActiveTurn] = useState(null)
    useEffect(() => {
      if (!enabled || !sessionId || typeof document === 'undefined') {
        setActiveTurn(null)
        return undefined
      }
      let frame = 0
      const measure = () => {
        frame = 0
        const scroller = document.querySelector('[data-bt-scroll]')
        if (!scroller) return
        const box = scroller.getBoundingClientRect()
        const focusY = box.top + Math.min(box.height * 0.36, 260)
        const rows = scroller.querySelectorAll('[data-bt-message-turn]')
        let bestTurn = null
        let bestDist = Infinity
        for (const row of rows) {
          const turn = Number(row.getAttribute('data-bt-message-turn'))
          if (!Number.isInteger(turn)) continue
          const r = row.getBoundingClientRect()
          if (r.bottom < box.top || r.top > box.bottom) continue
          const dist = Math.abs(r.top - focusY)
          if (dist < bestDist) {
            bestDist = dist
            bestTurn = turn
          }
        }
        if (bestTurn !== null) setActiveTurn(prev => (prev === bestTurn ? prev : bestTurn))
      }
      const schedule = () => {
        if (!frame && typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(measure)
      }
      const onScroll = (event) => {
        if (event?.target instanceof Element && !event.target.hasAttribute('data-bt-scroll')) return
        schedule()
      }
      document.addEventListener('scroll', onScroll, true)
      window.addEventListener('resize', schedule)
      schedule()
      return () => {
        if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
        document.removeEventListener('scroll', onScroll, true)
        window.removeEventListener('resize', schedule)
      }
    }, [sessionId, enabled])
    return activeTurn
  }

  function FlowRailSvg({ graph, lineage, activeNodeId, inViewNodeId, selectedNodeId }) {
    if (graph.points.length === 0) return null
    const dimming = lineage !== null
    return h('svg', {
      className: 'dsb-tmap-rail',
      width: graph.railWidth,
      height: graph.height,
      viewBox: `0 0 ${graph.railWidth} ${graph.height}`,
      'aria-hidden': true,
    },
    graph.edges.map((edge) => {
      const lit = !dimming || lineage.edgeIds.has(edge.id)
      const cls = [
        'dsb-tmap-edge',
        `dsb-tmap-edge-${edge.kind}`,
        laneToneClass(edge.lane),
        dimming ? (lit ? 'is-lit' : 'is-dim') : '',
      ].filter(Boolean).join(' ')
      return h('path', { key: edge.id, d: edge.d, className: cls })
    }),
    graph.stubs.map((stub) => {
      const lit = !dimming || lineage.nodeIds.has(stub.nodeId)
      const cls = [
        'dsb-tmap-stub',
        laneToneClass(stub.lane),
        dimming ? (lit ? 'is-lit' : 'is-dim') : '',
      ].filter(Boolean).join(' ')
      return h('line', { key: stub.id, x1: stub.x, y1: stub.y1, x2: stub.x, y2: stub.y2, className: cls })
    }),
    graph.points.map((pt) => {
      const lit = !dimming || lineage.nodeIds.has(pt.id)
      const isNow = pt.id === inViewNodeId
      const isSelected = pt.id === selectedNodeId || pt.id === activeNodeId
      const isSide = (pt.lane ?? 0) > 0
      const groupCls = [
        'dsb-tmap-pt',
        `dsb-tmap-pt-${pt.kind}`,
        laneToneClass(pt.lane),
        dimming ? (lit ? 'is-lit' : 'is-dim') : '',
        isNow ? 'is-now' : '',
        isSelected ? 'is-selected' : '',
      ].filter(Boolean).join(' ')
      const focusRing = (isNow || isSelected)
        ? h('circle', { cx: pt.x, cy: pt.y, r: 7, className: 'dsb-tmap-pt-ring' })
        : null

      if (pt.kind === 'origin') {
        return h('g', { key: pt.id, className: groupCls },
          focusRing,
          h('circle', { cx: pt.x, cy: pt.y, r: 4, className: 'dsb-tmap-pt-origin' }))
      }
      if (pt.kind === 'merge') {
        return h('g', { key: pt.id, className: groupCls },
          focusRing,
          h('circle', { cx: pt.x, cy: pt.y, r: 4.2, className: 'dsb-tmap-pt-merge-outer' }),
          h('circle', { cx: pt.x, cy: pt.y, r: 1.7, className: 'dsb-tmap-pt-merge-inner' }))
      }
      if (pt.kind === 'decision') {
        return h('g', { key: pt.id, className: groupCls },
          focusRing,
          h('rect', {
            x: pt.x - 3.1,
            y: pt.y - 3.1,
            width: 6.2,
            height: 6.2,
            rx: 1.1,
            transform: `rotate(45 ${pt.x} ${pt.y})`,
            className: 'dsb-tmap-pt-decision',
          }))
      }
      if (isSide || pt.kind === 'open' || pt.status === 'open') {
        return h('g', { key: pt.id, className: groupCls },
          focusRing,
          h('circle', { cx: pt.x, cy: pt.y, r: 3.5, className: 'dsb-tmap-pt-open' }))
      }
      return h('g', { key: pt.id, className: groupCls },
        focusRing,
        h('circle', { cx: pt.x, cy: pt.y, r: pt.status === 'active' ? 3.5 : 3, className: 'dsb-tmap-pt-fill' }))
    }))
  }

  function FlowNodeRow({
    t,
    node,
    mergedBranchLabels,
    isBranchHead,
    branchSize,
    hiddenCount,
    isCollapsed,
    openTodoCount,
    showPartTag,
    dimmed,
    isSelected,
    isInView,
    earlierHint,
    readOnly,
    todoBusy,
    onHover,
    onJump,
    onToggleCollapse,
    onOpenTodosForNode,
    onAskNode,
    onAddTodoFromNode,
    registerAnchor,
  }) {
    const turnLabel = formatTurnLabel(node.turn, node.endTurn)
    const timeLabel = formatShortTime(node.time)
    const isSide = (node.lane ?? 0) > 0
    const showSummary = Boolean(node.summary && !sameText(node.title, node.summary))
    const showCollapse = isBranchHead && branchSize > 1
    const hasMeta = Boolean(
      showPartTag
      || node.speaker
      || mergedBranchLabels.length > 0
      || showCollapse
      || openTodoCount > 0,
    )
    const rowCls = [
      'dsb-tmap-row',
      laneToneClass(node.lane),
      isSide ? 'is-side' : 'is-main',
      !readOnly ? 'has-acts' : '',
      dimmed ? 'is-dim' : '',
      isSelected ? 'is-selected' : '',
      isInView ? 'is-now' : '',
    ].filter(Boolean).join(' ')

    return h('div', {
      role: 'listitem',
      className: rowCls,
      'data-node-id': node.id,
      'data-kind': node.kind,
      'data-lane': node.lane ?? 0,
      onMouseEnter: () => onHover(node.id),
      onMouseLeave: () => onHover(null),
    },
    h('button', {
      type: 'button',
      className: hasMeta || earlierHint ? 'dsb-tmap-row-hit has-meta' : 'dsb-tmap-row-hit',
      'aria-current': isSelected || isInView ? 'location' : undefined,
      title: turnLabel ? t('Jump to {turn}', { turn: turnLabel }) : t('Jump to message'),
      onClick: () => onJump(node),
    },
    h('span', { className: 'dsb-tmap-row-head' },
      h('span', { className: 'dsb-tmap-dot-anchor', ref: el => registerAnchor(node.id, el), 'aria-hidden': true }),
      h('span', { className: 'dsb-tmap-row-title' }, node.title),
      turnLabel ? h('span', { className: 'dsb-tmap-turn', title: timeLabel || undefined }, turnLabel) : null),
    showSummary ? h('span', { className: 'dsb-tmap-row-sum' }, node.summary) : null),

    !readOnly
      ? h('div', { className: 'dsb-tmap-row-acts' },
          h('button', {
            type: 'button',
            className: 'dsb-tmap-act',
            disabled: todoBusy,
            title: t('Save as to-do'),
            'aria-label': t('Save as to-do'),
            onClick: (event) => { event.stopPropagation(); onAddTodoFromNode(node) },
          }, h(PlusIcon)),
          h('button', {
            type: 'button',
            className: 'dsb-tmap-act',
            title: t('Add to chat'),
            'aria-label': t('Add to chat'),
            onClick: (event) => { event.stopPropagation(); onAskNode(node) },
          }, h(SendDraftIcon)))
      : null,

    hasMeta
      ? h('div', { className: 'dsb-tmap-row-meta' },
          mergedBranchLabels.length > 0
            ? h('span', { className: 'dsb-tmap-meta-text' }, t('Merged {label}', { label: mergedBranchLabels.join(', ') }))
            : null,
          showPartTag ? h('span', { className: 'dsb-tmap-meta-text' }, t('Part {n}', { n: (node.partIndex ?? 0) + 1 })) : null,
          node.speaker ? h('span', { className: 'dsb-tmap-meta-text' }, node.speaker) : null,
          showCollapse
            ? h('button', {
                type: 'button',
                className: 'dsb-tmap-meta-btn',
                'aria-expanded': !isCollapsed,
                onClick: (event) => { event.stopPropagation(); onToggleCollapse(node.branchId) },
              }, isCollapsed
                ? t('+{count} hidden', { count: hiddenCount })
                : t('Fold {count}', { count: branchSize }))
            : null,
          openTodoCount > 0
            ? h('button', {
                type: 'button',
                className: 'dsb-tmap-meta-btn dsb-tmap-meta-todo',
                onClick: (event) => { event.stopPropagation(); onOpenTodosForNode(node.id) },
              }, openTodoCount === 1 ? t('1 to-do') : t('{count} to-dos', { count: openTodoCount }))
            : null)
      : null,

    earlierHint
      ? h('div', { className: 'dsb-tmap-earlier' },
          node.snippet && !sameText(node.title, node.snippet)
            ? h('blockquote', { className: 'dsb-tmap-earlier-quote' }, node.snippet)
            : null,
          h('p', { className: 'dsb-tmap-earlier-note' }, t('This node is in an earlier part. Scroll up in the chat to load earlier messages.')))
      : null)
  }

  function TodoRow({ t, item, isGroup, readOnly, busy, highlighted, onToggle, onRemove, onJump, onAsk, onSyncRoom }) {
    const turnLabel = Number.isInteger(item.turn) ? `T${item.turn}` : ''
    const isShared = item.source === 'room' || Boolean(item.syncedRoomTodoId)
    return h('div', {
      role: 'listitem',
      className: ['dsb-tmap-todo', item.done ? 'is-done' : '', highlighted ? 'is-highlight' : ''].filter(Boolean).join(' '),
      'data-todo-id': item.id,
    },
    h('label', { className: 'dsb-tmap-todo-check', 'data-checked': item.done || undefined },
      h('input', {
        type: 'checkbox',
        className: 'dsb-tmap-cb-in',
        checked: item.done === true,
        disabled: readOnly || busy,
        'aria-label': item.done ? t('Mark incomplete: {text}', { text: item.text }) : t('Mark complete: {text}', { text: item.text }),
        onChange: () => onToggle(item),
      }),
      h('span', { className: 'dsb-tmap-cb', 'aria-hidden': true }, item.done ? h(CheckIcon) : null)),
    h('div', { className: 'dsb-tmap-todo-body' },
      h('span', { className: 'dsb-tmap-todo-text' }, item.text),
      (turnLabel || isShared)
        ? h('div', { className: 'dsb-tmap-todo-meta' },
            turnLabel
              ? h('button', {
                  type: 'button',
                  className: 'dsb-tmap-meta-btn',
                  title: t('Jump to {turn}', { turn: turnLabel }),
                  onClick: () => onJump(item),
                }, turnLabel)
              : null,
            isShared ? h('span', { className: 'dsb-tmap-meta-text' }, t('Shared')) : null)
        : null),
    h('div', { className: 'dsb-tmap-todo-acts' },
      !readOnly && !item.done
        ? h('button', {
            type: 'button',
            className: 'dsb-tmap-act',
            title: t('Add to chat'),
            'aria-label': t('Add to chat'),
            onClick: () => onAsk(item),
          }, h(SendDraftIcon))
        : null,
      !readOnly && isGroup && !isShared
        ? h('button', {
            type: 'button',
            className: 'dsb-tmap-act',
            disabled: busy,
            title: t('Add to group to-dos'),
            'aria-label': t('Add to group to-dos'),
            onClick: () => onSyncRoom(item),
          }, h(ShareGroupIcon))
        : null,
      !readOnly
        ? h('button', {
            type: 'button',
            className: 'dsb-tmap-act dsb-tmap-act-del',
            disabled: busy,
            title: t('Remove to-do'),
            'aria-label': t('Remove to-do'),
            onClick: () => onRemove(item),
          }, h(CloseIcon))
        : null))
  }

  const EMPTY_ROSTER = {}
  const useNoRoster = sel => sel(EMPTY_ROSTER)
  const useNoSessions = () => ''
  const useNoStatus = () => false

  function ThreadMapPane({ sessionId, team, actions, visible = true, active = true }) {
    const isVisible = visible !== false && active !== false
    const lang = useLang()
    const t = useCallback((key, vars) => translate(lang, key, vars), [lang])

    const useRosterHook = typeof team?.useRoster === 'function'
      ? team.useRoster
      : (typeof team?.hooks?.useRoster === 'function' ? team.hooks.useRoster : useNoRoster)
    const useSessionsHook = typeof team?.useSessions === 'function'
      ? team.useSessions
      : (typeof team?.hooks?.useSessions === 'function' ? team.hooks.useSessions : useNoSessions)
    const useStatusHook = typeof team?.useSessionStatus === 'function'
      ? team.useSessionStatus
      : (typeof team?.hooks?.useSessionStatus === 'function' ? team.hooks.useSessionStatus : useNoStatus)

    const roster = useRosterHook(r => r)
    const bot = sessionId
      ? (roster?.byId?.[sessionId] ?? (roster?.bots ?? []).find(b => b.id === sessionId || b.sessionId === sessionId || (b.parts ?? []).includes(sessionId)))
      : undefined
    const room = sessionId
      ? (roster?.roomsById?.[sessionId] ?? (roster?.rooms ?? []).find(r => r.id === sessionId || r.sessionId === sessionId || (r.parts ?? []).includes(sessionId)))
      : undefined
    const isGroup = room !== undefined
    const isTeamChat = bot !== undefined || room !== undefined
    const scopeId = bot?.id ?? room?.id ?? ''
    const activeSessionId = bot ? currentPartOf(bot) : (room ? (room.sessionId ?? room.id) : (sessionId ?? ''))
    const readOnly = Boolean(roster?.readOnly)

    const turnSignal = useSessionsHook((list) => {
      const outline = list ? turnOutlineOf(list, activeSessionId) : null
      const count = Array.isArray(outline) ? outline.length : 0
      const replies = Array.isArray(outline) ? outline.reduce((sum, entry) => sum + (entry?.response ? 1 : 0), 0) : 0
      return `${count}:${replies}`
    })
    const running = useStatusHook(map => map?.get?.(activeSessionId)?.running === true)
    const roomSeq = room?.seq ?? 0
    const roomTodoSig = isGroup ? (room?.todos ?? []).map(item => `${item.id}:${item.done ? 1 : 0}`).join(',') : ''

    const [tab, setTab] = useState('flow')
    const [rangeState, setRangeState] = useState({ scopeId: '', value: 'current' })
    const range = rangeState.scopeId === scopeId ? rangeState.value : 'current'
    const setRange = useCallback((next) => {
      setRangeState((prev) => {
        const cur = prev.scopeId === scopeId ? prev.value : 'current'
        const resolved = typeof next === 'function' ? next(cur) : next
        return { scopeId, value: resolved === 'all' ? 'all' : 'current' }
      })
    }, [scopeId])
    const [state, setState] = useState({
      loading: true,
      analyzing: false,
      map: null,
      staleCount: 0,
      hasEarlierParts: false,
      partCount: 1,
      error: null,
    })
    const [hoveredNodeId, setHoveredNodeId] = useState(null)
    const [selectedNodeId, setSelectedNodeId] = useState(null)
    const [earlierHintNodeId, setEarlierHintNodeId] = useState(null)
    const [collapsedBranches, setCollapsedBranches] = useState(() => new Set())
    const [todoDraft, setTodoDraft] = useState('')
    const [todoFilterNodeId, setTodoFilterNodeId] = useState(null)
    const [todoPending, setTodoPending] = useState(0)
    const [mutationError, setMutationError] = useState(null)
    const todoBusy = todoPending > 0

    const listRef = useRef(null)
    const anchorRefs = useRef(new Map())
    const [rowCenters, setRowCenters] = useState(() => Object.create(null))
    const mountedRef = useRef(true)
    const reqGenRef = useRef(0)
    const analyzeGenRef = useRef(0)
    const todoGenRef = useRef(0)
    const loadAbortRef = useRef(null)
    const activeKey = `${scopeId}\0${activeSessionId}\0${range}`
    const activeKeyRef = useRef(activeKey)
    activeKeyRef.current = activeKey

    useEffect(() => {
      mountedRef.current = true
      return () => {
        mountedRef.current = false
        loadAbortRef.current?.abort()
      }
    }, [])

    useEffect(() => {
      setHoveredNodeId(null)
      setSelectedNodeId(null)
      setEarlierHintNodeId(null)
      setTodoFilterNodeId(null)
    }, [activeKey])

    useEffect(() => {
      setCollapsedBranches(new Set())
      setTodoDraft('')
      setMutationError(null)
      analyzeGenRef.current += 1
      setState(prev => ({ ...prev, loading: Boolean(scopeId), analyzing: false, error: null }))
    }, [scopeId])

    const loadMap = useCallback(async (targetRange = range, { silent = false } = {}) => {
      if (!scopeId || !activeSessionId) return
      const targetKey = `${scopeId}\0${activeSessionId}\0${targetRange}`
      const gen = ++reqGenRef.current
      loadAbortRef.current?.abort()
      const controller = typeof AbortController === 'function' ? new AbortController() : null
      loadAbortRef.current = controller
      if (!silent) {
        setMutationError(null)
        setState(prev => ({ ...prev, loading: prev.map === null || prev.map.scopeId !== scopeId, error: null }))
      }
      try {
        const res = await postAction('read', { sessionId: activeSessionId, range: targetRange }, controller?.signal)
        if (!mountedRef.current || gen !== reqGenRef.current || activeKeyRef.current !== targetKey) return
        if (!silent) {
          setHoveredNodeId(null)
          setSelectedNodeId(null)
          setEarlierHintNodeId(null)
          setTodoFilterNodeId(null)
        }
        const serverError = typeof res?.lastError === 'string' && res.lastError ? res.lastError : null
        setState({
          loading: false,
          analyzing: res?.analyzing === true,
          map: res?.map ?? null,
          staleCount: Number.isFinite(res?.staleCount) ? res.staleCount : 0,
          hasEarlierParts: res?.hasEarlierParts === true,
          partCount: Number.isInteger(res?.partCount) ? res.partCount : 1,
          error: serverError,
        })
      } catch (error) {
        if (error?.name === 'AbortError') return
        if (!mountedRef.current || gen !== reqGenRef.current || activeKeyRef.current !== targetKey) return
        setState(prev => ({ ...prev, loading: false, error: t(error?.message ?? String(error)) }))
      }
    }, [scopeId, activeSessionId, range, t])

    const lastImmediateKeyRef = useRef('')
    useEffect(() => {
      if (!isVisible || !isTeamChat) return undefined
      const silent = lastImmediateKeyRef.current === activeKey
      lastImmediateKeyRef.current = activeKey
      if (!silent) {
        void loadMap(range, { silent: false })
        return () => { loadAbortRef.current?.abort() }
      }
      const timer = setTimeout(() => { void loadMap(range, { silent: true }) }, 120)
      return () => {
        clearTimeout(timer)
        loadAbortRef.current?.abort()
      }
    }, [isVisible, isTeamChat, activeKey, scopeId, activeSessionId, range, turnSignal, running, roomSeq, roomTodoSig, loadMap])

    const runAnalyze = useCallback(async () => {
      if (readOnly || !activeSessionId) return
      const targetKey = activeKeyRef.current
      const gen = ++reqGenRef.current
      const analyzeGen = ++analyzeGenRef.current
      loadAbortRef.current?.abort()
      setMutationError(null)
      setState(prev => ({ ...prev, analyzing: true, error: null }))
      try {
        const res = await postAction('analyze', { sessionId: activeSessionId, range, lang })
        if (!mountedRef.current || activeKeyRef.current !== targetKey || analyzeGen !== analyzeGenRef.current) return
        if (res?.cancelled) {
          setState(prev => ({ ...prev, analyzing: false }))
          return
        }
        reqGenRef.current = Math.max(reqGenRef.current, gen) + 1
        setState({
          loading: false,
          analyzing: false,
          map: res?.map ?? null,
          staleCount: Number.isFinite(res?.staleCount) ? res.staleCount : 0,
          hasEarlierParts: res?.hasEarlierParts === true,
          partCount: Number.isInteger(res?.partCount) ? res.partCount : 1,
          error: null,
        })
      } catch (error) {
        if (!mountedRef.current || activeKeyRef.current !== targetKey || analyzeGen !== analyzeGenRef.current) return
        setState(prev => ({ ...prev, analyzing: false, error: t(error?.message ?? String(error)) }))
      }
    }, [readOnly, activeSessionId, range, lang, t])

    const cancelAnalyze = useCallback(async () => {
      const targetKey = activeKeyRef.current
      const cancelGen = ++analyzeGenRef.current
      try { await postAction('cancel', { sessionId: activeSessionId, range }) } catch { /* ignore */ }
      if (mountedRef.current && activeKeyRef.current === targetKey && cancelGen === analyzeGenRef.current) {
        setState(prev => ({ ...prev, analyzing: false }))
      }
    }, [activeSessionId, range])

    const mutateTodo = useCallback(async (payload) => {
      if (readOnly || !activeSessionId) return false
      const targetKey = activeKeyRef.current
      const todoGen = ++todoGenRef.current
      const touchesRoom = isGroup && (
        payload?.action === 'sync-room'
        || payload?.action === 'clear-done'
        || Boolean(payload?.syncedRoomTodoId)
        || payload?.source === 'room'
      )
      setTodoPending(count => count + 1)
      setMutationError(null)
      try {
        const res = await postAction('todo', { sessionId: activeSessionId, range, ...payload })
        if (!mountedRef.current || activeKeyRef.current !== targetKey) return true
        if (todoGen === todoGenRef.current && Array.isArray(res?.todos)) {
          reqGenRef.current += 1
          loadAbortRef.current?.abort()
          setState(prev => (prev.map ? { ...prev, error: null, map: { ...prev.map, todos: res.todos } } : prev))
        }
        return true
      } catch (error) {
        if (mountedRef.current && activeKeyRef.current === targetKey) {
          setMutationError(t(error?.message ?? String(error)))
          if (touchesRoom) void loadMap(range, { silent: true })
        }
        return false
      } finally {
        if (mountedRef.current) setTodoPending(count => Math.max(0, count - 1))
      }
    }, [readOnly, activeSessionId, range, isGroup, loadMap, t])

    const map = state.map
    const allNodes = Array.isArray(map?.nodes) ? map.nodes : []
    const allBranches = Array.isArray(map?.branches) ? map.branches : []
    const branchById = useMemo(() => new Map(allBranches.map(b => [b.id, b])), [allBranches])
    const allTodos = Array.isArray(map?.todos) ? map.todos : []
    const openTodos = useMemo(() => allTodos.filter(item => !item.done), [allTodos])
    const doneTodos = useMemo(() => allTodos.filter(item => item.done), [allTodos])

    const openTodoCountByNode = useMemo(() => {
      const counts = new Map()
      for (const item of openTodos) {
        if (!item.nodeId) continue
        counts.set(item.nodeId, (counts.get(item.nodeId) ?? 0) + 1)
      }
      return counts
    }, [openTodos])

    const { visibleNodes, hiddenCountByHead, branchSizes } = useMemo(
      () => applyBranchCollapse(allNodes, collapsedBranches),
      [allNodes, collapsedBranches],
    )

    const branchHeadId = useMemo(() => {
      const heads = new Map()
      for (const node of visibleNodes) {
        if (node.branchId && node.branchId !== 'main' && !heads.has(node.branchId)) {
          heads.set(node.branchId, node.id)
        }
      }
      return heads
    }, [visibleNodes])

    const openBranchSet = useMemo(() => new Set(
      allBranches.filter(b => b.id !== 'main' && b.status === 'open').map(b => b.id),
    ), [allBranches])

    const activeTurn = useActiveTranscriptTurn(activeSessionId, isVisible && tab === 'flow' && allNodes.length > 0)
    const inViewNodeId = useMemo(() => {
      if (!Number.isInteger(activeTurn) || visibleNodes.length === 0) return null
      const exact = visibleNodes.find(node => node.isCurrentPart !== false && Number.isInteger(node.turn)
        && (node.turn === activeTurn || (Number.isInteger(node.endTurn) && activeTurn >= node.turn && activeTurn <= node.endTurn)))
      if (exact) return exact.id
      let closest = null
      for (const node of visibleNodes) {
        if (node.isCurrentPart !== false && Number.isInteger(node.turn) && node.turn <= activeTurn) {
          closest = node.id
        }
      }
      return closest
    }, [activeTurn, visibleNodes])

    const focusRailNodeId = selectedNodeId ?? inViewNodeId
    const prevActiveTurnRef = useRef(activeTurn)
    useEffect(() => {
      const prev = prevActiveTurnRef.current
      prevActiveTurnRef.current = activeTurn
      if (prev !== null && activeTurn !== null && prev !== activeTurn) setSelectedNodeId(null)
    }, [activeTurn])

    const registerAnchor = useCallback((id, el) => {
      if (el) anchorRefs.current.set(id, el)
      else anchorRefs.current.delete(id)
    }, [])

    const measureCenters = useCallback(() => {
      const container = listRef.current
      if (!container) return
      const containerRect = container.getBoundingClientRect?.()
      if (!containerRect) return
      const next = Object.create(null)
      let changed = false
      for (const node of visibleNodes) {
        const el = anchorRefs.current.get(node.id)
        if (!el) continue
        const r = el.getBoundingClientRect()
        next[node.id] = Math.round((r.top + r.height / 2 - containerRect.top) * 2) / 2
      }
      setRowCenters((prev) => {
        const prevKeys = Object.keys(prev)
        const nextKeys = Object.keys(next)
        if (prevKeys.length !== nextKeys.length) changed = true
        else {
          for (const k of nextKeys) {
            if (Math.abs((prev[k] ?? -999) - next[k]) >= 0.5) { changed = true; break }
          }
        }
        return changed ? next : prev
      })
    }, [visibleNodes])

    useLayoutEffect(() => {
      if (tab !== 'flow' || !isVisible) return undefined
      measureCenters()
      const container = listRef.current
      if (!container || typeof ResizeObserver !== 'function') return undefined
      const ro = new ResizeObserver(() => measureCenters())
      ro.observe(container)
      return () => ro.disconnect()
    }, [tab, isVisible, measureCenters, earlierHintNodeId, collapsedBranches])

    const graph = useMemo(
      () => computeFlowGraph(visibleNodes, rowCenters, { padLeft: 12, laneGap: 16, openBranches: openBranchSet }),
      [visibleNodes, rowCenters, openBranchSet],
    )

    const lineage = useMemo(
      () => (hoveredNodeId ? lineageOf(visibleNodes, graph.edges, hoveredNodeId) : null),
      [visibleNodes, graph.edges, hoveredNodeId],
    )

    const jumpToAnchor = useCallback((anchor, nodeId = null) => {
      if (!anchor) return
      if (nodeId) setSelectedNodeId(nodeId)
      const targetSession = anchor.sessionId || activeSessionId
      const isCurrent = targetSession === activeSessionId
      const groupSessionIds = isGroup
        ? [...new Set([room?.sessionId, room?.id, ...(room?.ownParts ?? [])].filter(Boolean))]
        : undefined
      const jumpSpec = {
        sessionId: targetSession,
        ...(Number.isInteger(anchor.turn) ? { turn: anchor.turn } : {}),
        ...(anchor.messageId ? { messageId: anchor.messageId } : {}),
        snippet: anchor.snippet ?? '',
        role: anchor.role === 'response' ? 'response' : 'prompt',
        ...(isGroup ? { group: true, sessionIds: groupSessionIds } : {}),
      }

      if (!isCurrent && typeof document !== 'undefined') {
        const mountedRow = findMountedMessageRow(document, {
          ...jumpSpec,
          // Earlier-part lookup must match the target part's exact sessionId (unless messageId is known),
          // never fall back to matching a sibling part that happens to share the same turn number.
          strictSession: Boolean(anchor.sessionId),
        })
        if (mountedRow) {
          highlightRow(mountedRow)
          setEarlierHintNodeId(null)
          return
        }
        const resolvedNodeId = nodeId
          ?? allNodes.find(n => n.sessionId === targetSession && Number.isInteger(anchor.turn) && n.turn === anchor.turn)?.id
          ?? null
        if (resolvedNodeId) {
          setTab('flow')
          setTodoFilterNodeId(null)
          setEarlierHintNodeId(resolvedNodeId)
        } else {
          setState(prev => ({ ...prev, error: t('This node is in an earlier part. Scroll up in the chat to load earlier messages.') }))
        }
        return
      }
      setEarlierHintNodeId(null)
      if (typeof actions?.openSession === 'function') {
        actions.openSession(activeSessionId, {
          ...(Number.isInteger(anchor.turn) ? { turn: anchor.turn } : {}),
          ...(anchor.messageId ? { messageId: anchor.messageId } : {}),
          snippet: anchor.snippet ?? '',
          role: anchor.role === 'response' ? 'response' : 'prompt',
          ...(isGroup ? { group: true, sessionIds: groupSessionIds } : {}),
        })
      } else if (typeof document !== 'undefined') {
        const row = findMountedMessageRow(document, jumpSpec)
        if (row) highlightRow(row)
      }
      if (typeof document !== 'undefined' && document.querySelector('.bt-panel[data-overlay]')) {
        actions?.closeOverlay?.()
      }
    }, [activeSessionId, isGroup, room, actions, allNodes, t])

    const insertDraft = useCallback((text) => {
      if (!text) return
      actions?.draftInsert?.(activeSessionId, text)
      if (typeof document !== 'undefined' && document.querySelector('.bt-panel[data-overlay]')) {
        actions?.closeOverlay?.()
      }
    }, [actions, activeSessionId])

    const handleAddTodoSubmit = async (event) => {
      event?.preventDefault?.()
      const text = todoDraft.trim()
      if (!text || todoBusy || readOnly) return
      const ok = await mutateTodo({ action: 'add', text })
      if (ok && mountedRef.current) {
        setTodoDraft(prev => (prev.trim() === text ? '' : prev))
      }
    }

    const toggleCollapseBranch = (branchId) => {
      setCollapsedBranches((prev) => {
        const next = new Set(prev)
        if (next.has(branchId)) next.delete(branchId)
        else next.add(branchId)
        return next
      })
    }

    if (!isTeamChat) {
      return h('div', { className: 'dsb-tmap', 'data-mode': 'empty' },
        h('div', { className: 'dsb-tmap-empty' },
          h('div', { className: 'dsb-tmap-empty-title' }, t('Thread map')),
          h('div', { className: 'dsb-tmap-empty-note' }, t('Open a Bot or group chat to view its Thread map.'))))
    }

    const hasNodes = allNodes.length > 0
    const isAi = map?.mode === 'ai'
    const filteredOpenTodos = todoFilterNodeId ? openTodos.filter(item => item.nodeId === todoFilterNodeId) : openTodos
    const filteredDoneTodos = todoFilterNodeId ? doneTodos.filter(item => item.nodeId === todoFilterNodeId) : doneTodos
    const filterNode = todoFilterNodeId ? allNodes.find(n => n.id === todoFilterNodeId) : null

    const todoRowActions = (entry) => ({
      onToggle: () => void mutateTodo({
        action: 'toggle',
        id: entry.id,
        text: entry.text,
        done: !entry.done,
        source: entry.source,
        nodeId: entry.nodeId,
        turn: entry.turn,
        anchorSessionId: entry.sessionId,
        messageId: entry.messageId,
        snippet: entry.snippet,
        syncedRoomTodoId: entry.syncedRoomTodoId,
      }),
      onRemove: () => void mutateTodo({
        action: 'remove',
        id: entry.id,
        text: entry.text,
        source: entry.source,
        syncedRoomTodoId: entry.syncedRoomTodoId,
      }),
      onJump: () => jumpToAnchor(entry, entry.nodeId),
      onAsk: () => insertDraft(t('Follow up on: {text}', { text: entry.text })),
      onSyncRoom: () => void mutateTodo({
        action: 'sync-room',
        id: entry.id,
        text: entry.text,
        done: entry.done,
        nodeId: entry.nodeId,
        turn: entry.turn,
        anchorSessionId: entry.sessionId,
        messageId: entry.messageId,
        snippet: entry.snippet,
      }),
    })

    return h('div', { className: 'dsb-tmap', 'data-mode': map?.mode ?? 'empty' },
      h('div', { className: 'dsb-tmap-bar' },
        h('div', { className: 'dsb-tmap-seg', role: 'group', 'aria-label': t('Thread map view') },
          h('button', {
            type: 'button',
            'aria-pressed': tab === 'flow',
            onClick: () => { setTab('flow'); setTodoFilterNodeId(null) },
          }, t('Flow')),
          h('button', {
            type: 'button',
            'aria-pressed': tab === 'todos',
            onClick: () => setTab('todos'),
          }, t('To-dos'), openTodos.length > 0 ? h('span', { className: 'dsb-tmap-tab-num' }, openTodos.length) : null)),
        h('div', { className: 'dsb-tmap-bar-end' },
          state.hasEarlierParts
            ? h('button', {
                type: 'button',
                className: 'dsb-tmap-range',
                'aria-pressed': range === 'all',
                title: range === 'all' ? t('Showing all parts ({count})', { count: state.partCount }) : t('Showing current part only'),
                onClick: () => setRange(prev => (prev === 'all' ? 'current' : 'all')),
              }, range === 'all' ? t('All parts') : t('This part'))
            : null,
          state.analyzing
            ? h('button', {
                type: 'button',
                className: 'dsb-tmap-btn',
                onClick: cancelAnalyze,
              }, t('Cancel'))
            : (!readOnly && hasNodes
                ? (isAi && state.staleCount === 0
                    ? h('button', {
                        type: 'button',
                        className: 'dsb-tmap-icon-btn',
                        title: t('Re-analyze with AI'),
                        'aria-label': t('Re-analyze with AI'),
                        onClick: runAnalyze,
                      }, h(RefreshIcon))
                    : h('button', {
                        type: 'button',
                        className: 'dsb-tmap-btn',
                        title: isAi ? t('Update map with AI') : t('Analyze branches and to-dos with AI'),
                        onClick: runAnalyze,
                      },
                      isAi ? t('Update') : t('Analyze'),
                      isAi && state.staleCount > 0 ? h('span', { className: 'dsb-tmap-tab-num' }, `+${state.staleCount}`) : null))
                : null))),

      (mutationError || state.error)
        ? h('div', { className: 'dsb-tmap-status', 'data-status': 'error', role: 'alert' },
            h('span', { className: 'dsb-tmap-status-msg' }, mutationError || state.error),
            mutationError
              ? h('button', { type: 'button', className: 'dsb-tmap-link-btn', onClick: () => setMutationError(null) }, t('Cancel'))
              : (!hasNodes
                  ? h('button', { type: 'button', className: 'dsb-tmap-link-btn', onClick: () => void loadMap(range, { silent: false }) }, t('Retry'))
                  : (!readOnly
                      ? h('button', { type: 'button', className: 'dsb-tmap-link-btn', onClick: runAnalyze }, t('Retry'))
                      : null)))
        : state.analyzing
          ? h('div', { className: 'dsb-tmap-status', role: 'status' },
              h('span', { className: 'dsb-tmap-status-msg' }, t('Analyzing branches and follow-ups…')))
          : null,

      state.loading && !map
        ? h('div', { className: 'dsb-tmap-skel', 'aria-busy': true },
            [0, 1, 2, 3].map(idx => h('div', { key: idx, className: 'dsb-tmap-skel-row' },
              h('span', { className: 'dsb-tmap-skel-dot' }),
              h('span', { className: 'dsb-tmap-skel-lines' },
                h('span', { className: 'dsb-tmap-skel-bar', style: { width: `${70 - idx * 8}%` } }),
                h('span', { className: 'dsb-tmap-skel-bar is-sub', style: { width: `${44 + (idx % 2) * 16}%` } })))))
        : tab === 'flow'
          ? (!hasNodes
              ? h('div', { className: 'dsb-tmap-empty' },
                  h('div', { className: 'dsb-tmap-empty-title' }, t('No timeline yet')),
                  h('div', { className: 'dsb-tmap-empty-note' }, t('Send a message and Thread map will track the starting goal, side branches, and follow-up to-dos.')))
              : h(Fragment, null,
                  map?.origin
                    ? h('button', {
                        type: 'button',
                        className: 'dsb-tmap-goal',
                        title: t('Jump to opening message'),
                        onClick: () => jumpToAnchor(map.origin, map.origin.nodeId),
                      },
                      h('span', { className: 'dsb-tmap-goal-top' },
                        h('span', { className: 'dsb-tmap-goal-label' }, t('Started with')),
                        Number.isInteger(map.origin.turn) ? h('span', { className: 'dsb-tmap-turn' }, `T${map.origin.turn}`) : null),
                      h('span', { className: 'dsb-tmap-goal-title' }, map.origin.title))
                    : null,

                  h('div', { className: 'dsb-tmap-scroll' },
                    h('div', {
                      ref: listRef,
                      className: 'dsb-tmap-flow',
                      style: { '--tmap-rail-w': `${graph.railWidth}px` },
                    },
                    h(FlowRailSvg, {
                      graph,
                      lineage,
                      activeNodeId: hoveredNodeId,
                      inViewNodeId: focusRailNodeId,
                      selectedNodeId,
                    }),
                    h('div', { className: 'dsb-tmap-list', role: 'list', 'aria-label': t('Conversation timeline') },
                      visibleNodes.map((node) => {
                        const mergeIds = Array.isArray(node.mergeFromBranchIds) && node.mergeFromBranchIds.length > 0
                          ? node.mergeFromBranchIds
                          : (node.mergeFromBranchId ? [node.mergeFromBranchId] : [])
                        const mergedLabels = mergeIds.map(bid => branchById.get(bid)?.label).filter(Boolean)
                        const isHead = node.branchId !== 'main' && branchHeadId.get(node.branchId) === node.id
                        const bSize = branchSizes.get(node.branchId) ?? 1
                        const hiddenCount = hiddenCountByHead.get(node.id) ?? 0
                        const dimmed = lineage !== null && !lineage.nodeIds.has(node.id)
                        return h(FlowNodeRow, {
                          key: node.id,
                          t,
                          node,
                          mergedBranchLabels: mergedLabels,
                          isBranchHead: isHead,
                          branchSize: bSize,
                          hiddenCount,
                          isCollapsed: collapsedBranches.has(node.branchId),
                          openTodoCount: openTodoCountByNode.get(node.id) ?? 0,
                          showPartTag: range === 'all' && state.hasEarlierParts && node.isCurrentPart === false,
                          dimmed,
                          isSelected: selectedNodeId === node.id,
                          isInView: selectedNodeId === null && inViewNodeId === node.id,
                          earlierHint: earlierHintNodeId === node.id,
                          readOnly,
                          todoBusy,
                          onHover: setHoveredNodeId,
                          onJump: target => jumpToAnchor(target, target.id),
                          onToggleCollapse: toggleCollapseBranch,
                          onOpenTodosForNode: (id) => {
                            setTodoFilterNodeId(id)
                            setTab('todos')
                          },
                          onAskNode: target => insertDraft(t('Follow up on "{title}": ', { title: target.title })),
                          onAddTodoFromNode: target => void mutateTodo({
                            action: 'add',
                            text: target.title,
                            nodeId: target.id,
                            turn: target.turn,
                            anchorSessionId: target.sessionId,
                            messageId: target.messageId,
                            snippet: target.snippet,
                          }),
                          registerAnchor,
                        })
                      }))))))
          : h('div', { className: 'dsb-tmap-todos-wrap' },
              !readOnly
                ? h('form', { className: 'dsb-tmap-add', onSubmit: handleAddTodoSubmit },
                    h('span', { className: 'dsb-tmap-add-ico', 'aria-hidden': true }, h(PlusIcon)),
                    h('input', {
                      type: 'text',
                      className: 'dsb-tmap-add-in',
                      value: todoDraft,
                      maxLength: 180,
                      placeholder: t('Add a follow-up to-do…'),
                      'aria-label': t('Add a follow-up to-do'),
                      onChange: event => setTodoDraft(event.target.value),
                    }),
                    todoDraft.trim() !== ''
                      ? h('button', {
                          type: 'submit',
                          className: 'dsb-tmap-btn',
                          disabled: todoBusy,
                          'aria-label': t('Add to-do'),
                        }, t('Add to-do'))
                      : null)
                : null,
              filterNode
                ? h('div', { className: 'dsb-tmap-filter' },
                    h('span', { className: 'dsb-tmap-filter-label' }, t('Filtered by {title}', { title: filterNode.title })),
                    h('button', {
                      type: 'button',
                      className: 'dsb-tmap-link-btn',
                      onClick: () => setTodoFilterNodeId(null),
                    }, t('Show all')))
                : null,
              h('div', { className: 'dsb-tmap-scroll dsb-tmap-todo-scroll' },
                filteredOpenTodos.length === 0 && filteredDoneTodos.length === 0
                  ? h('div', { className: 'dsb-tmap-empty' },
                      h('div', { className: 'dsb-tmap-empty-title' }, t('No leftover to-dos')),
                      h('div', { className: 'dsb-tmap-empty-note' }, !isAi && hasNodes
                        ? t('Run AI analysis to catch open items buried in replies, or add one above.')
                        : t('Open questions and follow-up tasks from this chat appear here.')))
                  : h(Fragment, null,
                      filteredOpenTodos.length > 0
                        ? h('div', { className: 'dsb-tmap-todo-sec' },
                            h('div', { className: 'dsb-tmap-todo-head' },
                              h('span', { className: 'dsb-tmap-sec-title' }, t('Open')),
                              h('span', { className: 'dsb-tmap-todo-num' }, filteredOpenTodos.length)),
                            h('div', { className: 'dsb-tmap-todo-list', role: 'list' },
                              filteredOpenTodos.map(item => h(TodoRow, {
                                key: item.id,
                                t,
                                item,
                                isGroup,
                                readOnly,
                                busy: todoBusy,
                                highlighted: todoFilterNodeId !== null && item.nodeId === todoFilterNodeId,
                                ...todoRowActions(item),
                              }))))
                        : null,
                      filteredDoneTodos.length > 0
                        ? h('div', { className: 'dsb-tmap-todo-sec is-done-sec' },
                            h('div', { className: 'dsb-tmap-todo-head' },
                              h('span', { className: 'dsb-tmap-sec-title' }, t('Done')),
                              h('span', { className: 'dsb-tmap-todo-num' }, filteredDoneTodos.length),
                              !readOnly && !todoFilterNodeId
                                ? h('button', {
                                    type: 'button',
                                    className: 'dsb-tmap-clear-btn',
                                    disabled: todoBusy,
                                    onClick: () => void mutateTodo({ action: 'clear-done' }),
                                  }, t('Clear done'))
                                : null),
                            h('div', { className: 'dsb-tmap-todo-list', role: 'list' },
                              filteredDoneTodos.map(item => h(TodoRow, {
                                key: item.id,
                                t,
                                item,
                                isGroup,
                                readOnly,
                                busy: todoBusy,
                                highlighted: false,
                                ...todoRowActions(item),
                              }))))
                        : null))))
  }

  ctx.style?.(THREAD_MAP_CSS)
  ctx.slot({
    name: 'sidebar.right.pane.tab',
    id: 'thread-map',
    meta: {
      label: () => translate(resolveLang(localeService), 'Thread map'),
      icon: ThreadMapIcon,
      teamOnly: true,
      width: { min: 340, initial: 420, max: 640 },
    },
  }, ThreadMapPane)
}
