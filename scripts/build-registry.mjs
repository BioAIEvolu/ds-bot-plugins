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
const GITHUB_SPEC_RE = /^github:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#([0-9a-f]{40})(?:&path:(.+))?$/
const GIT_FRAGMENT_RE = /^([0-9a-f]{40})(?:&path:(.+))?$/
const SHA256_HEX_RE = /^[0-9a-f]{64}$/
const CONTROL_OR_SPACE_RE = /[\x00-\x1f\x7f\s]/
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/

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
const INSTALL_KEYS = new Set(['packageName', 'spec', 'aliases', 'mcp'])
const MCP_KEYS = new Set(['transport', 'packageSpec', 'command', 'args', 'env', 'url', 'headers'])
const LOCALE_ENTRY_KEYS = new Set(['name', 'description'])
const KILL_LIST_KEYS = new Set(['schemaVersion', 'issuedAt', 'entries'])
const KILL_ENTRY_KEYS = new Set(['id', 'versions', 'contentHashes', 'reason'])

// Zero-dep semver range syntax validator (mirrors npm semver.validRange grammar closely enough for CI).
const SEMVER_PART = '(?:\\d+|x|X|\\*)'
const SEMVER_PRERELEASE = '(?:-[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?'
const SEMVER_BUILD = '(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?'
const SEMVER_PARTIAL = `v?${SEMVER_PART}(?:\\.${SEMVER_PART}(?:\\.${SEMVER_PART}${SEMVER_PRERELEASE}${SEMVER_BUILD})?)?`
const SEMVER_COMPARATOR_RE = new RegExp(`^(?:>=|<=|>|<|=|~|\\^)?${SEMVER_PARTIAL}$`)
const SEMVER_HYPHEN_RE = new RegExp(`^${SEMVER_PARTIAL}\\s+-\\s+${SEMVER_PARTIAL}$`)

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

function checkHttpsUrl(file, field, value, { rejectSensitiveQuery = false } = {}) {
  if (value === undefined) return
  if (typeof value !== 'string') fail(file, `${field} must be a valid URL`)
  let parsed
  try { parsed = new URL(value) } catch { fail(file, `${field} must be a valid URL`) }
  if (parsed.protocol !== 'https:') fail(file, `${field} must use https://`)
  if (parsed.username || parsed.password) fail(file, `${field} must not embed credentials`)
  if (rejectSensitiveQuery) {
    for (const [param, val] of parsed.searchParams.entries()) {
      if (SENSITIVE_KEY_RE.test(param) && !isSafeSecretValue(val)) {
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
  if (segments.some(seg => !seg || seg === '.' || seg === '..')) {
    fail(file, `${field} path "${rawPath}" must not contain empty or traversal segments`)
  }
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
  if (qualifier !== null && !qualifier) {
    fail(file, `${field} "${rawSpec}" has an empty version/tag after "@"`)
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

export function isValidSemverRange(raw) {
  if (typeof raw !== 'string') return false
  const text = raw.trim()
  if (!text || text.length > 128 || CONTROL_CHAR_RE.test(text)) return false
  if (text === '*') return true
  const branches = text.split('||')
  for (const branch of branches) {
    const trimmed = branch.trim()
    if (!trimmed) return false
    if (SEMVER_HYPHEN_RE.test(trimmed)) continue
    const tokens = trimmed.split(/\s+/)
    for (const token of tokens) {
      if (!SEMVER_COMPARATOR_RE.test(token)) return false
    }
  }
  return true
}

export function validateKillListDocument(file, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(file, 'kill list must be a JSON object')
  }
  assertAllowedKeys(file, 'kill list', raw, KILL_LIST_KEYS)
  if (raw.schemaVersion !== 1) fail(file, `unsupported kill list schemaVersion "${raw.schemaVersion}"`)
  if (typeof raw.issuedAt !== 'string' || !raw.issuedAt.trim() || !Number.isFinite(Date.parse(raw.issuedAt))) {
    fail(file, 'kill list issuedAt must be a valid ISO-8601 timestamp')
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
  assertAllowedKeys(file, 'install', doc.install, INSTALL_KEYS)

  if (doc.kind === 'dsh') {
    if (doc.install.mcp !== undefined) fail(file, 'dsh plugin must not declare install.mcp')
    const pkgName = doc.install.packageName
    if (typeof pkgName !== 'string' || !NPM_PKG_NAME_RE.test(pkgName) || pkgName.length > 214 || pkgName.includes('..')) {
      fail(file, `dsh plugin requires a valid npm install.packageName (got "${pkgName}")`)
    }
    validatePackageSpec(file, 'install.spec', doc.install.spec, { expectedPackageName: pkgName })
    if (doc.install.aliases !== undefined) {
      assertStringList(file, 'install.aliases', doc.install.aliases, { maxItems: 10, maxItemLength: 120 })
    }
  } else {
    const mcp = doc.install.mcp
    if (!mcp || typeof mcp !== 'object' || Array.isArray(mcp)) fail(file, 'mcp plugin requires install.mcp')
    assertAllowedKeys(file, 'install.mcp', mcp, MCP_KEYS)
    if (mcp.transport === 'stdio') {
      if (!mcp.packageSpec && !mcp.command) fail(file, 'stdio mcp requires packageSpec or command')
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
      if (mcp.env !== undefined) {
        if (!mcp.env || typeof mcp.env !== 'object' || Array.isArray(mcp.env)) {
          fail(file, 'install.mcp.env must be a key/value object')
        }
        for (const [k, v] of Object.entries(mcp.env)) {
          if (typeof v !== 'string') fail(file, `install.mcp.env.${k} must be a string`)
          if (SENSITIVE_KEY_RE.test(k) && !isSafeSecretValue(v)) {
            fail(file, `sensitive env "${k}" must reference $DSH_SECRET_<NAME>`)
          }
        }
      }
    } else if (mcp.transport === 'streamable-http') {
      checkHttpsUrl(file, 'install.mcp.url', mcp.url, { rejectSensitiveQuery: true })
      if (mcp.headers !== undefined) {
        if (!mcp.headers || typeof mcp.headers !== 'object' || Array.isArray(mcp.headers)) {
          fail(file, 'install.mcp.headers must be a key/value object')
        }
        for (const [k, v] of Object.entries(mcp.headers)) {
          if (typeof v !== 'string') fail(file, `install.mcp.headers.${k} must be a string`)
          if (SENSITIVE_KEY_RE.test(k) && !isSafeSecretValue(v)) {
            fail(file, `sensitive header "${k}" must reference $DSH_SECRET_<NAME>`)
          }
        }
      }
    } else {
      fail(file, `invalid mcp transport "${mcp.transport}"`)
    }
  }

  validateExecutionAndCapabilities(file, doc)
  return doc
}

export function buildRegistryOutput(rootDir = ROOT) {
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

  plugins.sort((a, b) => {
    if (Boolean(b.featured) !== Boolean(a.featured)) return b.featured ? 1 : -1
    return a.id.localeCompare(b.id)
  })

  const registry = { schemaVersion: 1, plugins }
  if (existsSync(killListPath)) {
    const rawKillList = JSON.parse(readFileSync(killListPath, 'utf8'))
    registry.killList = validateKillListDocument('kill-list.json', rawKillList)
  }

  return {
    plugins,
    killList: registry.killList ?? null,
    output: `${JSON.stringify(registry, null, 2)}\n`,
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
