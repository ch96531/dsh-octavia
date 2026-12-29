// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * Behaviour tests for scripts/build-package.mjs and scripts/pack.mjs (H3, J-d4).
 * Each case runs the real scripts in a throwaway copy of the package with a
 * fake npm CLI (picked up through npm_execpath) that can fail, omit entries,
 * add forbidden entries or skip writing the tarball. No real npm runs.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const repo = resolve(import.meta.dirname, '..')
const SKIP = new Set(['.git', '.preview', 'node_modules', 'publish'])
const BASE_VERSION = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version
const PATCH_BUMP = (() => {
  const [major, minor, patch] = BASE_VERSION.match(/^(\d+)\.(\d+)\.(\d+)/).slice(1).map(Number)
  return major + '.' + minor + '.' + (patch + 1)
})()
const OLD_TARBALL = 'dsh-octavia-' + BASE_VERSION + '.tgz'
const NEW_TARBALL = 'dsh-octavia-' + PATCH_BUMP + '.tgz'

// Keep in sync with REQUIRED_ENTRIES in scripts/build-package.mjs (29 entries).
const REQUIRED = [
  'package.json',
  'lib/index.js',
  'lib/client.js',
  'lib/host-config.js',
  'lib/yaml-subset.js',
  'cordis.patch.yml',
  'presets/octavia/preset.yml',
  'presets/octavia/agent.cordis.yml',
  'presets/octavia/dispatcher-rules.mjs',
  'presets/octavia/minimal-prompt.mjs',
  'presets/octavia/tool-catalog.mjs',
  'presets/octavia/tool-activate.mjs',
  'presets/octavia/working-context.mjs',
  'presets/octavia/paging.mjs',
  'presets/octavia/wire-presentation.mjs',
  'presets/octavia/fact-ledger.mjs',
  'presets/octavia/subagent-routes.mjs',
  'presets/octavia/dispatch-guard.mjs',
  'presets/octavia/frontend-evidence-skill.mjs',
  'presets/octavia/skills/frontend-evidence/SKILL.md',
  'presets/octavia/NOTICE',
  'locale/zh.json',
  'locale/en.json',
  'LICENSE',
  'NOTICE',
  'LICENSES/Apache-2.0.txt',
  'LICENSES/MIT.txt',
  'README.md',
  'icon.svg',
]

const FAKE_NPM = "import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'\nimport { dirname, join } from 'node:path'\nimport { fileURLToPath } from 'node:url'\n\nconst here = dirname(fileURLToPath(import.meta.url))\nconst control = JSON.parse(readFileSync(join(here, 'control.json'), 'utf8'))\nconst args = process.argv.slice(2)\nappendFileSync(join(here, 'calls.log'), args.join(' | ') + '\\n')\n\nif (args[0] === 'pack') {\n  if (control.pack === 'fail') {\n    console.error('npm pack boom')\n    process.exit(7)\n  }\n  const dest = args[args.indexOf('--pack-destination') + 1]\n  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))\n  const filename = pkg.name.replace(/^@/, '').replace(/\\//g, '-') + '-' + pkg.version + '.tgz'\n  if (control.pack === 'missing-report') {\n    process.stdout.write('[]')\n    process.exit(0)\n  }\n  if (control.pack !== 'no-tarball') {\n    writeFileSync(join(dest, filename), 'fake tarball ' + pkg.version + ' ' + control.marker)\n  }\n  const entries = control.entries || []\n  const report = [{ filename, files: entries.map(path => ({ path })), entryCount: entries.length, size: 1024, unpackedSize: 4096 }]\n  process.stdout.write(JSON.stringify(report))\n  process.exit(0)\n}\nif (args[0] === 'publish') {\n  if (control.publish === 'fail') {\n    console.error('npm publish boom')\n    process.exit(9)\n  }\n  console.log('fake publish ok')\n  process.exit(0)\n}\nconsole.error('unexpected fake npm args: ' + args.join(' '))\nprocess.exit(2)\n"

