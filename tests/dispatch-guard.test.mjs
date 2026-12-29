// SPDX-License-Identifier: LicenseRef-MITNC-1.0
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_PLAN_READONLY_TOOLS,
  dispatchDenialReason,
  hasRunningChildSubagent,
  isDelegatedCaller,
  isPureSleepCommand,
  planModeEffectiveActive,
} from '../presets/octavia/dispatch-guard.mjs'

const agent = { id: 'agent-1' }
const delegatedAgent = { id: 'child-1', session: { header: { origin: 'subagent' } } }

/** Build a ctx whose planMode service answers with the given state. */
function planModeCtx(state) {
  return {
    get(service) {
      if (service === 'planMode') return { get() { return state } }
      return undefined
    },
  }
}

const activeCtx = planModeCtx({ active: true })
const inactiveCtx = planModeCtx({ active: false })

/** Run the guard against the active-plan ctx by default. */
function deny(input) {
  return dispatchDenialReason({ agent, args: {}, ctx: activeCtx, ...input })
}

test('plan mode active denies write, edit and other mutating tools with PLAN_APPROVAL_REQUIRED', () => {
  for (const toolName of ['write', 'edit', 'bash', 'subagent']) {
    const reason = deny({ toolName })
    assert.ok(typeof reason === 'string' && reason.startsWith('PLAN_APPROVAL_REQUIRED'), toolName + ': ' + reason)
    assert.ok(reason.includes(toolName))
  }
})

test('plan mode active allows read, grep and run_code', () => {
  for (const toolName of ['read', 'grep', 'run_code']) {
    assert.equal(deny({ toolName }), undefined, toolName)
  }
})

test('plan mode active allows read-only host tools and denies unknown ones by default', () => {
  for (const toolName of ['list_subagent_models', 'get_goal', 'job_list', 'job_output', 'team_task_list', 'team_task_get', 'schedule_list', 'schedule_view', 'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource', 'cordis_inspect', 'fact_register', 'ask_user_question', 'exit_plan_mode']) {
    assert.ok(DEFAULT_PLAN_READONLY_TOOLS.includes(toolName), toolName)
    assert.equal(deny({ toolName }), undefined, toolName)
  }
  for (const toolName of ['cache_warmup_result', 'dispatch_ledger', 'create_goal', 'update_goal']) {
    assert.equal(DEFAULT_PLAN_READONLY_TOOLS.includes(toolName), false, toolName)
    const reason = deny({ toolName })
    assert.ok(typeof reason === 'string' && reason.startsWith('PLAN_APPROVAL_REQUIRED'), toolName + ': ' + reason)
  }
})

test('str_replace_editor passes only with command view while plan mode is active', () => {
  assert.equal(deny({ toolName: 'str_replace_editor', args: { command: 'view' } }), undefined)
  const reason = deny({ toolName: 'str_replace_editor', args: { command: 'str_replace' } })
  assert.ok(typeof reason === 'string' && reason.startsWith('PLAN_APPROVAL_REQUIRED'))
  const empty = deny({ toolName: 'str_replace_editor', args: {} })
  assert.ok(typeof empty === 'string' && empty.startsWith('PLAN_APPROVAL_REQUIRED'))
})

test('plan mode inactive allows write', () => {
  assert.equal(dispatchDenialReason({ agent, toolName: 'write', args: {}, ctx: inactiveCtx }), undefined)
})

test('unreadable planMode ctx fails open and allows write', () => {
  const brokenCtx = {
    get(service) {
      if (service === 'planMode') throw new Error('host service unavailable')
      return undefined
    },
  }
  assert.equal(planModeEffectiveActive(agent, brokenCtx), undefined)
  assert.equal(dispatchDenialReason({ agent, toolName: 'write', args: {}, ctx: brokenCtx }), undefined)
})

test('planModeEffectiveActive reads preset service, agent.ctx, then ctx.get; pending beats active per source', () => {
  const presetCtx = {
    get(service) {
      if (service === 'agentPresets') return { serviceFor() { return { get() { return { pending: false, active: true } } } } }
      if (service === 'planMode') return { get() { return { active: true } } }
      return undefined
    },
  }
  assert.equal(planModeEffectiveActive(agent, presetCtx), false)
  const agentCtxAgent = { id: 'a2', ctx: { get(service) { return service === 'planMode' ? { get() { return { active: true } } } : undefined } } }
  assert.equal(planModeEffectiveActive(agentCtxAgent, inactiveCtx), true)
  assert.equal(planModeEffectiveActive(agent, { get() { return undefined } }), undefined)
})

test('delegated caller cannot invoke coordinator-only tools', () => {
  const reason = dispatchDenialReason({ agent: delegatedAgent, toolName: 'ask_user_question', args: {}, ctx: {} })
  assert.ok(typeof reason === 'string' && reason.startsWith('DELEGATED_CALLER'))
  assert.ok(reason.includes('ask_user_question'))
  assert.equal(dispatchDenialReason({ agent, toolName: 'ask_user_question', args: {}, ctx: {} }), undefined)
})

