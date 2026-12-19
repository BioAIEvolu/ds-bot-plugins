#!/usr/bin/env node
// Validate manifests/*.json (and optional kill-list.json) and generate registry.json deterministically.
// Run with `--check` in CI to verify manifests are valid and registry.json is up to date.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const ROOT = dirname(dirname(__filename))

const ID_RE = /^(dsh|mcp):[a-z0-9][a-z0-9._/@-]{1,100}$/
const KILL_ID_RE = /^[a-z0-9][a-z0-9:._/@-]{1,120}$/
const SLOT_RE = /^[a-z][a-z0-9-]{0,31}$/
const LOCALE_KEY_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i
const NPM_PKG_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const NPM_DIST_TAG_RE = /^[A-Za-z][A-Za-z0-9._-]{0,127}$/
const GITHUB_SPEC_RE = /^github:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#([0-9a-f]{40})(?:&path:(.+))?$/
const GIT_FRAGMENT_RE = /^([0-9a-f]{40})(?:&path:(.+))?$/
const SUBPATH_SEGMENT_RE = /^[A-Za-z0-9._-]+$/
const SHA256_HEX_RE = /^[0-9a-f]{64}$/
const RFC3339_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-](\d{2}):(\d{2}))$/
const CONTROL_OR_SPACE_RE = /[\x00-\x1f\x7f\s]/
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/

export const KILL_LIST_MAX_AGE_FUTURE_MS = 24 * 60 * 60 * 1000
export const MAX_REGISTRY_BYTES = 1024 * 1024
export const MAX_ENTRIES_PER_SOURCE = 500

const CATEGORIES = new Set(['browser', 'tools', 'productivity', 'dev', 'data', 'other'])
const EXECUTION_TIERS = new Set(['data', 'declarative', 'sandboxed-ui', 'trusted-worker'])
const CANONICAL_CAPABILITIES = new Set(['entry', 'process', 'worker'])
const TIER_CEILING = Object.freeze({
  data: new Set([]),
  declarative: new Set(['entry']),
  'sandboxed-ui': new Set(['entry']),
  'trusted-worker': new Set(['entry', 'process', 'worker']),
})
const TIER_DEFAULTS = Object.freeze({
  data: [],
  declarative: ['entry'],
  'sandboxed-ui': ['entry'],
  'trusted-worker': ['entry', 'process', 'worker'],
})

const BARE_DIST_TAGS = new Set([
  'latest',
  'next',
  'beta',
  'alpha',
  'canary',
  'rc',
  'dev',
  'nightly',
  'stable',
  'experimental',
  '*',
])
const BARE_VERSION_RE = /^(?:[~^=<>]|v?\d+\.\d+)/i

const SENSITIVE_KEY_RE = /(?:^|[_-])(auth|authorization|cookie|token|secret|password|passwd|pass|api[_-]?key|access[_-]?key|private[_-]?key|credential|session)(?:$|[_-])/i
const SECRET_REF_GLOBAL = /\$DSH_SECRET_([A-Z][A-Z0-9_]*)/g
const SAFE_AUTH_PREFIX_RE = /^(?:(?:Bearer|Basic|Token|ApiKey|Api-Key)\s+)?$/i

const MANIFEST_KEYS = new Set([
  'id',
  'name',
  'description',
  'author',
  'version',
  'category',
  'slot',
  'kind',
  'execution',
  'capabilities',
  'replaces',
  'featured',
  'verified',
  'tags',
  'toolPrefixes',
  'homepage',
  'repository',
  'locales',
  'install',
])
const DSH_INSTALL_KEYS = new Set(['packageName', 'spec', 'aliases'])
const MCP_INSTALL_KEYS = new Set(['mcp'])
const MCP_STDIO_KEYS = new Set(['transport', 'packageSpec', 'command', 'args', 'env'])
const MCP_HTTP_KEYS = new Set(['transport', 'url', 'headers'])
const LOCALE_ENTRY_KEYS = new Set(['name', 'description'])
const KILL_LIST_KEYS = new Set(['schemaVersion', 'issuedAt', 'entries'])
const KILL_ENTRY_KEYS = new Set(['id', 'versions', 'contentHashes', 'reason'])