function makeWork(t, label) {
  const work = mkdtempSync(join(tmpdir(), 'octavia-build-scripts-' + label + '-'))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  cpSync(repo, work, {
    recursive: true,
    filter: (src) => {
      const name = basename(src)
      if (SKIP.has(name)) return false
      if (name.startsWith('.ptc-repl')) return false
      if (name.endsWith('.tgz')) return false
      return true
    },
  })
  const fakeDir = join(work, 'fake-npm')
  mkdirSync(fakeDir, { recursive: true })
  writeFileSync(join(fakeDir, 'npm-cli.js'), FAKE_NPM, 'utf8')
  return { work, fakeDir }
}

function seedOldTarball(work, version = BASE_VERSION, content = 'old good tarball') {
  mkdirSync(join(work, 'publish'), { recursive: true })
  writeFileSync(join(work, 'publish', 'dsh-octavia-' + version + '.tgz'), content, 'utf8')
}

function seedStaleDirectory(work, version = BASE_VERSION, content = 'old directory') {
  const dir = join(work, 'publish', 'dsh-octavia-' + version + '.tgz')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'keep.txt'), content, 'utf8')
  return dir
}

function configure(ctx, control) {
  writeFileSync(join(ctx.fakeDir, 'control.json'), JSON.stringify(control), 'utf8')
  rmSync(join(ctx.fakeDir, 'calls.log'), { force: true })
}

function calls(ctx) {
  const log = join(ctx.fakeDir, 'calls.log')
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf8').split('\n').map(line => line.trim()).filter(Boolean)
}

function runScript(ctx, script, args) {
  return spawnSync(process.execPath, [join(ctx.work, 'scripts', script), ...args], {
    cwd: ctx.work,
    encoding: 'utf8',
    env: { ...process.env, npm_execpath: join(ctx.fakeDir, 'npm-cli.js') },
  })
}

function readVersion(work) {
  return JSON.parse(readFileSync(join(work, 'package.json'), 'utf8')).version
}

function publishEntries(work) {
  const dir = join(work, 'publish')
  return existsSync(dir) ? readdirSync(dir).sort() : []
}

test('build-package rejects unknown flags and positionals before writing or calling npm', (t) => {
  const ctx = makeWork(t, 'args')
  seedOldTarball(ctx.work)
  configure(ctx, { pack: 'ok', entries: REQUIRED })
  for (const [args, expected] of [
    [['--bogus'], 'unknown option --bogus'],
    [['positional'], 'unexpected argument positional'],
    [['--version'], '--version requires a value'],
    [['--version', '--dry-run'], '--version requires a value'],
    [['--tag'], '--tag requires a value'],
    [['--registry', '--publish'], '--registry requires a value'],
  ]) {
    const res = runScript(ctx, 'build-package.mjs', args)
    assert.equal(res.status, 1, args.join(' ') + ' stderr=' + res.stderr)
    assert.ok(res.stderr.includes(expected), args.join(' ') + ' stderr=' + res.stderr)
    assert.equal(readVersion(ctx.work), BASE_VERSION)
    assert.deepEqual(publishEntries(ctx.work), [OLD_TARBALL])
    assert.equal(readFileSync(join(ctx.work, 'publish', OLD_TARBALL), 'utf8'), 'old good tarball')
    assert.deepEqual(calls(ctx), [])
  }
})

test('build-package --dry-run reports 29 required sources and changes nothing', (t) => {
  const ctx = makeWork(t, 'dry')
  seedOldTarball(ctx.work, BASE_VERSION)
  writeFileSync(join(ctx.work, 'dsh-octavia-0.2.0.tgz'), 'root stale', 'utf8')
  configure(ctx, { pack: 'ok', entries: REQUIRED })
  const res = runScript(ctx, 'build-package.mjs', ['--dry-run', '--version', '9.9.9'])
  assert.equal(res.status, 0, res.stderr)
  assert.ok(res.stdout.includes('would set version ' + BASE_VERSION + ' -> 9.9.9'), res.stdout)
  assert.ok(res.stdout.includes('would remove stale tarball'), res.stdout)
  assert.ok(res.stdout.includes('would remove root tarball dsh-octavia-0.2.0.tgz'), res.stdout)
  assert.ok(res.stdout.includes('required sources present: 29'), res.stdout)
  assert.ok(res.stdout.includes('would create'), res.stdout)
  assert.equal(readVersion(ctx.work), BASE_VERSION)
  assert.deepEqual(publishEntries(ctx.work), [OLD_TARBALL])
  assert.equal(existsSync(join(ctx.work, 'dsh-octavia-0.2.0.tgz')), true)
  assert.deepEqual(calls(ctx), [])
})

