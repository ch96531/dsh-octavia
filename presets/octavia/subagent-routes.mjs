/**
 * SPDX-License-Identifier: Apache-2.0
 * Adapted from dsh-liangshen (https://github.com/zhu1090093659/dsh-web, Apache-2.0); see NOTICE.
 * Enforce the host model-selection allowlist (the live `subagentModelSelection`
 * service) for explicit, inherited, and forked delegations. A missing service,
 * allowlist, or probe data fails open.
 */

export const name = 'octavia-subagent-routes'

/**
 * `tools` must be injected because the row reads its guard seam and definition
 * probe; an undeclared read fails the preset load.
 */
export const inject = ['tools']

export const DEFAULT_EXPLICIT_TOOLS = ['subagent']

/** `subagent_fork` exposes no route fields, so it is policed as inherit-only. */
export const DEFAULT_INHERIT_TOOLS = ['subagent_fork']

function asString(value) {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function asRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined
}

function normalizeRoutes(entries) {
  if (!Array.isArray(entries)) return undefined
  const routes = []
  for (const entry of entries) {
    const route = asRecord(entry)
    const provider = asString(route?.['provider'])
    const model = asString(route?.['model'])
    if (provider === undefined || model === undefined) return undefined
    routes.push({ provider, model })
  }
  return routes
}

/** The live service is authoritative; an absent or failing one fails open. */
export function liveServiceRoutes(service) {
  if (typeof service?.allowedRoutes !== 'function') {
    return { handled: false, routes: undefined }
  }
  let raw
  try {
    raw = service.allowedRoutes()
  } catch {
    return { handled: true, routes: undefined }
  }
  if (raw === undefined) return { handled: true, routes: undefined }
  return { handled: true, routes: normalizeRoutes(raw) }
}

export function liveServiceDefaultRoute(service) {
  if (typeof service?.defaultRoute !== 'function') return undefined
  let raw
  try {
    raw = service.defaultRoute()
  } catch {
    return undefined
  }
  const route = asRecord(raw)
  const provider = asString(route?.['provider'])
  const model = asString(route?.['model'])
  return provider !== undefined && model !== undefined ? { provider, model } : undefined
}

/**
 * Host parity: `agent.model.current()` is the recorded selection (`dsh-agent`
 * model-selection.ts `current()`), while `session.requestHeader()?.config` is
 * the PREVIOUS request header and can lag behind a model switch. Falls back to
 * the header, then the agent options, for hosts or fixtures without `current()`.
 */
export function inheritedRouteOf(agent) {
  let selection
  try {
    selection = typeof agent?.model?.current === 'function' ? agent.model.current() : undefined
  } catch {
    selection = undefined
  }
  const current = asRecord(selection)
  const currentProvider = asString(current?.['provider'])
  const currentModel = asString(current?.['model'])
  if (currentProvider !== undefined || currentModel !== undefined) {
    return {
      provider: currentProvider,
      model: currentModel,
      reasoningEffort: asString(current?.['reasoningEffort']),
    }
  }
  let header
  try {
    header = typeof agent?.session?.requestHeader === 'function' ? agent.session.requestHeader() : undefined
  } catch {
    header = undefined
  }
  const config = asRecord(header?.config)
  const provider = asString(config?.['provider'])
  const model = asString(config?.['model'])
  if (provider !== undefined || model !== undefined) {
    return { provider, model, reasoningEffort: asString(config?.['reasoningEffort']) }
  }
  return { provider: asString(agent?.options?.provider), model: asString(agent?.options?.model) }
}

export function routesInclude(routes, provider, model) {
  return (Array.isArray(routes) ? routes : [])
    .some(route => route.provider === provider && route.model === model)
}

export function authorizedRoutesText(routes) {
  const list = Array.isArray(routes) ? routes : []
  if (list.length === 0) return 'no route is authorized (the Host model-selection allowlist is empty)'
  return list.map(route => `"${route.provider}/${route.model}"`).join(', ')
}

export function namedRouteOf(args) {
  const record = asRecord(args) ?? {}
  return { provider: asString(record['provider']), model: asString(record['model']) }
}

/** J2: the host counts a lone reasoning_effort as an explicit request (model-selection.ts). */
export function hasEffortOnly(args) {
  const record = asRecord(args) ?? {}
  return asString(record['reasoning_effort']) !== undefined
    && asString(record['provider']) === undefined && asString(record['model']) === undefined
}