// Strict zero-dep semver parser aligned with node-semver `validRange` semantics:
// - Numeric identifiers: `0` or `[1-9]\d*` within JS MAX_SAFE_INTEGER (no leading zeros, no overflow)
// - Wildcards (`x`, `X`, `*`) cannot be followed by non-wildcard numeric segments (`x.1`, `1.x.0` rejected)
// - Prerelease identifiers: numeric identifiers disallow leading zeros (`1.0.0-01` rejected); allowed only after a full 3-part numeric version
// - Operator whitespace (`>= 1.2.3`, `^ 1.2.3`) is normalized before comparator parsing
const SEMVER_NUM_RE = /^(?:0|[1-9]\d{0,15})$/
const SEMVER_WILDCARD_RE = /^(?:x|X|\*)$/
const SEMVER_PRERELEASE_ID_RE = /^(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)$/
const SEMVER_BUILD_ID_RE = /^[0-9A-Za-z-]+$/
const SEMVER_OP_RE = /^(>=|<=|~>|>|<|=|\^|~)(.*)$/

function fail(file, message) {
  throw new Error(`${file}: ${message}`)
}

function assertAllowedKeys(file, label, obj, allowed) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      fail(file, `${label} contains unknown property "${key}"`)
    }
  }
}

function assertNonEmptyString(file, field, value, { maxLength = 600 } = {}) {
  if (typeof value !== 'string' || !value.trim()) fail(file, `${field} must be a non-empty string`)
  if (value.length > maxLength) fail(file, `${field} exceeds maximum length of ${maxLength}`)
}

function assertStringList(file, field, value, { maxItems, maxItemLength, minItems = 0 } = {}) {
  if (!Array.isArray(value)) fail(file, `${field} must be an array`)
  if (value.length < minItems) fail(file, `${field} must contain at least ${minItems} item(s)`)
  if (value.length > maxItems) fail(file, `${field} exceeds maximum of ${maxItems} items`)
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim() || item.length > maxItemLength) {
      fail(file, `${field} items must be non-empty strings (max ${maxItemLength} chars)`)
    }
    if (CONTROL_CHAR_RE.test(item)) {
      fail(file, `${field} items must not contain control characters`)
    }
  }
}

function isSafeSemverNumber(part) {
  if (!SEMVER_NUM_RE.test(part)) return false
  const n = Number(part)
  // Keep strictly below MAX_SAFE_INTEGER so caret/tilde upper-bound increments never overflow in node-semver.
  return Number.isSafeInteger(n) && n >= 0 && n < Number.MAX_SAFE_INTEGER
}

function isValidSemverPartial(raw) {
  if (typeof raw !== 'string' || !raw) return false
  let body = raw
  if (body.startsWith('v')) {
    body = body.slice(1)
  }
  if (!body) return false

  let build = null
  const plusIdx = body.indexOf('+')
  if (plusIdx !== -1) {
    build = body.slice(plusIdx + 1)
    body = body.slice(0, plusIdx)
    if (!build) return false
    const buildParts = build.split('.')
    if (buildParts.some(p => !SEMVER_BUILD_ID_RE.test(p))) return false
  }

  let prerelease = null
  const dashIdx = body.indexOf('-')
  if (dashIdx !== -1) {
    prerelease = body.slice(dashIdx + 1)
    body = body.slice(0, dashIdx)
    if (!prerelease) return false
    const preParts = prerelease.split('.')
    if (preParts.some(p => !SEMVER_PRERELEASE_ID_RE.test(p))) return false
  }

  const parts = body.split('.')
  if (parts.length < 1 || parts.length > 3) return false

  let sawWildcard = false
  for (const part of parts) {
    if (SEMVER_WILDCARD_RE.test(part)) {
      sawWildcard = true
    } else if (isSafeSemverNumber(part)) {
      if (sawWildcard) return false
    } else {
      return false
    }
  }

  if ((prerelease !== null || build !== null) && (sawWildcard || parts.length !== 3)) {
    return false
  }
  return true
}