test('pack.mjs rejects unknown flags and positionals before bumping or calling npm', (t) => {
  const ctx = makeWork(t, 'pack-args')
  configure(ctx, { pack: 'ok', entries: REQUIRED })
  for (const [args, expected] of [
    [['--dryrun'], 'unknown option --dryrun'],
    [['--publishh'], 'unknown option --publishh'],
    [['extra'], 'unexpected argument extra'],
    [['--tag'], '--tag requires a value'],
    [['--version', '--minor'], '--version requires a value'],
  ]) {
    const res = runScript(ctx, 'pack.mjs', args)
    assert.equal(res.status, 1, args.join(' ') + ' stderr=' + res.stderr)
    assert.ok(res.stderr.includes(expected), args.join(' ') + ' stderr=' + res.stderr)
    assert.equal(readVersion(ctx.work), BASE_VERSION)
    assert.equal(existsSync(join(ctx.work, 'publish')), false)
    assert.deepEqual(calls(ctx), [])
  }
})

test('H9: post-publish staging cleanup warns instead of failing the release (pre-publish still throws)', async () => {
  const { removeStagingDir } = await import('../scripts/staging-cleanup.mjs')
  const boom = () => { throw new Error('EBUSY: resource busy or locked') }
  const warnings = []
  // After a successful publish the run must stay green and warn with the residue.
  assert.doesNotThrow(() => removeStagingDir('/staging', { published: true, warn: (detail) => warnings.push(detail) }, boom))
  assert.equal(warnings.length, 1)
  assert.ok(warnings[0].includes('EBUSY'), warnings[0])
  // Before publish the same failure is a real error.
  assert.throws(() => removeStagingDir('/staging', { published: false, warn: () => {} }, boom), /EBUSY/)
  assert.equal(warnings.length, 1, 'pre-publish failure is not downgraded to a warning')
  // A healthy removal removes the directory and never warns.
  const calls = []
  removeStagingDir('/staging', { published: true, warn: () => warnings.push('unexpected') }, (dir, options) => { calls.push([dir, options]) })
  assert.deepEqual(calls, [['/staging', { recursive: true, force: true }]])
  assert.equal(warnings.length, 1)
  // Nothing to do without a staging directory.
  removeStagingDir(undefined, { published: false, warn: () => warnings.push('unexpected') }, boom)
})

test('H10: pack.mjs rejects --keep combined with a bump flag', (t) => {
  const ctx = makeWork(t, 'keep-bump')
  configure(ctx, { pack: 'ok', entries: REQUIRED })
  for (const flag of ['--major', '--minor', '--patch']) {
    const res = runScript(ctx, 'pack.mjs', ['--keep', flag, '--dry-run'])
    assert.equal(res.status, 1, flag + ' exit=' + res.status)
    assert.ok(res.stderr.includes('cannot be combined'), flag + ' stderr=' + res.stderr)
    assert.equal(readVersion(ctx.work), BASE_VERSION)
    assert.deepEqual(calls(ctx), [])
  }
})

