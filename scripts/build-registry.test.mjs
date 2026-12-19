import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildRegistryOutput,
  isSafeSecretValue,
  isValidSemverRange,
  validateKillListDocument,
  validateManifest,
  validatePackageSpec,
} from './build-registry.mjs'

function sampleDsh(overrides = {}) {
  return {
    id: 'dsh:example-plugin',
    name: 'Example Plugin',
    description: 'A sample DS Bot DSH plugin.',
    category: 'tools',
    kind: 'dsh',
    install: {
      packageName: 'example-plugin',
      spec: 'example-plugin@1.2.3',
    },
    ...overrides,
  }
}

function sampleHttpMcp(overrides = {}) {
  return {
    id: 'mcp:remote-docs',
    name: 'Remote Docs MCP',
    description: 'A remote streamable-http MCP server.',
    category: 'data',
    kind: 'mcp',
    install: {
      mcp: {
        transport: 'streamable-http',
        url: 'https://mcp.example.com/v1',
        headers: {
          Authorization: 'Bearer $DSH_SECRET_DOCS_TOKEN',
        },
      },
    },
    ...overrides,
  }
}

test('accepts valid npm, github:, and git+https:// install specs while rejecting bare dist-tags and unsafe specs', () => {
  // Valid specs
  validatePackageSpec('a.json', 'install.spec', 'dsbot-starboard@0.2.4', { expectedPackageName: 'dsbot-starboard' })
  validatePackageSpec('a.json', 'install.spec', 'dsbot-starboard@latest', { expectedPackageName: 'dsbot-starboard' })
  validatePackageSpec('a.json', 'install.spec', '@scope/my-plugin@1.0.0', { expectedPackageName: '@scope/my-plugin' })
  validatePackageSpec('a.json', 'install.spec', 'github:Fei-Craft/ds-bot-plugins#6b84b73925c0bd8dfbd9c82b62b69d5254b3043a&path:plugins/model-panel', { expectedPackageName: 'ds-bot-plugin-model-panel' })
  validatePackageSpec('a.json', 'install.spec', 'git+https://github.com/Fei-Craft/ds-bot-plugins.git#46b670509baf817ae08223c0b6b0ed8aea1b19c0&path:/plugins/bitwarden-secrets', { expectedPackageName: 'ds-bot-bitwarden-secrets' })

  // Bare dist-tags and bare versions rejected
  for (const bad of ['latest', 'next', 'beta', 'canary', '*', '1.2.3', '^1.0.0', '@latest', 'dsbot-starboard@']) {
    assert.throws(
      () => validatePackageSpec('bad.json', 'install.spec', bad, { expectedPackageName: 'dsbot-starboard' }),
      /bare dist-tag|empty version|valid scoped|invalid npm/i,
      `expected "${bad}" to be rejected`,
    )
  }

  // Mismatched npm packageName vs spec rejected
  assert.throws(
    () => validatePackageSpec('bad.json', 'install.spec', 'other-pkg@1.0.0', { expectedPackageName: 'dsbot-starboard' }),
    /must match install\.packageName/,
  )

  // Unpinned git/github refs, path traversal, and insecure protocols rejected
  for (const bad of [
    'github:Fei-Craft/ds-bot-plugins#main',
    'github:Fei-Craft/ds-bot-plugins#6b84b739&path:plugins/foo',
    'github:Fei-Craft/ds-bot-plugins#6b84b73925c0bd8dfbd9c82b62b69d5254b3043a&path:../etc',
    'git+https://user:pass@github.com/Fei-Craft/ds-bot-plugins.git#46b670509baf817ae08223c0b6b0ed8aea1b19c0',
    'git+https://github.com/Fei-Craft/ds-bot-plugins.git#main',
    'git+ssh://github.com/Fei-Craft/ds-bot-plugins.git#46b670509baf817ae08223c0b6b0ed8aea1b19c0',
    'http://example.com/pkg.tgz',
    'file:../local-plugin',
    'dsbot-starboard@1.0.0 --evil',
  ]) {
    assert.throws(
      () => validatePackageSpec('bad.json', 'install.spec', bad, { expectedPackageName: 'dsbot-starboard' }),
      `expected "${bad}" to be rejected`,
    )
  }
})

test('enforces execution tiers and capabilities fail-closed against kind and transport', () => {
  // Omitted execution/capabilities remains valid
  validateManifest('ok.json', sampleDsh())

  // DSH and stdio MCP may declare trusted-worker (including custom capabilities)
  validateManifest('ok.json', sampleDsh({ execution: 'trusted-worker', capabilities: ['entry', 'process', 'worker', 'custom-cap'] }))

  // DSH and stdio MCP cannot claim confined tiers (data / declarative / sandboxed-ui)
  for (const confined of ['data', 'declarative', 'sandboxed-ui']) {
    assert.throws(
      () => validateManifest('bad.json', sampleDsh({ execution: confined })),
      /cannot satisfy capabilities/,
    )
    assert.throws(
      () => validateManifest('bad.json', {
        id: 'mcp:local-stdio',
        name: 'Local Stdio',
        description: 'Stdio MCP',
        category: 'tools',
        kind: 'mcp',
        execution: confined,
        install: { mcp: { transport: 'stdio', packageSpec: 'my-mcp@1.0.0' } },
      }),
      /cannot satisfy capabilities/,
    )
  }

  // Streamable-HTTP MCP has no implied host execution, so confined tiers work within their ceiling
  validateManifest('http-data.json', sampleHttpMcp({ execution: 'data', capabilities: [] }))
  validateManifest('http-decl.json', sampleHttpMcp({ execution: 'declarative', capabilities: ['entry'] }))
  assert.throws(
    () => validateManifest('http-over.json', sampleHttpMcp({ execution: 'data', capabilities: ['entry'] })),
    /cannot satisfy capabilities/,
  )
  assert.throws(
    () => validateManifest('http-unknown.json', sampleHttpMcp({ execution: 'declarative', capabilities: ['mystery'] })),
    /only allowed on "trusted-worker"/,
  )
  assert.throws(
    () => validateManifest('bad-tier.json', sampleHttpMcp({ execution: 'super-admin' })),
    /invalid execution tier/,
  )
})