export function isValidSemverRange(raw) {
  if (typeof raw !== 'string') return false
  if (raw.length > 128 || CONTROL_CHAR_RE.test(raw)) return false
  const text = raw.trim()
  if (!text) return false

  const branches = text.split('||')
  for (const branch of branches) {
    const trimmed = branch.trim()
    if (!trimmed) return false

    // Hyphen range: `A - B` (require whitespace around `-` so prerelease dashes don't split)
    const hyphenMatch = trimmed.match(/^(\S+)\s+-\s+(\S+)$/)
    if (hyphenMatch) {
      if (!isValidSemverPartial(hyphenMatch[1]) || !isValidSemverPartial(hyphenMatch[2])) {
        return false
      }
      continue
    }

    // Normalize optional whitespace only between an operator and a version start (never merging split operators like `> =`).
    const normalized = trimmed.replace(/(>=|<=|~>|>|<|=|\^|~)\s+(?=[0-9vxX*])/g, '$1')
    const tokens = normalized.split(/\s+/)
    for (const token of tokens) {
      if (!token) return false
      const opMatch = token.match(SEMVER_OP_RE)
      const versionPart = opMatch ? opMatch[2] : token
      // Reject stacked operators such as `==1.2.3` or `>>1.2.3`
      if (!versionPart || SEMVER_OP_RE.test(versionPart)) return false
      if (!isValidSemverPartial(versionPart)) return false
    }
  }
  return true
}

export function isSafeSecretValue(value) {
  const text = String(value ?? '').trim()
  if (text === '') return true
  SECRET_REF_GLOBAL.lastIndex = 0
  if (!SECRET_REF_GLOBAL.test(text)) {
    SECRET_REF_GLOBAL.lastIndex = 0
    return false
  }
  SECRET_REF_GLOBAL.lastIndex = 0
  const stripped = text.replace(SECRET_REF_GLOBAL, '').trim()
  return stripped === '' || SAFE_AUTH_PREFIX_RE.test(`${stripped} `)
}

function checkHttpsUrl(file, field, value, { required = false, rejectSensitiveQuery = false } = {}) {
  if (value === undefined) {
    if (required) fail(file, `${field} is required`)
    return
  }
  if (typeof value !== 'string' || !value.trim()) fail(file, `${field} must be a valid URL`)
  if (CONTROL_OR_SPACE_RE.test(value)) {
    fail(file, `${field} must not contain whitespace or control characters`)
  }
  let parsed
  try { parsed = new URL(value) } catch { fail(file, `${field} must be a valid URL`) }
  if (parsed.protocol !== 'https:') fail(file, `${field} must use https://`)
  if (parsed.username || parsed.password) fail(file, `${field} must not embed credentials`)
  if (rejectSensitiveQuery) {
    for (const [param, val] of parsed.searchParams.entries()) {
      if (SENSITIVE_KEY_RE.test(param.trim()) && !isSafeSecretValue(val)) {
        fail(file, `${field} query parameter "${param}" looks sensitive; pass via $DSH_SECRET_<NAME> header instead`)
      }
    }
  }
}

function validateSafeSubpath(file, field, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath) fail(file, `${field} has an empty path parameter`)
  if (CONTROL_OR_SPACE_RE.test(rawPath) || rawPath.includes('\\')) {
    fail(file, `${field} path "${rawPath}" contains invalid characters`)
  }
  const normalized = rawPath.startsWith('/') ? rawPath.slice(1) : rawPath
  if (!normalized || normalized.startsWith('/')) {
    fail(file, `${field} path "${rawPath}" must be a clean relative subpath`)
  }
  const segments = normalized.split('/')
  if (segments.some(seg => !seg || seg === '.' || seg === '..' || !SUBPATH_SEGMENT_RE.test(seg))) {
    fail(file, `${field} path "${rawPath}" contains unsafe or traversal segments`)
  }
}

