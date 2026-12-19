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

test('accepts valid npm, github:, and git+https:// install specs while rejecting bare dist-tags, qualifier smuggling, and unsafe specs', () => {
  // Valid specs
  validatePackageSpec('a.json', 'install.spec', 'dsbot-starboard@0.2.4', { expectedPackageName: 'dsbot-starboard' })
  validatePackageSpec('a.json', 'install.spec', 'dsbot-starboard@latest', { expectedPackageName: 'dsbot-starboard' })
  validatePackageSpec('a.json', 'install.spec', 'dsbot-starboard@^0.2.4', { expectedPackageName: 'dsbot-starboard' })
  validatePackageSpec('a.json', 'install.spec', '@scope/my-plugin@1.0.0-beta.1', { expectedPackageName: '@scope/my-plugin' })
  validatePackageSpec('a.json', 'install.spec', 'github:Fei-Craft/ds-bot-plugins#6b84b73925c0bd8dfbd9c82b62b69d5254b3043a&path:plugins/model-panel', { expectedPackageName: 'ds-bot-plugin-model-panel' })
  validatePackageSpec('a.json', 'install.spec', 'git+https://github.com/Fei-Craft/ds-bot-plugins.git#46b670509baf817ae08223c0b6b0ed8aea1b19c0&path:/plugins/bitwarden-secrets', { expectedPackageName: 'ds-bot-bitwarden-secrets' })

  // Bare dist-tags and bare versions rejected
  for (const bad of ['latest', 'next', 'beta', 'canary', '*', '1.2.3', '^1.0.0', '@latest', 'dsbot-starboard@']) {
    assert.throws(
      () => validatePackageSpec('bad.json', 'install.spec', bad, { expectedPackageName: 'dsbot-starboard' }),
      /bare dist-tag|invalid version|valid scoped|invalid npm/i,
      `expected "${bad}" to be rejected`,
    )
  }

  // Qualifier protocol/alias/path smuggling rejected
  for (const bad of [
    'dsbot-starboard@npm:evil-pkg@1.0.0',
    'dsbot-starboard@http://evil.com/backdoor.tgz',
    'dsbot-starboard@https://user:pass@evil.com/backdoor.tgz',
    'dsbot-starboard@file:../evil',
    'dsbot-starboard@github:attacker/repo#main',
    'dsbot-starboard@git+https://github.com/attacker/repo.git#main',
    'dsbot-starboard@git+ssh://git@github.com/attacker/repo.git#main',
    'dsbot-starboard@01.2.3',
    'dsbot-starboard@1.x.0',
    'dsbot-starboard@-flag',
  ]) {
    assert.throws(
      () => validatePackageSpec('bad.json', 'install.spec', bad, { expectedPackageName: 'dsbot-starboard' }),
      /invalid version or dist-tag qualifier/i,
      `expected qualifier smuggling "${bad}" to be rejected`,
    )
  }

  // Mismatched npm packageName vs spec rejected
  assert.throws(
    () => validatePackageSpec('bad.json', 'install.spec', 'other-pkg@1.0.0', { expectedPackageName: 'dsbot-starboard' }),
    /must match install\.packageName/,
  )

  // Unpinned git/github refs, encoded/literal path traversal, queries, and insecure protocols rejected
  for (const bad of [
    'github:Fei-Craft/ds-bot-plugins#main',
    'github:Fei-Craft/ds-bot-plugins#6b84b739&path:plugins/foo',
    'github:Fei-Craft/ds-bot-plugins#6b84b73925c0bd8dfbd9c82b62b69d5254b3043a&path:../etc',
    'github:Fei-Craft/ds-bot-plugins#6b84b73925c0bd8dfbd9c82b62b69d5254b3043a&path:%2e%2e/etc',
    'github:Fei-Craft/ds-bot-plugins#6b84b73925c0bd8dfbd9c82b62b69d5254b3043a&path:a/b&extra:c',
    'git+https://user:pass@github.com/Fei-Craft/ds-bot-plugins.git#46b670509baf817ae08223c0b6b0ed8aea1b19c0',
    'git+https://github.com/Fei-Craft/ds-bot-plugins.git?token=abc#46b670509baf817ae08223c0b6b0ed8aea1b19c0',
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

test('validates replaces, additionalProperties, MCP transport contract, and secret handling', () => {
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

  // streamable-http requires url and forbids stdio-only keys
  assert.throws(
    () => validateManifest('no-url.json', sampleHttpMcp({ install: { mcp: { transport: 'streamable-http' } } })),
    /install\.mcp\.url is required/,
  )
  assert.throws(
    () => validateManifest('cross-http.json', sampleHttpMcp({
      install: { mcp: { transport: 'streamable-http', url: 'https://mcp.example.com/v1', env: { API_KEY: 'plaintext' } } },
    })),
    /unknown property "env"/,
  )
  // stdio forbids http-only keys, forbids combining command + packageSpec, and mcp forbids dsh-only install keys
  assert.throws(
    () => validateManifest('both-stdio.json', {
      id: 'mcp:local-stdio',
      name: 'Local Stdio',
      description: 'Stdio MCP',
      category: 'tools',
      kind: 'mcp',
      install: { mcp: { transport: 'stdio', packageSpec: 'safe-example@1.0.0', command: 'python' } },
    }),
    /either packageSpec or command, not both/,
  )
  assert.throws(
    () => validateManifest('slot-no-prefixes.json', sampleDsh({ slot: 'browser' })),
    /requires a non-empty toolPrefixes array/,
  )
  assert.throws(
    () => validateManifest('slot-empty-prefixes.json', sampleDsh({ slot: 'browser', toolPrefixes: [] })),
    /requires a non-empty toolPrefixes array/,
  )
  validateManifest('slot-ok.json', sampleDsh({ slot: 'browser', toolPrefixes: ['browser_'] }))
  assert.throws(
    () => validateManifest('cross-stdio.json', {
      id: 'mcp:local-stdio',
      name: 'Local Stdio',
      description: 'Stdio MCP',
      category: 'tools',
      kind: 'mcp',
      install: { mcp: { transport: 'stdio', packageSpec: 'my-mcp@1.0.0', headers: { Authorization: 'plaintext' } } },
    }),
    /unknown property "headers"/,
  )
  assert.throws(
    () => validateManifest('mcp-dsh-key.json', sampleHttpMcp({
      install: { packageName: 'bad', mcp: { transport: 'streamable-http', url: 'https://mcp.example.com/v1' } },
    })),
    /unknown property "packageName"/,
  )

  // Secret references allow auth prefixes and reject plaintext and whitespace-padded keys
  assert.equal(isSafeSecretValue(''), true)
  assert.equal(isSafeSecretValue('$DSH_SECRET_API_KEY'), true)
  assert.equal(isSafeSecretValue('Bearer $DSH_SECRET_API_KEY'), true)
  assert.equal(isSafeSecretValue('sk-live-secret-12345'), false)
  assert.equal(isSafeSecretValue('Bearer sk-live-secret-12345'), false)

  assert.throws(
    () => validateManifest('pad-hdr.json', sampleHttpMcp({
      install: { mcp: { transport: 'streamable-http', url: 'https://mcp.example.com/v1', headers: { ' Authorization ': 'Bearer sk-plaintext' } } },
    })),
    /must not be empty or contain whitespace/,
  )
  assert.throws(
    () => validateManifest('pad-env.json', {
      id: 'mcp:local-stdio',
      name: 'Local Stdio',
      description: 'Stdio MCP',
      category: 'tools',
      kind: 'mcp',
      install: { mcp: { transport: 'stdio', packageSpec: 'my-mcp@1.0.0', env: { 'GITHUB_TOKEN ': 'ghp_plaintext' } } },
    }),
    /must not be empty or contain whitespace/,
  )

  // Sensitive query parameter on streamable-http rejected
  assert.throws(
    () => validateManifest('bad-q.json', sampleHttpMcp({
      install: { mcp: { transport: 'streamable-http', url: 'https://mcp.example.com/v1?api_key=plaintext123' } },
    })),
    /query parameter "api_key" looks sensitive/,
  )
})

test('semver range validation matches node-semver rules and kill-list enforces strict RFC 3339 + 24h future cap', () => {
  for (const good of [
    '*',
    '1.x',
    '1.2.x',
    '1.2.3',
    'v1.2.3',
    '1.2.3-alpha.1+build.42',
    '>=0.1.0 <0.2.4',
    '>= 1.2.3 < 2.0.0',
    '^ 1.2.3',
    '^1.2.3 || ~2.0.0',
    '~>1.2.3',
    '~> 1.2.3',
    '1.0.0 - 2.0.0',
    '1.0.0-alpha.1 - 2.0.0-beta.2',
  ]) {
    assert.equal(isValidSemverRange(good), true, `expected valid range: "${good}"`)
  }

  for (const bad of [
    '',
    'not-a-semver',
    '01.2.3',
    '1.02.3',
    '1.2.03',
    '>=01.0.0',
    '1.0.0-01',
    '>=1.0.0-01',
    '1.0.0 - 2.0.0-01',
    '1.x.0',
    'x.1',
    'x.1.0',
    '1.x.2',
    '> = 1.2.3',
    '< = 1.2.3',
    '~ > 1.2.3',
    '>= 1.0.0 < = 2.0.0',
    '1.0.0 || > = 2.0.0',
    '==1.2.3',
    '99999999999999999999.0.0',
    '^9007199254740991.0.0',
    ' '.repeat(125) + '1.0.0',
    '1.0-alpha.1',
    'V1.2.3',
  ]) {
    assert.equal(isValidSemverRange(bad), false, `expected invalid range: "${bad}"`)
  }

  const fixedNow = () => Date.parse('2026-12-19T12:00:00Z')
  const validHash = 'a'.repeat(64)
  validateKillListDocument('kill-list.json', {
    schemaVersion: 1,
    issuedAt: '2026-12-19T12:00:00Z',
    entries: [
      { id: 'dsh:bad-plugin', versions: '<0.2.0', contentHashes: [validHash], reason: 'Critical vulnerability' },
    ],
  }, { now: fixedNow })

  // 23h in the future is accepted; 25h in the future is rejected (matches DS Bot 24h cap)
  validateKillListDocument('kill-list.json', {
    schemaVersion: 1,
    issuedAt: '2026-12-20T11:00:00Z',
    entries: [],
  }, { now: fixedNow })
  assert.throws(
    () => validateKillListDocument('kill-list.json', {
      schemaVersion: 1,
      issuedAt: '2026-12-20T13:00:00Z',
      entries: [],
    }, { now: fixedNow }),
    /more than 24 hours in the future/,
  )

  // Non-RFC3339 or calendar rollover dates rejected
  for (const badDate of ['not-a-date', 'Dec 19 2026', '2026-02-30T12:00:00Z']) {
    assert.throws(
      () => validateKillListDocument('kill-list.json', { schemaVersion: 1, issuedAt: badDate, entries: [] }, { now: fixedNow }),
      /RFC 3339/,
      `expected "${badDate}" to be rejected`,
    )
  }

  assert.throws(
    () => validateKillListDocument('kill-list.json', { schemaVersion: 2, issuedAt: '2026-12-19T12:00:00Z', entries: [] }, { now: fixedNow }),
    /unsupported kill list schemaVersion/,
  )
  assert.throws(
    () => validateKillListDocument('kill-list.json', {
      schemaVersion: 1,
      issuedAt: '2026-12-19T12:00:00Z',
      entries: [{ id: 'dsh:bad', contentHashes: [] }],
    }, { now: fixedNow }),
    /array of 1–64 SHA-256 hex digests/,
  )
  assert.throws(
    () => validateKillListDocument('kill-list.json', {
      schemaVersion: 1,
      issuedAt: '2026-12-19T12:00:00Z',
      entries: [{ id: 'dsh:bad', contentHashes: ['deadbeef'] }],
    }, { now: fixedNow }),
    /invalid SHA-256 hex/,
  )

  // End-to-end buildRegistryOutput with and without kill-list.json
  const tmp = mkdtempSync(join(tmpdir(), 'dsbp-registry-test-'))
  try {
    mkdirSync(join(tmp, 'manifests'))
    writeFileSync(join(tmp, 'manifests/example.json'), JSON.stringify(sampleDsh(), null, 2))

    const withoutKill = buildRegistryOutput(tmp, { now: fixedNow })
    const parsedWithout = JSON.parse(withoutKill.output)
    assert.equal(parsedWithout.schemaVersion, 1)
    assert.equal(parsedWithout.plugins.length, 1)
    assert.equal('killList' in parsedWithout, false)

    writeFileSync(join(tmp, 'kill-list.json'), JSON.stringify({
      schemaVersion: 1,
      issuedAt: '2026-12-19T12:00:00Z',
      entries: [{ id: 'dsh:bad-plugin', versions: '*', reason: 'Malicious package' }],
    }, null, 2))

    const withKill = buildRegistryOutput(tmp, { now: fixedNow })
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