test('validates replaces, additionalProperties, locales, and secret handling', () => {
  validateManifest('ok.json', sampleDsh({ replaces: ['builtin:readonly', 'builtin:refs'] }))

  assert.throws(
    () => validateManifest('bad.json', sampleDsh({ replaces: Array.from({ length: 9 }, (_, i) => `p${i}`) })),
    /exceeds maximum of 8/,
  )
  assert.throws(
    () => validateManifest('bad.json', sampleDsh({ unknownField: true })),
    /unknown property "unknownField"/,
  )
  assert.throws(
    () => validateManifest('bad.json', { ...sampleDsh(), install: { packageName: 'example-plugin', spec: 'example-plugin@1.0.0', extra: 1 } }),
    /unknown property "extra"/,
  )

  // Secret references allow auth prefixes and reject plaintext
  assert.equal(isSafeSecretValue(''), true)
  assert.equal(isSafeSecretValue('$DSH_SECRET_API_KEY'), true)
  assert.equal(isSafeSecretValue('Bearer $DSH_SECRET_API_KEY'), true)
  assert.equal(isSafeSecretValue('sk-live-secret-12345'), false)
  assert.equal(isSafeSecretValue('Bearer sk-live-secret-12345'), false)

  // Sensitive query parameter on streamable-http rejected
  assert.throws(
    () => validateManifest('bad-q.json', sampleHttpMcp({
      install: { mcp: { transport: 'streamable-http', url: 'https://mcp.example.com/v1?api_key=plaintext123' } },
    })),
    /query parameter "api_key" looks sensitive/,
  )
})

test('validates kill-list documents and embeds killList in registry.json only when present', () => {
  assert.equal(isValidSemverRange('*'), true)
  assert.equal(isValidSemverRange('>=0.1.0 <0.2.4'), true)
  assert.equal(isValidSemverRange('^1.2.3 || ~2.0.0'), true)
  assert.equal(isValidSemverRange('1.0.0 - 2.0.0'), true)
  assert.equal(isValidSemverRange('not-a-semver'), false)
  assert.equal(isValidSemverRange(''), false)

  const validHash = 'a'.repeat(64)
  validateKillListDocument('kill-list.json', {
    schemaVersion: 1,
    issuedAt: '2026-12-19T12:00:00Z',
    entries: [
      { id: 'dsh:bad-plugin', versions: '<0.2.0', contentHashes: [validHash], reason: 'Critical vulnerability' },
    ],
  })

  assert.throws(
    () => validateKillListDocument('kill-list.json', { schemaVersion: 2, issuedAt: '2026-12-19T12:00:00Z', entries: [] }),
    /unsupported kill list schemaVersion/,
  )
  assert.throws(
    () => validateKillListDocument('kill-list.json', { schemaVersion: 1, issuedAt: 'not-a-date', entries: [] }),
    /valid ISO-8601 timestamp/,
  )
  assert.throws(
    () => validateKillListDocument('kill-list.json', {
      schemaVersion: 1,
      issuedAt: '2026-12-19T12:00:00Z',
      entries: [{ id: 'dsh:bad', contentHashes: ['deadbeef'] }],
    }),
    /invalid SHA-256 hex/,
  )

  // End-to-end buildRegistryOutput with and without kill-list.json
  const tmp = mkdtempSync(join(tmpdir(), 'dsbp-registry-test-'))
  try {
    mkdirSync(join(tmp, 'manifests'))
    writeFileSync(join(tmp, 'manifests/example.json'), JSON.stringify(sampleDsh(), null, 2))

    const withoutKill = buildRegistryOutput(tmp)
    const parsedWithout = JSON.parse(withoutKill.output)
    assert.equal(parsedWithout.schemaVersion, 1)
    assert.equal(parsedWithout.plugins.length, 1)
    assert.equal('killList' in parsedWithout, false)

    writeFileSync(join(tmp, 'kill-list.json'), JSON.stringify({
      schemaVersion: 1,
      issuedAt: '2026-12-19T12:00:00Z',
      entries: [{ id: 'dsh:bad-plugin', versions: '*', reason: 'Malicious package' }],
    }, null, 2))

    const withKill = buildRegistryOutput(tmp)
    const parsedWith = JSON.parse(withKill.output)
    assert.equal(parsedWith.killList.entries.length, 1)
    assert.equal(parsedWith.killList.entries[0].id, 'dsh:bad-plugin')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('validates the live repository manifests and produces deterministic registry.json', () => {
  const { plugins, output } = buildRegistryOutput()
  assert.ok(plugins.length >= 3)
  assert.equal(JSON.parse(output).schemaVersion, 1)
})