function isValidNpmQualifier(qualifier) {
  if (typeof qualifier !== 'string' || !qualifier) return false
  if (qualifier.length > 128 || CONTROL_OR_SPACE_RE.test(qualifier)) return false
  // Forbid protocol/alias/path/query/fragment/flag syntax in npm qualifiers
  if (/[:/@#?%\\]/.test(qualifier) || qualifier.startsWith('-')) return false
  // Allow valid semver version/range (without spaces) or clean npm dist-tag starting with a letter
  if (isValidSemverRange(qualifier)) return true
  if (NPM_DIST_TAG_RE.test(qualifier) && !/^v\d/i.test(qualifier)) return true
  return false
}

export function validatePackageSpec(file, field, rawSpec, { expectedPackageName = null } = {}) {
  if (typeof rawSpec !== 'string' || !rawSpec.trim()) {
    fail(file, `${field} must be a non-empty string`)
  }
  if (rawSpec.length > 512) fail(file, `${field} exceeds maximum length of 512`)
  if (CONTROL_OR_SPACE_RE.test(rawSpec)) {
    fail(file, `${field} must not contain whitespace or control characters`)
  }

  const lower = rawSpec.toLowerCase()
  if (BARE_DIST_TAGS.has(lower) || BARE_VERSION_RE.test(rawSpec)) {
    fail(file, `${field} "${rawSpec}" must include a package name, not a bare dist-tag or version`)
  }

  if (lower.startsWith('github:')) {
    const match = rawSpec.match(GITHUB_SPEC_RE)
    if (!match) {
      fail(file, `${field} "${rawSpec}" must match github:<owner>/<repo>#<40-hex-sha>[&path:<subpath>]`)
    }
    const [, owner, repo, , subpath] = match
    if (owner === '.' || owner === '..' || repo === '.' || repo === '..') {
      fail(file, `${field} "${rawSpec}" has an invalid repository owner/name`)
    }
    if (subpath !== undefined) validateSafeSubpath(file, field, subpath)
    return
  }

  if (lower.startsWith('git+https://')) {
    let parsed
    try { parsed = new URL(rawSpec.slice('git+'.length)) } catch {
      fail(file, `${field} "${rawSpec}" is not a valid git+https:// URL`)
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !parsed.pathname || parsed.pathname === '/') {
      fail(file, `${field} "${rawSpec}" must use https:// without embedded credentials`)
    }
    if (parsed.search) {
      fail(file, `${field} "${rawSpec}" must not contain URL query parameters`)
    }
    const fragment = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : ''
    const fragMatch = fragment.match(GIT_FRAGMENT_RE)
    if (!fragMatch) {
      fail(file, `${field} "${rawSpec}" must pin a full 40-character commit SHA (#<40-hex-sha>[&path:<subpath>])`)
    }
    if (fragMatch[2] !== undefined) validateSafeSubpath(file, field, fragMatch[2])
    return
  }

  if (/^(?:https?|git|git\+ssh|git\+http|ssh|file|link|workspace|npm):/i.test(rawSpec)) {
    fail(file, `${field} "${rawSpec}" uses an unsupported or insecure protocol`)
  }

  // Standard npm package spec: `name`, `name@version-or-tag`, `@scope/name`, `@scope/name@version-or-tag`
  let pkgName = rawSpec
  let qualifier = null
  if (rawSpec.startsWith('@')) {
    const slash = rawSpec.indexOf('/')
    if (slash === -1) {
      fail(file, `${field} "${rawSpec}" is not a valid scoped package spec`)
    }
    const at = rawSpec.indexOf('@', slash + 1)
    if (at !== -1) {
      pkgName = rawSpec.slice(0, at)
      qualifier = rawSpec.slice(at + 1)
    }
  } else {
    const at = rawSpec.indexOf('@')
    if (at !== -1) {
      pkgName = rawSpec.slice(0, at)
      qualifier = rawSpec.slice(at + 1)
    }
  }

  if (!NPM_PKG_NAME_RE.test(pkgName) || pkgName.length > 214 || pkgName.includes('..')) {
    fail(file, `${field} "${rawSpec}" has an invalid npm package name "${pkgName}"`)
  }
  if (BARE_DIST_TAGS.has(pkgName.toLowerCase()) || BARE_VERSION_RE.test(pkgName)) {
    fail(file, `${field} "${rawSpec}" must include a package name, not a bare dist-tag or version`)
  }
  if (qualifier !== null && !isValidNpmQualifier(qualifier)) {
    fail(file, `${field} "${rawSpec}" has an invalid version or dist-tag qualifier "${qualifier}"`)
  }
  if (expectedPackageName !== null && pkgName !== expectedPackageName) {
    fail(file, `${field} package "${pkgName}" must match install.packageName "${expectedPackageName}"`)
  }
}

export function validateExecutionAndCapabilities(file, doc) {
  if (doc.execution === undefined && doc.capabilities === undefined) return

  let tier = 'trusted-worker'
  if (doc.execution !== undefined) {
    if (typeof doc.execution !== 'string' || !EXECUTION_TIERS.has(doc.execution)) {
      fail(file, `invalid execution tier "${doc.execution}"; expected one of: ${[...EXECUTION_TIERS].join(', ')}`)
    }
    tier = doc.execution
  }

  let declared
  if (doc.capabilities === undefined) {
    declared = [...TIER_DEFAULTS[tier]]
  } else {
    assertStringList(file, 'capabilities', doc.capabilities, { maxItems: 16, maxItemLength: 40 })
    declared = [...new Set(doc.capabilities.map(c => c.trim().toLowerCase()))]
  }

  const implied = doc.kind === 'dsh' || doc.install?.mcp?.transport !== 'streamable-http'
    ? ['entry', 'process', 'worker']
    : []
  const effective = [...new Set([...declared, ...implied])]
  const ceiling = TIER_CEILING[tier]

  const overreach = effective.filter(cap => CANONICAL_CAPABILITIES.has(cap) && !ceiling.has(cap))
  if (overreach.length > 0) {
    fail(
      file,
      `execution tier "${tier}" cannot satisfy capabilities ${overreach.map(c => `"${c}"`).join(', ')} `
      + '(dsh bundles and stdio MCP servers always require "trusted-worker")',
    )
  }
  const unknown = effective.filter(cap => !CANONICAL_CAPABILITIES.has(cap))
  if (unknown.length > 0 && tier !== 'trusted-worker') {
    fail(file, `unknown capabilities ${unknown.map(c => `"${c}"`).join(', ')} are only allowed on "trusted-worker"`)
  }
}

function parseStrictRfc3339(value) {
  if (typeof value !== 'string') return null
  const match = value.match(RFC3339_RE)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  const tzHour = match[7] !== undefined ? Number(match[7]) : 0
  const tzMin = match[8] !== undefined ? Number(match[8]) : 0
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  if (hour > 23 || minute > 59 || second > 59) return null
  if (tzHour > 23 || tzMin > 59) return null
  // Reject calendar rollover dates such as 2026-02-30
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return null
  }
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : null
}

export function validateKillListDocument(file, raw, { now = Date.now } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(file, 'kill list must be a JSON object')
  }
  assertAllowedKeys(file, 'kill list', raw, KILL_LIST_KEYS)
  if (raw.schemaVersion !== 1) fail(file, `unsupported kill list schemaVersion "${raw.schemaVersion}"`)
  const issuedAtMs = parseStrictRfc3339(raw.issuedAt)
  if (issuedAtMs === null) {
    fail(file, 'kill list issuedAt must be a valid RFC 3339 date-time timestamp')
  }
  if (issuedAtMs > now() + KILL_LIST_MAX_AGE_FUTURE_MS) {
    fail(file, 'kill list issuedAt is more than 24 hours in the future')
  }
  if (!Array.isArray(raw.entries)) fail(file, 'kill list entries must be an array')
  if (raw.entries.length > 500) fail(file, 'kill list exceeds maximum of 500 entries')

  const seen = new Set()
  for (let i = 0; i < raw.entries.length; i++) {
    const entry = raw.entries[i]
    const label = `kill list entries[${i}]`
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      fail(file, `${label} must be an object`)
    }
    assertAllowedKeys(file, label, entry, KILL_ENTRY_KEYS)
    if (typeof entry.id !== 'string' || !KILL_ID_RE.test(entry.id)) {
      fail(file, `${label} has invalid lowercase plugin id "${entry.id}"`)
    }
    if (seen.has(entry.id)) fail(file, `${label} duplicates plugin id "${entry.id}"`)
    seen.add(entry.id)

    if (entry.versions !== undefined && !isValidSemverRange(entry.versions)) {
      fail(file, `${label} has invalid semver range "${entry.versions}"`)
    }
    if (entry.contentHashes !== undefined) {
      if (!Array.isArray(entry.contentHashes) || entry.contentHashes.length === 0 || entry.contentHashes.length > 64) {
        fail(file, `${label}.contentHashes must be an array of 1–64 SHA-256 hex digests`)
      }
      const seenHashes = new Set()
      for (const h of entry.contentHashes) {
        if (typeof h !== 'string' || !SHA256_HEX_RE.test(h)) {
          fail(file, `${label}.contentHashes contains invalid SHA-256 hex "${h}"`)
        }
        if (seenHashes.has(h)) fail(file, `${label}.contentHashes contains duplicate digest "${h}"`)
        seenHashes.add(h)
      }
    }
    if (entry.reason !== undefined) {
      assertNonEmptyString(file, `${label}.reason`, entry.reason, { maxLength: 300 })
    }
  }
  return raw
}