test('pack.mjs --dry-run previews the bump without writing or calling npm', (t) => {
  const ctx = makeWork(t, 'pack-dry')
  configure(ctx, { pack: 'ok', entries: REQUIRED })
  const res = runScript(ctx, 'pack.mjs', ['--dry-run'])
  assert.equal(res.status, 0, res.stderr)
  assert.ok(res.stdout.includes(BASE_VERSION + ' -> ' + PATCH_BUMP), res.stdout)
  assert.ok(res.stdout.includes('required sources present: 29'), res.stdout)
  assert.equal(readVersion(ctx.work), BASE_VERSION)
  assert.equal(existsSync(join(ctx.work, 'publish')), false)
  assert.deepEqual(calls(ctx), [])
})

test('build-package restores package.json and keeps the old tarball when npm pack fails', (t) => {
  const ctx = makeWork(t, 'pack-fail')
  seedOldTarball(ctx.work, BASE_VERSION, 'old good tarball')
  configure(ctx, { pack: 'fail', entries: REQUIRED })
  const res = runScript(ctx, 'build-package.mjs', ['--version', '9.9.9'])
  assert.equal(res.status, 1)
  assert.ok(res.stderr.includes('npm pack failed'), res.stderr)
  assert.ok(res.stderr.includes('npm pack boom'), res.stderr)
  assert.ok(res.stdout.includes('restored package.json'), res.stdout)
  assert.equal(readVersion(ctx.work), BASE_VERSION)
  assert.deepEqual(publishEntries(ctx.work), [OLD_TARBALL])
  assert.equal(readFileSync(join(ctx.work, 'publish', OLD_TARBALL), 'utf8'), 'old good tarball')
  assert.equal(calls(ctx).length, 1)
})

test('build-package rejects bad tarballs without installing them and rolls back the version', (t) => {
  const scenarios = [
    { label: 'missing-entry', control: { pack: 'ok', entries: REQUIRED.filter(entry => entry !== 'LICENSES/MIT.txt') }, expected: 'tarball is missing required entries' },
    { label: 'forbidden-entry', control: { pack: 'ok', entries: REQUIRED.concat('scripts/pack.mjs') }, expected: 'tarball contains forbidden entries' },
    { label: 'no-tarball', control: { pack: 'no-tarball', entries: REQUIRED }, expected: 'expected tarball not found' },
    { label: 'no-report', control: { pack: 'missing-report', entries: REQUIRED }, expected: 'npm pack produced no report' },
  ]
  for (const scenario of scenarios) {
    const ctx = makeWork(t, scenario.label)
    seedOldTarball(ctx.work, BASE_VERSION, 'old good tarball')
    configure(ctx, scenario.control)
    const res = runScript(ctx, 'build-package.mjs', ['--version', '9.9.9'])
    assert.equal(res.status, 1, scenario.label + ' stderr=' + res.stderr)
    assert.ok(res.stderr.includes(scenario.expected), scenario.label + ' stderr=' + res.stderr)
    assert.equal(readVersion(ctx.work), BASE_VERSION, scenario.label + ' version')
    assert.deepEqual(publishEntries(ctx.work), [OLD_TARBALL], scenario.label + ' publish leftovers')
    assert.equal(readFileSync(join(ctx.work, 'publish', OLD_TARBALL), 'utf8'), 'old good tarball')
  }
})

test('build-package installs the validated tarball, replaces a same-name target and then removes stale ones', (t) => {
  const ctx = makeWork(t, 'success')
  seedOldTarball(ctx.work, BASE_VERSION, 'old ' + BASE_VERSION)
  writeFileSync(join(ctx.work, 'publish', 'dsh-octavia-9.9.9.tgz'), 'stale same-name', 'utf8')
  writeFileSync(join(ctx.work, 'dsh-octavia-0.2.0.tgz'), 'root stale', 'utf8')
  configure(ctx, { pack: 'ok', entries: REQUIRED, marker: 'run-1' })
  const res = runScript(ctx, 'build-package.mjs', ['--version', '9.9.9'])
  assert.equal(res.status, 0, res.stderr)
  assert.equal(readVersion(ctx.work), '9.9.9')
  assert.deepEqual(publishEntries(ctx.work), ['dsh-octavia-9.9.9.tgz'])
  assert.equal(readFileSync(join(ctx.work, 'publish', 'dsh-octavia-9.9.9.tgz'), 'utf8'), 'fake tarball 9.9.9 run-1')
  assert.equal(existsSync(join(ctx.work, 'dsh-octavia-0.2.0.tgz')), false)
  assert.deepEqual(calls(ctx).map(line => line.split(' | ')[0]), ['pack'])
})

