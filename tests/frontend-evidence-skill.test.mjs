// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * The bundled frontend-evidence skill: the shipped SKILL.md parses into a
 * valid runtime-skill registration, and the preset row registers exactly
 * that object with the host skill registry.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, frontendEvidenceRegistration, parseSkillDocument, SKILL_FILE } from '../presets/octavia/frontend-evidence-skill.mjs'

const DOC = readFileSync(SKILL_FILE, 'utf8')

test('the bundled skill file carries valid frontmatter and the three red lines', () => {
  const parsed = parseSkillDocument(DOC)
  assert.ok(parsed, 'SKILL.md has frontmatter')
  assert.equal(parsed.metadata.name, 'frontend-evidence')
  assert.ok(parsed.metadata.description.length > 0)
  assert.ok(typeof parsed.metadata.whenToUse === 'string' && parsed.metadata.whenToUse.length > 0)
  for (const marker of ['视觉未验证', '环境红不算复现', 'field 优先于 lab', '运行时证据', '状态矩阵', 'Core Web Vitals', '范围锁']) {
    assert.ok(parsed.content.includes(marker), marker)
  }
})

test('frontendEvidenceRegistration builds a model-invocable runtime registration', () => {
  const parsed = parseSkillDocument(DOC)
  const registration = frontendEvidenceRegistration(DOC)
  assert.equal(registration.name, 'frontend-evidence')
  assert.equal(registration.source, 'bundled')
  assert.equal(registration.path, SKILL_FILE)
  assert.deepEqual(registration.invocation, { modelInvocable: true, userInvocable: true })
  assert.equal(registration.whenToUse, parsed.metadata.whenToUse)
  assert.ok(registration.content.startsWith('# 前端四层证据协议'))
  assert.equal(registration.content.includes('---'), false, 'frontmatter is stripped from the body')
})

test('parseSkillDocument accepts only a real fence line, not a --- prefix', () => {
  const ok = parseSkillDocument('---\nname: x\ndescription: y\n---\n\nbody\n')
  assert.deepEqual(ok, { metadata: { name: 'x', description: 'y' }, content: 'body\n' })
  const crlf = parseSkillDocument('---\r\nname: x\r\n---\r\nbody')
  assert.deepEqual(crlf, { metadata: { name: 'x' }, content: 'body' })
  assert.equal(parseSkillDocument('---not-a-fence\nname: x\n---\nbody'), undefined)
  assert.equal(parseSkillDocument('---\nname: x\n---nope\nbody'), undefined)
  assert.equal(parseSkillDocument('---\nname: x'), undefined)
  assert.equal(parseSkillDocument(''), undefined)
})

test('a skill file without frontmatter or name fails the mount loudly', () => {
  assert.throws(() => frontendEvidenceRegistration('no frontmatter'), /frontmatter/)
  assert.throws(() => frontendEvidenceRegistration('---\nonly: text\n---\nbody'), /name/)
})

/** Minimal ctx exposing the parts apply() touches: `ctx.effect` and `ctx.skills.register`. */
function makeCtx() {
  const registered = []
  const effects = []
  const ctx = {
    skills: { register(skill) { registered.push(skill); return () => {} } },
    effect(fact, label) {
      const dispose = fact()
      effects.push({ label, dispose })
      return dispose
    },
  }
  return { ctx, registered, effects }
}

test('apply registers the shipped document with the skills service through ctx.effect', () => {
  const { ctx, registered, effects } = makeCtx()
  apply(ctx)
  assert.equal(effects.length, 1, 'registration runs inside a ctx.effect')
  assert.ok(effects[0].label.startsWith('octavia:'), effects[0].label)
  assert.equal(typeof effects[0].dispose, 'function')
  assert.equal(registered.length, 1)
  assert.equal(registered[0].name, 'frontend-evidence')
})

test('apply with enabled:false registers nothing', () => {
  const { ctx, registered, effects } = makeCtx()
  apply(ctx, { enabled: false })
  assert.equal(registered.length, 0)
  assert.equal(effects.length, 0)
})
