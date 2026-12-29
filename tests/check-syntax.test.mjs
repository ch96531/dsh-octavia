// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * H8: the syntax gate must cover nested sources the same way `files` ships
 * them (lib subdirectories, presets subdirectories), not just each group's
 * top level.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const repo = resolve(import.meta.dirname, '..')
const SCRIPT = readFileSync(join(repo, 'scripts/check-syntax.mjs'), 'utf8')

function makeTree(t, scriptText) {
  const work = mkdtempSync(join(tmpdir(), 'octavia-check-syntax-'))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  mkdirSync(join(work, 'scripts'), { recursive: true })
  mkdirSync(join(work, 'lib', 'nested'), { recursive: true })
  writeFileSync(join(work, 'scripts', 'check-syntax.mjs'), scriptText, 'utf8')
  writeFileSync(join(work, 'lib', 'a.js'), 'export const ok = 1\n', 'utf8')
  writeFileSync(join(work, 'lib', 'nested', 'bad.js'), 'function ( {', 'utf8')
  return work
}

test('H8: check-syntax reports a syntax error in a nested lib file', (t) => {
  const work = makeTree(t, SCRIPT)
  const res = spawnSync(process.execPath, [join(work, 'scripts', 'check-syntax.mjs')], { encoding: 'utf8' })
  assert.equal(res.status, 1, 'stdout=' + res.stdout + ' stderr=' + res.stderr)
  assert.ok(res.stderr.includes(join('lib', 'nested', 'bad.js')), res.stderr)
  assert.ok(res.stderr.includes('1 of 3 files failed'), res.stderr)
})