function validateKeyValueSecrets(file, field, map, kindLabel) {
  if (map === undefined) return
  if (!map || typeof map !== 'object' || Array.isArray(map)) {
    fail(file, `${field} must be a key/value object`)
  }
  for (const [k, v] of Object.entries(map)) {
    if (!k || k !== k.trim() || CONTROL_OR_SPACE_RE.test(k)) {
      fail(file, `${field} key "${k}" must not be empty or contain whitespace/control characters`)
    }
    if (typeof v !== 'string') fail(file, `${field}.${k} must be a string`)
    if (SENSITIVE_KEY_RE.test(k) && !isSafeSecretValue(v)) {
      fail(file, `sensitive ${kindLabel} "${k}" must reference $DSH_SECRET_<NAME>`)
    }
  }
}

export function validateManifest(file, doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) fail(file, 'must be a JSON object')
  assertAllowedKeys(file, 'manifest', doc, MANIFEST_KEYS)

  if (typeof doc.id !== 'string' || !ID_RE.test(doc.id)) fail(file, `invalid id "${doc.id}"`)
  if (!['dsh', 'mcp'].includes(doc.kind)) fail(file, 'kind must be "dsh" or "mcp"')
  if (!doc.id.startsWith(`${doc.kind}:`)) fail(file, `id "${doc.id}" must start with "${doc.kind}:"`)
  assertNonEmptyString(file, 'name', doc.name, { maxLength: 120 })
  assertNonEmptyString(file, 'description', doc.description, { maxLength: 600 })
  if (doc.author !== undefined) assertNonEmptyString(file, 'author', doc.author, { maxLength: 80 })
  if (doc.version !== undefined) {
    if (typeof doc.version !== 'string' || doc.version.length > 40 || CONTROL_CHAR_RE.test(doc.version)) {
      fail(file, 'version must be a string (max 40 chars, no control chars)')
    }
  }
  if (!CATEGORIES.has(doc.category)) fail(file, `invalid category "${doc.category}"`)
  if (doc.slot !== undefined && doc.slot !== null && (typeof doc.slot !== 'string' || !SLOT_RE.test(doc.slot))) {
    fail(file, `invalid slot "${doc.slot}"`)
  }
  if (doc.featured !== undefined && typeof doc.featured !== 'boolean') fail(file, 'featured must be a boolean')
  if (doc.verified !== undefined && typeof doc.verified !== 'boolean') fail(file, 'verified must be a boolean')
  if (doc.tags !== undefined) assertStringList(file, 'tags', doc.tags, { maxItems: 12, maxItemLength: 32 })
  if (doc.toolPrefixes !== undefined) assertStringList(file, 'toolPrefixes', doc.toolPrefixes, { maxItems: 24, maxItemLength: 64 })
  if (typeof doc.slot === 'string' && (!Array.isArray(doc.toolPrefixes) || doc.toolPrefixes.length === 0)) {
    fail(file, `exclusive-slot plugin (slot: "${doc.slot}") requires a non-empty toolPrefixes array`)
  }
  if (doc.replaces !== undefined) assertStringList(file, 'replaces', doc.replaces, { maxItems: 8, maxItemLength: 120 })

  checkHttpsUrl(file, 'homepage', doc.homepage)
  checkHttpsUrl(file, 'repository', doc.repository)

  if (doc.locales !== undefined) {
    if (!doc.locales || typeof doc.locales !== 'object' || Array.isArray(doc.locales)) {
      fail(file, 'locales must be an object')
    }
    for (const [lang, entry] of Object.entries(doc.locales)) {
      if (!LOCALE_KEY_RE.test(lang)) fail(file, `invalid locale key "${lang}"`)
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        fail(file, `locales.${lang} must be an object`)
      }
      assertAllowedKeys(file, `locales.${lang}`, entry, LOCALE_ENTRY_KEYS)
      if (entry.name !== undefined) assertNonEmptyString(file, `locales.${lang}.name`, entry.name, { maxLength: 120 })
      if (entry.description !== undefined) assertNonEmptyString(file, `locales.${lang}.description`, entry.description, { maxLength: 600 })
    }
  }

  if (!doc.install || typeof doc.install !== 'object' || Array.isArray(doc.install)) {
    fail(file, 'install object is required')
  }

  if (doc.kind === 'dsh') {
    assertAllowedKeys(file, 'install', doc.install, DSH_INSTALL_KEYS)
    const pkgName = doc.install.packageName
    if (typeof pkgName !== 'string' || !NPM_PKG_NAME_RE.test(pkgName) || pkgName.length > 214 || pkgName.includes('..')) {
      fail(file, `dsh plugin requires a valid npm install.packageName (got "${pkgName}")`)
    }
    validatePackageSpec(file, 'install.spec', doc.install.spec, { expectedPackageName: pkgName })
    if (doc.install.aliases !== undefined) {
      assertStringList(file, 'install.aliases', doc.install.aliases, { maxItems: 10, maxItemLength: 120 })
    }
  } else {
    assertAllowedKeys(file, 'install', doc.install, MCP_INSTALL_KEYS)
    const mcp = doc.install.mcp
    if (!mcp || typeof mcp !== 'object' || Array.isArray(mcp)) fail(file, 'mcp plugin requires install.mcp')
    if (mcp.transport === 'stdio') {
      assertAllowedKeys(file, 'install.mcp', mcp, MCP_STDIO_KEYS)
      const hasPackageSpec = mcp.packageSpec !== undefined
      const hasCommand = mcp.command !== undefined
      if (!hasPackageSpec && !hasCommand) fail(file, 'stdio mcp requires packageSpec or command')
      if (hasPackageSpec && hasCommand) fail(file, 'stdio mcp must specify either packageSpec or command, not both')
      if (mcp.packageSpec !== undefined) {
        validatePackageSpec(file, 'install.mcp.packageSpec', mcp.packageSpec)
      }
      if (mcp.command !== undefined) {
        assertNonEmptyString(file, 'install.mcp.command', mcp.command, { maxLength: 256 })
        if (CONTROL_CHAR_RE.test(mcp.command)) fail(file, 'install.mcp.command must not contain control characters')
      }
      if (mcp.args !== undefined) {
        if (!Array.isArray(mcp.args) || mcp.args.some(a => typeof a !== 'string')) {
          fail(file, 'install.mcp.args must be an array of strings')
        }
      }
      validateKeyValueSecrets(file, 'install.mcp.env', mcp.env, 'env')
    } else if (mcp.transport === 'streamable-http') {
      assertAllowedKeys(file, 'install.mcp', mcp, MCP_HTTP_KEYS)
      checkHttpsUrl(file, 'install.mcp.url', mcp.url, { required: true, rejectSensitiveQuery: true })
      validateKeyValueSecrets(file, 'install.mcp.headers', mcp.headers, 'header')
    } else {
      fail(file, `invalid mcp transport "${mcp.transport}"`)
    }
  }

  validateExecutionAndCapabilities(file, doc)
  return doc
}