test('isDelegatedCaller honors subagent origin header and live roots', () => {
  assert.equal(isDelegatedCaller(delegatedAgent, {}), true)
  assert.equal(isDelegatedCaller(agent, { get(service) { return service === 'agents' ? { roots: () => [agent] } : undefined } }), false)
  assert.equal(isDelegatedCaller(agent, { get(service) { return service === 'agents' ? { roots: () => [{ id: 'root' }] } : undefined } }), true)
  assert.equal(isDelegatedCaller(undefined, undefined), false)
})

test('pure foreground sleep with running children is denied; background sleep is allowed', () => {
  assert.equal(isPureSleepCommand('sleep 5'), true)
  assert.equal(isPureSleepCommand('sleep 5 && echo done'), true)
  assert.equal(isPureSleepCommand('sleep 5; ls'), false)
  assert.equal(isPureSleepCommand('echo done'), false)
  assert.equal(isPureSleepCommand(''), false)
  const hasRunningChildren = () => true
  const sleep = dispatchDenialReason({ agent, toolName: 'bash', args: { command: 'sleep 5' }, ctx: {}, hasRunningChildren })
  assert.ok(typeof sleep === 'string' && sleep.startsWith('ACTIVE_CHILD_SLEEP_FORBIDDEN'))
  assert.equal(dispatchDenialReason({ agent, toolName: 'bash', args: { command: 'sleep 5', run_in_background: true }, ctx: {}, hasRunningChildren }), undefined)
  assert.equal(dispatchDenialReason({ agent, toolName: 'bash', args: { command: 'echo hi' }, ctx: {}, hasRunningChildren }), undefined)
})

test('isPureSleepCommand sees through pipelines, logical operators and harmless sinks', () => {
  assert.equal(isPureSleepCommand('sleep 30 | Out-Null'), true)
  assert.equal(isPureSleepCommand('sleep 30 | cat | more'), true)
  assert.equal(isPureSleepCommand('sleep 30 > $null'), true)
  assert.equal(isPureSleepCommand('ls > $null'), false)
  assert.equal(isPureSleepCommand('sleep 30 > $null 2>&1'), true)
  assert.equal(isPureSleepCommand('sleep 30 2>&1 | Out-Null'), true)
  assert.equal(isPureSleepCommand('sleep 30 | Out-Null | true'), true)
  assert.equal(isPureSleepCommand('sleep 30 | tee out.txt'), false)
  assert.equal(isPureSleepCommand('sleep 30 || true'), true)
  assert.equal(isPureSleepCommand('sleep 30 || Start-Sleep -Seconds 2'), true)
  assert.equal(isPureSleepCommand('sleep 30 || ls'), false)
  assert.equal(isPureSleepCommand('sleep 30 && Write-Output ok'), true)
  assert.equal(isPureSleepCommand('sleep 30; Start-Sleep -Milliseconds 500 | Out-Null'), true)
  assert.equal(isPureSleepCommand('sleep 30\nWrite-Host done'), true)
  assert.equal(isPureSleepCommand('sleep 30 | Out-Null; ls'), false)
  assert.equal(isPureSleepCommand('Out-Null'), false)
  assert.equal(isPureSleepCommand('sleep 30 &'), false)
  assert.equal(isPureSleepCommand('timeout /t 5 | Out-Null'), true)
  assert.equal(isPureSleepCommand('ping -n 3 localhost | Out-Null'), true)
  assert.equal(isPureSleepCommand(undefined), false)
})

test('wait with running children denies pipelines and operator forms; real work and background pass', () => {
  const hasRunningChildren = () => true
  const decide = (command, extra = {}) => dispatchDenialReason({
    agent, toolName: 'bash', args: { command }, ctx: {}, hasRunningChildren, ...extra,
  })
  for (const command of ['sleep 30', 'sleep 30 | Out-Null', 'sleep 30 || true', 'sleep 30 && echo ok', 'sleep 30 2>&1 | Out-Null']) {
    const reason = decide(command)
    assert.ok(typeof reason === 'string' && reason.startsWith('ACTIVE_CHILD_SLEEP_FORBIDDEN'), command + ': ' + reason)
  }
  assert.equal(decide('sleep 30 | tee out.txt'), undefined)
  assert.equal(decide('sleep 30 &'), undefined)
  // Without running children every wait is allowed.
  for (const command of ['sleep 30', 'sleep 30 | Out-Null', 'sleep 30 || true', 'sleep 30 && echo ok']) {
    assert.equal(decide(command, { hasRunningChildren: () => false }), undefined, command)
  }
})

test('hasRunningChildSubagent uses agents.list for running children and fails open on errors', () => {
  const runningCtx = { get(service) {
    if (service === 'agents') return { list: () => [{ status: 'running', parent: 'agent-1' }] }
    if (service === 'subagents') return { list: () => { throw new Error('SubagentRuntime has no list()') } }
    return undefined
  } }
  assert.equal(hasRunningChildSubagent(agent, runningCtx), true)
  assert.equal(hasRunningChildSubagent(agent, { hasRunningChildren: () => { throw new Error('unreadable') } }), false)
  assert.equal(hasRunningChildSubagent(agent, {}), false)
})

test('non-string toolName is ignored by the guard', () => {
  assert.equal(dispatchDenialReason({ agent, toolName: undefined, args: {}, ctx: activeCtx }), undefined)
})
