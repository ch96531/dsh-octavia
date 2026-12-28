/**
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 *
 * Bundled frontend-evidence skill: registers the four-layer frontend evidence
 * protocol (runtime evidence -> state & visual coverage -> framework standards
 * -> scope lock) into the host skill registry's preset layer, so octavia
 * sessions see it in the model catalog and load the markdown body on demand.
 * The skill file is the single source: name, description and whenToUse come
 * from its YAML frontmatter, the body from everything after it.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const name = 'octavia-frontend-evidence-skill'

export const inject = ['skills']

export const SKILL_FILE = fileURLToPath(new URL('./skills/frontend-evidence/SKILL.md', import.meta.url))

/**
 * Split a leading `---` frontmatter block from the markdown body.
 * Returns undefined when the file does not start with a frontmatter block.
 */
export function parseSkillDocument(text) {
  if (typeof text !== 'string') return undefined
  // The opening fence must be a line of its own: `---` followed by a newline.
  const open = /^---\r?\n/.exec(text)
  if (open === null) return undefined
  const rest = text.slice(open[0].length)
  const close = /\r?\n---(?:\r?\n|$)/.exec(rest)
  if (close === null) return undefined
  const metadata = {}
  for (const line of rest.slice(0, close.index).split(/\r?\n/)) {
    const match = /^([a-zA-Z][a-zA-Z0-9-]*):\s*(.*)$/.exec(line)
    if (match !== null && match[2] !== '') metadata[match[1]] = match[2].trim()
  }
  return { metadata, content: rest.slice(close.index + close[0].length).replace(/^(?:\r?\n)+/, '') }
}

/**
 * Build the runtime-skill registration from the bundled SKILL.md.
 * Throws when the file is missing frontmatter or the required fields, so a
 * broken skill file fails the mount loudly instead of silently vanishing.
 */
export function frontendEvidenceRegistration(text) {
  const parsed = parseSkillDocument(text)
  if (parsed === undefined) throw new Error('frontend-evidence SKILL.md is missing its frontmatter block')
  const name = parsed.metadata.name
  const description = parsed.metadata.description
  if (typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    throw new Error('frontend-evidence SKILL.md frontmatter has no kebab-case name')
  }
  if (typeof description !== 'string' || description === '') {
    throw new Error('frontend-evidence SKILL.md frontmatter has no description')
  }
  const registration = {
    name,
    description,
    content: parsed.content,
    source: 'bundled',
    path: SKILL_FILE,
    invocation: { modelInvocable: true, userInvocable: true },
  }
  if (typeof parsed.metadata.whenToUse === 'string') registration.whenToUse = parsed.metadata.whenToUse
  return registration
}

export function apply(ctx, config = {}) {
  if (config?.enabled === false) return
  ctx.effect(() => {
    const registration = frontendEvidenceRegistration(readFileSync(SKILL_FILE, 'utf8'))
    return ctx.skills.register(registration)
  }, 'octavia: frontend-evidence skill registration')
}
