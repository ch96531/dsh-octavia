/**
 * SPDX-License-Identifier: Apache-2.0
 * Adapted from dsh-liangshen (https://github.com/zhu1090093659/dsh-web, Apache-2.0); see NOTICE.
 * Facts are durable anchors, not sources of truth: replay successful calls
 * from both wire shapes, and let the model revoke stale entries by tag.
 */

import { failedCallIdsOf } from './paging.mjs'

export const name = 'octavia-fact-ledger'

export const inject = ['tools']

export const FACT_LEDGER_TOOL = 'fact_register'

export const MAX_FACT_CHARS = 160

export const MAX_TAG_CHARS = 40

export const MAX_FACTS = 12

/** Collapse every whitespace run (newlines and tabs included) to one space. */
function normalizeSingleLine(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

/** Facts and revoked text share one single-line, bounded normalization. */
function normalizeFactText(value) {
  return normalizeSingleLine(value).slice(0, MAX_FACT_CHARS)
}

/** Tags are single-line, bracket-free, and bounded; an empty tag is absent. */
function normalizeTag(value) {
  if (typeof value !== 'string') return undefined
  const tag = normalizeSingleLine(value.replace(/[[\]]/g, '')).slice(0, MAX_TAG_CHARS).trim()
  return tag === '' ? undefined : tag
}

/**
 * Read native `tool/call` and settled `tool/ptc-dispatch` records. Failed
 * dispatches contribute nothing; dispatch-start records are not settled, and
 * a native call whose settled result failed is skipped by its call id.
 */
function factRegisterCall(event, failedCallIds) {
  if (event?.type === 'tool/ptc-dispatch') {
    const dispatch = event.data
    if (dispatch?.name !== FACT_LEDGER_TOOL || dispatch?.isError === true) return undefined
    return dispatch
  }
  if (event?.type !== 'tool/call' || event.data?.name !== FACT_LEDGER_TOOL) return undefined
  const callId = event.data?.callId
  if (failedCallIds instanceof Set && callId !== undefined && failedCallIds.has(String(callId))) return undefined
  return event.data
}

export function applyFactLedgerEvent(facts, event, failedCallIds) {
  const register = Array.isArray(facts) ? facts : []
  const data = factRegisterCall(event, failedCallIds)
  if (data === undefined) return register
  let args = data.arguments
  if (typeof args === 'string') {
    try { args = JSON.parse(args) } catch { args = undefined }
  }
  if (args === undefined || args === null) return register
  const revoked = normalizeSingleLine(args.revoke)
  if (revoked !== '') {
    const revokedTag = normalizeTag(revoked)
    const revokedText = normalizeFactText(revoked)
    for (let index = register.length - 1; index >= 0; index -= 1) {
      const entry = register[index]
      if ((revokedTag !== undefined && entry.tag === revokedTag) || entry.text === revokedText) register.splice(index, 1)
    }
    return register
  }
  const text = normalizeFactText(args.fact)
  if (text === '') return register
  if (register.some(entry => entry.text === text)) return register
  const tag = normalizeTag(args.tag)
  register.push({ text, tag })
  if (register.length > MAX_FACTS) register.splice(0, register.length - MAX_FACTS)
  return register
}

export function foldFactLedger(events) {
  const list = Array.isArray(events) ? events : []
  const failedCallIds = failedCallIdsOf(list)
  const facts = []
  for (const event of list) applyFactLedgerEvent(facts, event, failedCallIds)
  return facts
}

export function renderLedgerField(facts) {
  if (!Array.isArray(facts) || facts.length === 0) return undefined
  const rendered = facts.map(entry => entry.tag === undefined ? entry.text : `${entry.text} [${entry.tag}]`)
  return `key facts: ${rendered.join(' ; ')}`
}

export function apply(ctx) {
  // J-d: register through ctx.effect so the host owns the disposer.
  const register = () => {
    const dispose = ctx.tools.register({
    name: FACT_LEDGER_TOOL,
    // This log-only tool stays callable inside remote SSH execution hosts.
    host: 'independent',
    description: [
      'Pin one key fact into this session\'s working context (projected beside the newest message every step). Use for facts a long session must not lose: a hard user constraint, a confirmed architecture decision, a path that already failed.',
      `One short line (<= ${MAX_FACT_CHARS} chars); optional tag (<= ${MAX_TAG_CHARS} chars); at most ${MAX_FACTS} pinned, oldest dropped. Same text again = no-op; pass the revoke field with a fact tag (or its exact text) to unpin everything under it.`,
      'Pin sparingly: the register rides the guaranteed-attention window; flooding it dilutes the rest.',
      'A pin is an anchor, not current state: it is republished verbatim, so a stale fact reads as fresh. If its subject moved, re-read before planning on it; once settled, revoke it.',
    ].join('\n'),
    parameters: {
      type: 'object',
      properties: {
        fact: {
          type: 'string',
          description: `The single-line fact to pin (<= ${MAX_FACT_CHARS} chars, e.g. "User requires TypeScript strict mode, no any"); whitespace collapses to single spaces. Omit when revoking.`,
        },
        tag: {
          type: 'string',
          description: `Optional short topic tag (<= ${MAX_TAG_CHARS} chars, e.g. "constraints", "auth-decision"); whitespace collapses and square brackets are stripped. Use it to revoke later.`,
        },
        revoke: {
          type: 'string',
          description: 'Unpin every fact under this tag (or matching exact text); whitespace collapses before matching. When set, fact is ignored.',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string' },
        },
        required: ['text'],
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    /**
     * The handler only validates and reports; durable event replay makes
     * overlapping registrations safe.
     */
    isConcurrencySafe: () => true,
    async execute(args) {
      const revoked = normalizeSingleLine(args?.revoke)
      if (revoked !== '') {
        return { text: `Revocation recorded for "${revoked}": every pinned fact under that tag (or matching that text) is dropped from the next step's working context.` }
      }
      const text = normalizeFactText(args?.fact)
      if (text === '') {
        throw new Error('fact_register requires either a non-empty `fact` to pin or a non-empty `revoke` tag/text to unpin')
      }
      const tag = normalizeTag(args?.tag)
      const tagged = tag === undefined ? '' : ` under tag "${tag}"`
      return { text: `Pinned${tagged}: "${text}". It rides the working-context line from the next step on.` }
    },
    })
    return typeof dispose === 'function' ? dispose : () => undefined
  }
  if (typeof ctx.effect === 'function') ctx.effect(register, 'octavia: fact_ledger registration')
  else register()
}
