// Self-contained host utilities for dsbot-thread-map (zero private ds-bot imports).
import { open, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export const HISTORY_TIMEOUT_MS = 15_000

export const splitRef = (ref) => {
  const index = typeof ref === 'string' ? ref.indexOf('/') : -1
  return index > 0 ? { provider: ref.slice(0, index), model: ref.slice(index + 1) } : undefined
}

export const textOf = content => (Array.isArray(content) ? content : [])
  .filter(block => block?.type === 'text' && typeof block.text === 'string')
  .map(block => block.text)
  .join('\n')
  .trim()

export function stripReasoning(raw) {
  if (typeof raw !== 'string' || raw === '') return ''
  return raw.replace(/<(?:think|thinking)>[\s\S]*?<\/(?:think|thinking)>/gi, '').trim()
}

// Dynamic-length angle-bracket quoting so untrusted transcript text can never close the fence.
export function fenceQuotedText(text, label) {
  const body = String(text ?? '')
  let longest = 0
  for (const match of body.matchAll(/[<>]+/g)) longest = Math.max(longest, match[0].length)
  const length = Math.max(3, longest + 1)
  const note = String(label ?? '').replace(/[[\]<>\r\n]/g, ' ').replace(/\s+/g, ' ').trim()
  return `${'<'.repeat(length)}${note === '' ? '' : ` ${note}`}\n${body}\n${'>'.repeat(length)}`
}

export function inlineUntrusted(raw, maxLen = 200) {
  const clean = String(raw ?? '')
    .normalize('NFKC')
    .replace(/[[\]\r\n]/g, ' ')
    .replace(/[\t\v\f\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, ch => (ch === '\u200c' || ch === '\u200d' ? ch : ''))
    .replace(/\s+/g, ' ')
    .trim()
  if (clean.length <= maxLen) return clean
  let out = ''
  let used = 0
  for (const point of clean) {
    if (used + point.length > Math.max(0, maxLen - 1)) break
    out += point
    used += point.length
  }
  return `${out}…`
}

const TOKEN_PATTERNS = [
  { re: /sk-[A-Za-z0-9_-]{20,}/g, check: raw => /\d/.test(raw.slice(0, 256)) },
  { re: /AIza[A-Za-z0-9_-]{35}/g },
  { re: /(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}/g },
  { re: /github_pat_[A-Za-z0-9_]{22,}/g },
  { re: /glpat-[A-Za-z0-9_-]{20,}/g },
  { re: /npm_[A-Za-z0-9]{36,}/g },
  { re: /hf_[A-Za-z0-9]{30,}/g },
  { re: /(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9_])/g },
  { re: /LTAI[A-Za-z0-9]{12,20}(?![A-Za-z0-9_])/g },
  { re: /AKID[A-Za-z0-9]{28,36}(?![A-Za-z0-9_])/g },
  { re: /xox[abprs]-[A-Za-z0-9-]{10,}/g },
  { re: /(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { re: /whsec_[A-Za-z0-9]{24,}/g },
  { re: /eyJ[A-Za-z0-9_-]{8,2048}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
]
const URL_CRED_RE = /([a-z][a-z0-9+.-]{1,15}:\/\/[^\s/:@?#]{0,256}:)([^\s/@?#]+)@/g
const PEM_RE = /(-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----)([\s\S]*?)(-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----)/g

function maskTail(raw, visible = 8) {
  let kept = ''
  let stars = ''
  let count = 0
  for (const ch of raw) {
    if (count < visible) { kept += ch; count += 1 }
    else stars += (ch === '\n' || ch === '\r') ? ch : '*'
  }
  return kept + stars
}

export function maskSecrets(text) {
  if (typeof text !== 'string' || text.length < 10) return text
  let out = text.replace(PEM_RE, (_, head, body, tail) => `${head}${body.replace(/[^\r\n]/g, '*')}${tail}`)
  out = out.replace(URL_CRED_RE, (_, prefix, secret) => `${prefix}${'*'.repeat(secret.length)}@`)
  for (const { re, check } of TOKEN_PATTERNS) {
    re.lastIndex = 0
    out = out.replace(re, match => (!check || check(match) ? maskTail(match) : match))
  }
  return out
}

export async function writeFileFlushed(filePath, data, options = {}) {
  const opts = typeof options === 'string'
    ? { encoding: options, flush: true }
    : { ...options, flush: true }
  const payload = typeof data === 'string' ? Buffer.from(data, opts.encoding ?? 'utf8') : data
  await writeFile(filePath, payload, opts)
}

async function syncParentDir(filePath) {
  let handle
  try {
    handle = await open(dirname(filePath), 'r')
    await handle.sync()
  } catch {
    // Best-effort directory sync (ignored on platforms/filesystems that reject dir fsync).
  } finally {
    await handle?.close?.().catch(() => {})
  }
}

export async function replaceFile(tempPath, targetPath, beforeReplace, { sync = false, onReplaced } = {}) {
  if (typeof beforeReplace === 'function') await beforeReplace()
  await rename(tempPath, targetPath)
  onReplaced?.()
  if (sync) await syncParentDir(targetPath)
}

// Minimal fallback LLM stream assembler when rt.assembleLlm is not provided.
export async function streamLlmFallback(ctx, options) {
  const llm = ctx?.llm ?? ctx?.get?.('llm')
  if (!llm || typeof llm.stream !== 'function') {
    throw Object.assign(new Error('Model service is unavailable.'), { code: 'bot/unavailable' })
  }
  const chunks = []
  let finish = { kind: 'stop' }
  let usage
  try {
    for await (const chunk of llm.stream(options)) {
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta' && typeof chunk.delta === 'string') {
        chunks.push(chunk.delta)
      } else if (chunk.type === 'text' && typeof chunk.text === 'string') {
        chunks.push(chunk.text)
      } else if (chunk.type === 'finish' && chunk.finish) {
        finish = chunk.finish
        if (chunk.usage) usage = chunk.usage
      } else if (chunk.type === 'error') {
        finish = { kind: 'error', failure: chunk.failure ?? { message: chunk.message ?? 'Model error' } }
      }
    }
  } catch (error) {
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError' || options?.signal?.aborted) {
      return {
        blocks: () => [],
        content: [],
        finish: { kind: 'aborted' },
        usage,
      }
    }
    throw error
  }
  if (options?.signal?.aborted) {
    return {
      blocks: () => [],
      content: [],
      finish: { kind: 'aborted' },
      usage,
    }
  }
  const content = chunks.length > 0 ? [{ type: 'text', text: chunks.join('') }] : []
  return {
    blocks: () => content,
    content,
    finish,
    usage,
  }
}