export function effortOnlyReason(toolName) {
  return `subagent model selection: the call to "${toolName}" passes only reasoning_effort; "reasoning_effort" requires both "provider" and "model" `
    + '(supply both or omit all three fields).'
}

export function delegationModeOf(toolName, explicitToolNames, inheritToolNames) {
  if ((Array.isArray(inheritToolNames) ? inheritToolNames : []).includes(toolName)) return 'inherit'
  if ((Array.isArray(explicitToolNames) ? explicitToolNames : DEFAULT_EXPLICIT_TOOLS).includes(toolName)) return 'explicit'
  return undefined
}

function definitionDeclaresRouteFields(definition) {
  const parameters = asRecord(definition?.parameters)
  if (parameters === undefined) return undefined
  const properties = asRecord(parameters['properties'])
  if (properties !== undefined) {
    return properties['provider'] !== undefined || properties['model'] !== undefined
  }
  return parameters['provider'] !== undefined || parameters['model'] !== undefined
}

/**
 * Probe route fields per call because HMR can remount a tool. Prefer the
 * execution definition, then current root lookup, then the legacy registry API.
 */
export function routeParameterProbe(tools, agent, toolName, executionDefinition) {
  if (executionDefinition !== undefined) {
    const fromExec = definitionDeclaresRouteFields(executionDefinition)
    if (fromExec !== undefined) return fromExec
  }
  if (typeof tools?.get === 'function') {
    try {
      const definition = tools.get(toolName, agent)
      const fromGet = definitionDeclaresRouteFields(definition)
      if (fromGet !== undefined) return fromGet
    } catch {
    }
  }
  if (typeof tools?.definitions !== 'function') return undefined
  let definitions
  try {
    definitions = tools.definitions(agent)
  } catch {
    return undefined
  }
  const definition = (Array.isArray(definitions) ? definitions : []).find(entry => entry?.name === toolName)
  return definitionDeclaresRouteFields(definition)
}

export function overrideReason(toolName, provider, model, allowed) {
  return `subagent model selection: "${toolName}" keeps its child on the calling agent's route and has no provider/model fields, `
    + `so the route "${provider}/${model}" cannot be selected through it. Use a delegation tool that exposes `
    + `provider and model and pass one of ${authorizedRoutesText(allowed)}.`
}

export function inheritedReason(toolName, inherited, allowed) {
  const route = inherited.provider === undefined || inherited.model === undefined
    ? 'the calling agent\'s route'
    : `"${inherited.provider}/${inherited.model}"`
  return `subagent model selection: "${toolName}" keeps its child on ${route}, which the Host model-selection allowlist `
    + `does not authorize, so it is unavailable for now. Its child cannot be re-routed, so either delegate through a `
    + `tool that exposes provider and model — passing one of ${authorizedRoutesText(allowed)} — or continue on an `
    + `authorized model, after which "${toolName}" works again.`
}

/** An unreadable inherited route is left to the harness rather than guessed. */
export function inheritedRouteDenial(agent, toolName, allowed) {
  const inherited = inheritedRouteOf(agent)
  if (inherited.provider !== undefined && inherited.model !== undefined
    && routesInclude(allowed, inherited.provider, inherited.model)) return undefined
  return inheritedReason(toolName, inherited, allowed)
}

export function defaultRouteDenialReason(toolName, defaultRoute, allowed) {
  return `subagent model selection: the call to "${toolName}" omits provider and model, so the child would use the configured default route `
    + `"${defaultRoute.provider}/${defaultRoute.model}", which is not on the Host model-selection allowlist. `
    + `Pass an authorized provider and model — ${authorizedRoutesText(allowed)} — with an optional reasoning_effort.`
}

/** A half pair names no selectable route; never blame an unstated parent or default route. */
export function missingPairReason(toolName, named, allowed) {
  const half = named.provider === undefined && named.model === undefined
    ? 'names no provider or model'
    : `names only ${named.provider === undefined ? 'model' : 'provider'}`
  return `subagent model selection: the call to "${toolName}" ${half}, so it does not name a complete route for the Host model-selection allowlist. `
    + `Pass an authorized provider and model together — ${authorizedRoutesText(allowed)} — with an optional reasoning_effort.`
}

export function unauthorizedReason(toolName, provider, model, allowed) {
  return `subagent model selection: the model this call to "${toolName}" selected ("${provider}/${model}") is not on the `
    + `Host model-selection allowlist. Pass an authorized provider and model — ${authorizedRoutesText(allowed)} — with an optional reasoning_effort.`
}