export function buildRegistryOutput(rootDir = ROOT, { now = Date.now } = {}) {
  const manifestsDir = join(rootDir, 'manifests')
  const killListPath = join(rootDir, 'kill-list.json')
  const files = readdirSync(manifestsDir).filter(name => name.endsWith('.json')).sort()
  const seen = new Set()
  const plugins = []

  for (const file of files) {
    const doc = JSON.parse(readFileSync(join(manifestsDir, file), 'utf8'))
    validateManifest(file, doc)
    if (seen.has(doc.id)) fail(file, `duplicate plugin id "${doc.id}"`)
    seen.add(doc.id)
    plugins.push(doc)
  }

  if (plugins.length > MAX_ENTRIES_PER_SOURCE) {
    fail(
      'registry.json',
      `plugin count (${plugins.length}) exceeds DS Bot MAX_ENTRIES_PER_SOURCE limit (${MAX_ENTRIES_PER_SOURCE})`,
    )
  }

  plugins.sort((a, b) => {
    if (Boolean(b.featured) !== Boolean(a.featured)) return b.featured ? 1 : -1
    return a.id.localeCompare(b.id)
  })

  const registry = { schemaVersion: 1, plugins }
  if (existsSync(killListPath)) {
    const rawKillList = JSON.parse(readFileSync(killListPath, 'utf8'))
    registry.killList = validateKillListDocument('kill-list.json', rawKillList, { now })
  }

  const output = `${JSON.stringify(registry, null, 2)}\n`
  const byteLength = Buffer.byteLength(output, 'utf8')
  if (byteLength > MAX_REGISTRY_BYTES) {
    fail(
      'registry.json',
      `serialized size (${byteLength} bytes) exceeds DS Bot MAX_REGISTRY_BYTES limit (${MAX_REGISTRY_BYTES} bytes)`,
    )
  }

  return {
    plugins,
    killList: registry.killList ?? null,
    output,
  }
}

function main() {
  const check = process.argv.includes('--check')
  const registryPath = join(ROOT, 'registry.json')
  const { plugins, killList, output } = buildRegistryOutput(ROOT)

  if (check) {
    let existing = ''
    try { existing = readFileSync(registryPath, 'utf8') } catch { /* missing */ }
    if (existing !== output) {
      console.error('registry.json is out of date. Run `npm run build` and commit the result.')
      process.exit(1)
    }
    const klNote = killList ? ` + kill-list (${killList.entries.length} entries)` : ''
    console.log(`Validated ${plugins.length} plugin manifests${klNote}; registry.json is up to date.`)
  } else {
    writeFileSync(registryPath, output)
    const klNote = killList ? ` + kill-list (${killList.entries.length} entries)` : ''
    console.log(`Generated registry.json with ${plugins.length} plugins${klNote}.`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  main()
}