test('build-package --publish publishes the installed tarball with tag and registry', (t) => {
  const ctx = makeWork(t, 'publish-ok')
  seedOldTarball(ctx.work, BASE_VERSION, 'old ' + BASE_VERSION)
  configure(ctx, { pack: 'ok', publish: 'ok', entries: REQUIRED, marker: 'pub' })
  const res = runScript(ctx, 'build-package.mjs', ['--version', '9.9.9', '--publish', '--tag', 'next', '--registry', 'https://example.invalid'])
  assert.equal(res.status, 0, res.stderr)
  assert.equal(readVersion(ctx.work), '9.9.9')
  assert.deepEqual(publishEntries(ctx.work), ['dsh-octavia-9.9.9.tgz'])
  const log = calls(ctx)
  assert.equal(log.length, 2)
  assert.equal(log[0].split(' | ')[0], 'pack')
  assert.ok(log[1].startsWith('publish | '), log[1])
  assert.ok(log[1].includes('dsh-octavia-9.9.9.tgz'), log[1])
  assert.ok(log[1].includes('--tag | next'), log[1])
  assert.ok(log[1].includes('--registry | https://example.invalid'), log[1])
  assert.equal(existsSync(join(ctx.work, 'publish', 'dsh-octavia-9.9.9.tgz')), true)
})

test('build-package restores the old state when npm publish fails', (t) => {
  const ctx = makeWork(t, 'publish-fail')
  seedOldTarball(ctx.work, BASE_VERSION, 'old good tarball')
  configure(ctx, { pack: 'ok', publish: 'fail', entries: REQUIRED, marker: 'pub' })
  const res = runScript(ctx, 'build-package.mjs', ['--version', '9.9.9', '--publish'])
  assert.equal(res.status, 1)
  assert.ok(res.stderr.includes('npm publish failed (exit code 9)'), res.stderr)
  assert.equal(readVersion(ctx.work), BASE_VERSION)
  assert.deepEqual(publishEntries(ctx.work), [OLD_TARBALL])
  assert.equal(readFileSync(join(ctx.work, 'publish', OLD_TARBALL), 'utf8'), 'old good tarball')
  assert.equal(calls(ctx).length, 2)
})

test('build-package --publish keeps the new version and tarball when stale cleanup fails', (t) => {
  const ctx = makeWork(t, 'publish-cleanup-dir')
  const staleDir = seedStaleDirectory(ctx.work, BASE_VERSION, 'keep me')
  configure(ctx, { pack: 'ok', publish: 'ok', entries: REQUIRED, marker: 'pub' })
  const res = runScript(ctx, 'build-package.mjs', ['--version', '9.9.9', '--publish'])
  assert.equal(res.status, 0, res.stderr)
  assert.equal(readVersion(ctx.work), '9.9.9')
  assert.ok(!res.stdout.includes('restored package.json'), res.stdout)
  assert.ok(res.stdout.includes('[build-package] published'), res.stdout)
  const newTarball = join(ctx.work, 'publish', 'dsh-octavia-9.9.9.tgz')
  assert.equal(existsSync(newTarball), true)
  assert.equal(readFileSync(newTarball, 'utf8'), 'fake tarball 9.9.9 pub')
  const log = calls(ctx)
  assert.equal(log.length, 2)
  assert.equal(log[0].split(' | ')[0], 'pack')
  assert.ok(log[1].startsWith('publish | '), log[1])
  assert.ok(res.stderr.includes('[build-package] WARNING'), res.stderr)
  assert.ok(res.stderr.includes('stale tarball ' + join('publish', 'dsh-octavia-' + BASE_VERSION + '.tgz')), res.stderr)
  assert.ok(res.stderr.includes('is a directory'), res.stderr)
  assert.ok(res.stderr.includes('left in place'), res.stderr)
  assert.equal(statSync(staleDir).isDirectory(), true)
  assert.equal(readFileSync(join(staleDir, 'keep.txt'), 'utf8'), 'keep me')
  assert.deepEqual(publishEntries(ctx.work), ['dsh-octavia-' + BASE_VERSION + '.tgz', 'dsh-octavia-9.9.9.tgz'].sort())
})