export function delegationDenialReason(input) {
  const {
    agent, toolName, args,
    modelSelection,
    getModelSelection,
    explicitToolNames = DEFAULT_EXPLICIT_TOOLS,
    inheritToolNames = DEFAULT_INHERIT_TOOLS,
    probe,
  } = input ?? {}
  const mode = delegationModeOf(toolName, explicitToolNames, inheritToolNames)
  if (mode === undefined) return undefined
  const liveService = typeof getModelSelection === 'function' ? getModelSelection() : modelSelection
  const live = liveServiceRoutes(liveService)
  // No live service (or an unreadable allowlist) keeps the harness's own behavior.
  const allowed = live.handled ? live.routes : undefined
  if (allowed === undefined) return undefined
  const named = namedRouteOf(args)
  const complete = named.provider !== undefined && named.model !== undefined
  if (mode === 'inherit') {
    if (complete) return overrideReason(toolName, named.provider, named.model, allowed)
    if (hasEffortOnly(args)) return effortOnlyReason(toolName)
    return inheritedRouteDenial(agent, toolName, allowed)
  }
  // A complete pair must still face the allowlist even when the scoped probe
  // cannot see route fields; otherwise a visible routed tool becomes impossible to call.
  const declares = probe?.(agent, toolName)
  if (declares === false) {
    if (!complete) return inheritedRouteDenial(agent, toolName, allowed)
  }
  if (!complete) {
    // J2: a lone reasoning_effort is the host's own argument error, not an
    // omitted route; report it as such instead of blaming the default route.
    if (hasEffortOnly(args)) return effortOnlyReason(toolName)
    // An omitted route uses the configured default child route when one exists;
    // without one, the host inherits the parent route and the allowlist checks it.
    if (named.provider === undefined && named.model === undefined) {
      const defaultRoute = liveServiceDefaultRoute(liveService)
      if (defaultRoute === undefined) return inheritedRouteDenial(agent, toolName, allowed)
      if (routesInclude(allowed, defaultRoute.provider, defaultRoute.model)) return undefined
      return defaultRouteDenialReason(toolName, defaultRoute, allowed)
    }
    // Half a pair selects no route; reject it without describing either fallback as unauthorized.
    return missingPairReason(toolName, named, allowed)
  }
  if (!routesInclude(allowed, named.provider, named.model)) {
    return unauthorizedReason(toolName, named.provider, named.model, allowed)
  }
  return undefined
}

export function installSubagentRoutes(ctx, config = {}) {
  const tools = ctx?.tools
  if (typeof tools?.guard !== 'function') return undefined
  const explicitToolNames = Array.isArray(config.explicitTools) ? config.explicitTools : DEFAULT_EXPLICIT_TOOLS
  const inheritToolNames = Array.isArray(config.inheritTools) ? config.inheritTools : DEFAULT_INHERIT_TOOLS
  // Resolve the live service lazily: capturing it once at install time made a
  // plugin installed before `subagentModelSelection` mounted fail open forever.
  // When the service is still absent at call time the guard stays fail-open,
  // matching the host's own delegation behavior, and warns once.
  const getModelSelection = typeof ctx?.get === 'function' ? () => ctx.get('subagentModelSelection') : undefined
  let warnedAbsent = false
  const warnServiceAbsent = () => {
    if (warnedAbsent) return
    warnedAbsent = true
    try {
      ctx?.logger?.warn?.(`${name}: delegation tools are called while the subagentModelSelection service is absent — the route guard stays fail-open`)
    } catch {
    }
  }
  return tools.guard((execution) => {
    const reason = delegationDenialReason({
      agent: execution?.agent,
      toolName: execution?.name,
      args: execution?.arguments,
      getModelSelection,
      explicitToolNames,
      inheritToolNames,
      probe: (agent, toolName) => routeParameterProbe(tools, agent, toolName, execution?.definition),
    })
    if (delegationModeOf(execution?.name, explicitToolNames, inheritToolNames) !== undefined) {
      let service
      try {
        service = typeof getModelSelection === 'function' ? getModelSelection() : undefined
      } catch {
        service = undefined
      }
      if (service === undefined || asRecord(service) === undefined) warnServiceAbsent()
    }
    return reason
  })
}

export function apply(ctx, config = {}) {
  if (config.enabled === false) return
  ctx.effect(() => {
    const dispose = installSubagentRoutes(ctx, config)
    // A host without the guard seam keeps the harness's delegation behavior.
    return dispose ?? (() => undefined)
  }, 'octavia: subagent route guard')
}
