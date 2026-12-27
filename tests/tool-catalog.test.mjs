// SPDX-License-Identifier: LicenseRef-MITNC-1.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseToolsSdkSurface } from '../presets/octavia/tool-catalog.mjs'

test('parseToolsSdkSurface parses the legacy interface ToolArgsMap block', () => {
  const text = [
    'interface ToolArgsMap {',
    '  /** Reads a file. */',
    '  read: { path: string; offset?: number; limit?: number };',
    '  /** Runs a shell command. */',
    '  pwsh: { command: string; description: string; run_in_background?: boolean };',
    '  run_code: { code: string; description: string };',
    '  "web_search": { query: string };',
    '}',
  ].join('\n')
  const entries = parseToolsSdkSurface(text)
  assert.ok(Array.isArray(entries))
  assert.deepEqual(entries.map(entry => entry.name), ['read', 'pwsh', 'web_search'])
  const read = entries.find(entry => entry.name === 'read')
  assert.equal(read.description, 'Reads a file.')
  assert.deepEqual(read.parameters.required, ['path'])
  assert.deepEqual(read.parameters.properties.path, { type: 'string' })
  assert.deepEqual(read.parameters.properties.offset, { type: 'number' })
})

test('parseToolsSdkSurface parses per-tool Available run_code fences', () => {
  const text = [
    'type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };',
    'declare function inspect(...values: unknown[]): void;',
    '',
    'Available `run_code` tool `read`:',
    '',
    'Read a file from the workspace.',
    '',
    '```ts',
    'tools.read: (args: { path: string; offset?: number }) => Promise<{ text: string }>;',
    '```',
    '',
    'Available `run_code` tool `pwsh`:',
    '',
    'Run a shell command.',
    '',
    '```ts',
    'tools.pwsh: (args: { command: string; description: string; run_in_background?: boolean }) => Promise<{ text: string }>;',
    '```',
    '',
    'Available `run_code` tool `run_code`:',
    '',
    '```ts',
    'tools.run_code: (args: { code: string; description: string }) => Promise<unknown>;',
    '```',
  ].join('\n')
  const entries = parseToolsSdkSurface(text)
  assert.ok(Array.isArray(entries))
  assert.deepEqual(entries.map(entry => entry.name), ['read', 'pwsh'])
  const read = entries.find(entry => entry.name === 'read')
  assert.equal(read.description, 'Read a file from the workspace.')
  assert.deepEqual(read.parameters.required, ['path'])
  assert.deepEqual(read.parameters.properties.offset, { type: 'number' })
})

test('parseToolsSdkSurface parses nested object types and literal unions', () => {
  const text = [
    'interface ToolArgsMap {',
    '  glob: { pattern: string; mode?: "files" | "dirs"; options?: { root?: string; maxDepth: number } };',
    '}',
  ].join('\n')
  const entries = parseToolsSdkSurface(text)
  assert.ok(Array.isArray(entries))
  const glob = entries[0]
  assert.equal(glob.name, 'glob')
  assert.deepEqual(glob.parameters.properties.mode, { enum: ['files', 'dirs'] })
  assert.equal(glob.parameters.properties.options.type, 'object')
  assert.deepEqual(glob.parameters.properties.options.properties.maxDepth, { type: 'number' })
  assert.deepEqual(glob.parameters.properties.options.required, ['maxDepth'])
})

test('parseToolsSdkSurface returns [] for a preamble-only SDK fence and undefined otherwise', () => {
  const preambleOnly = [
    '```ts',
    'type JsonValue = null | boolean | number | string | JsonValue[];',
    'declare function inspect(...values: unknown[]): void;',
    '```',
  ].join('\n')
  assert.deepEqual(parseToolsSdkSurface(preambleOnly), [])
  assert.equal(parseToolsSdkSurface('not a surface'), undefined)
  assert.equal(parseToolsSdkSurface(undefined), undefined)
  assert.equal(parseToolsSdkSurface(42), undefined)
})

test('parseToolsSdkSections restores host-escaped descriptions and keeps backslash/backtick names', () => {
  const text = [
    'Available `run_code` tool `hash`:',
    '',
    '\\# Heading start',
    '```ts',
    'tools.hash: (args: { a: string }) => Promise<string>',
    '```',
    '',
    'Available `run_code` tool `fence`:',
    '',
    '\\```ts',
    '```ts',
    'tools.fence: (args: { b: string }) => Promise<string>',
    '```',
    '',
    'Available `run_code` tool `trail\\`:',
    '',
    'Trailing backslash name.',
    '```ts',
    'tools["trail\\\\"]: (args: { y?: string }) => Promise<string>',
    '```',
    '',
    'Available `run_code` tool `tick\\`name`:',
    '',
    'Backtick in name.',
    '```ts',
    'tools["tick`name"]: (args: { x?: string }) => Promise<string>',
    '```',
  ].join('\n')
  const entries = parseToolsSdkSurface(text)
  assert.deepEqual(entries.map(entry => entry.name), ['hash', 'fence', 'trail\\', 'tick`name'])
  assert.deepEqual(entries.map(entry => entry.description), ['# Heading start', '```ts', 'Trailing backslash name.', 'Backtick in name.'])
})