test('H5: a blocked stale target fails before any older tarball is removed', (t) => {
  const ctx = makeWork(t, 'cleanup-precheck')
  mkdirSync(join(ctx.work, 'publish'), { recursive: true })
  const older = join(ctx.work, 'publish', 'dsh-octavia-0.0.1.tgz')
  writeFileSync(older, 'PRECIOUS OLD RELEASE', 'utf8')
  const staleDir = seedStaleDirectory(ctx.work, BASE_VERSION, 'keep me')
  configure(ctx, { pack: 'ok', entries: REQUIRED, marker: 'precheck' })
  const res = runScript(ctx, 'build-package.mjs', ['--version', '9.9.9'])
  assert.equal(res.status, 1)
  assert.equal(readVersion(ctx.work), BASE_VERSION)
  assert.ok(res.stdout.includes('restored package.json'), res.stdout)
  assert.ok(res.stderr.includes('stale tarball ' + join('publish', 'dsh-octavia-' + BASE_VERSION + '.tgz')), res.stderr)
  assert.ok(res.stderr.includes('is a directory'), res.stderr)
  assert.equal(existsSync(older), true, 'the older regular tarball survives the failed cleanup')
  assert.equal(statSync(staleDir).isDirectory(), true)
})

test('build-package rolls back and names the stray directory when stale cleanup fails without --publish', (t) => {
  const ctx = makeWork(t, 'cleanup-dir')
  const staleDir = seedStaleDirectory(ctx.work, BASE_VERSION, 'keep me')
  configure(ctx, { pack: 'ok', entries: REQUIRED, marker: 'run-1' })
  const res = runScript(ctx, 'build-package.mjs', ['--version', '9.9.9'])
  assert.equal(res.status, 1)
  assert.equal(readVersion(ctx.work), BASE_VERSION)
  assert.ok(res.stdout.includes('restored package.json'), res.stdout)
  assert.ok(res.stderr.includes('ERROR:'), res.stderr)
  assert.ok(res.stderr.includes('stale tarball ' + join('publish', 'dsh-octavia-' + BASE_VERSION + '.tgz')), res.stderr)
  assert.ok(res.stderr.includes('is a directory'), res.stderr)
  assert.ok(!res.stderr.includes('ERR_FS_EISDIR'), res.stderr)
  assert.ok(!res.stderr.includes('WARNING'), res.stderr)
  assert.equal(statSync(staleDir).isDirectory(), true)
  assert.equal(readFileSync(join(staleDir, 'keep.txt'), 'utf8'), 'keep me')
  assert.deepEqual(publishEntries(ctx.work), ['dsh-octavia-' + BASE_VERSION + '.tgz'])
  assert.deepEqual(calls(ctx).map(line => line.split(' | ')[0]), ['pack'])
})

test('pack.mjs bumps the patch version and forwards it to build-package', (t) => {
  const ctx = makeWork(t, 'pack-bump')
  seedOldTarball(ctx.work, BASE_VERSION)
  configure(ctx, { pack: 'ok', entries: REQUIRED, marker: 'bump' })
  const res = runScript(ctx, 'pack.mjs', [])
  assert.equal(res.status, 0, res.stderr)
  assert.ok(res.stdout.includes(BASE_VERSION + ' -> ' + PATCH_BUMP), res.stdout)
  assert.equal(readVersion(ctx.work), PATCH_BUMP)
  assert.deepEqual(publishEntries(ctx.work), [NEW_TARBALL])
  assert.deepEqual(calls(ctx).map(line => line.split(' | ')[0]), ['pack'])
})
