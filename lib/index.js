// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-MITNC-1.0
// Bundled from dsh-liangshen src (Apache-2.0, https://github.com/zhu1090093659/dsh-web)
// with octavia-specific edits and the mount-once helper original to this package
// (LicenseRef-MITNC-1.0). See NOTICE for the component split.
import { fileURLToPath } from "node:url";
import z from "@deepseek-ai/schemastery";
import { readPresetDefinition } from "./yaml-subset.js";
//#region src/composition.ts
/** J-b: degrade entry-by-entry and warn instead of silently dropping the whole list. */
function parsePagedToolPatterns(text, warn = () => {}) {
	if (text === void 0) return void 0;
	const entries = text.split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
	if (entries.length === 0) return void 0;
	const valid = [];
	for (const entry of entries) {
		if (/^[^*]+\*$/.test(entry)) valid.push(entry);
		else warn(`ignoring invalid pagedToolPatterns entry "${entry}" (expected "prefix*")`);
	}
	return valid.length === 0 ? void 0 : valid;
}
/**
* `presentation` also selects the PTC executor row; native mode disables it so
* the assembled roster remains the only surface.
*/
function overrideTargets(overrides, warn = () => {}) {
	const paged = parsePagedToolPatterns(overrides.pagedToolPatterns, warn);
	const pagedPatch = () => paged === void 0 ? {} : { pagedToolPatterns: [...paged] };
	const idlePatch = () => overrides.idleReclaimSteps === void 0 ? {} : { idleReclaimSteps: overrides.idleReclaimSteps };
	return [
		["tool-catalog", {
			...overrides.presentation === void 0 ? {} : { presentation: overrides.presentation },
			...pagedPatch(),
			...idlePatch()
		}],
		["tool-activate", {
			...pagedPatch(),
			...idlePatch()
		}],
		["working-context", {
			...pagedPatch(),
			...idlePatch()
		}],
		["minimal-prompt", { ...overrides.dispatcher === void 0 ? {} : { dispatcher: overrides.dispatcher } }]
	];
}
/**
 * Touch only existing rows. Values come from the resolved plugin config (which
 * includes the schema defaults), so these overrides replace the shipped yml
 * values for the keys they name; keep DEFAULT_CONFIG and the shipped rows in
 * sync when changing either side.
 */
function applyPresetOverrides(rows, overrides, warn = () => {}) {
	const table = overrideTargets(overrides, warn);
	return rows.flatMap((row) => {
		const id = row.id;
		// Q3: this composition only ships the `tool-registry-ptc` row.
		if (id === "tool-registry-ptc" && overrides.presentation !== void 0) return [{
			...row,
			disabled: overrides.presentation !== "ptc"
		}];
		const target = table.find(([targetId]) => targetId === id);
		if (target !== void 0) {
			const [, patch] = target;
			if (Object.keys(patch).length > 0) {
				const config = row.config;
				if (typeof config === "object" && config !== null && !Array.isArray(config)) {
					return [{
						...row,
						config: {
							...config,
							...patch
						}
					}];
				}
			}
			return [row];
		}
		// J-c: recurse into group rows so nested children can be patched too.
		if (Array.isArray(row.config)) return [{
			...row,
			config: applyPresetOverrides(row.config, overrides, warn)
		}];
		return [row];
	});
}
//#endregion
//#region src/core/lever.ts
const OCTAVIA_PRESET_ID = "octavia";
//#endregion
//#region src/mount-once.ts
/**
* Keeps one live mount per package while preserving a mount refused during an overlapping reload.
* A refused live fiber waits for the holder and replays unless its own fiber disposes first.
* MOUNTED is a cross-repository Set contract; WAITERS is additive and tolerates foreign MOUNTED values.
* Global symbols let npm and linked copies share one verdict.
*/
/** Cross-repository contract: package names currently mounted; the value must remain a Set. */
const MOUNTED = Symbol.for("dsh-web.mounted-plugins");
/** Additive key for mounts waiting on a live holder. */
const WAITERS = Symbol.for("dsh-web.mounted-plugins.waiters");
/**
* Repairs a foreign MOUNTED value to a Set so an incompatible build cannot break every family mount.
*/
function mountedSet() {
	const registry = globalThis;
	const existing = registry[MOUNTED];
	if (existing instanceof Set) return existing;
	const created = /* @__PURE__ */ new Set();
	registry[MOUNTED] = created;
	return created;
}
function mountWaiters() {
	const registry = globalThis;
	return registry[WAITERS] ??= /* @__PURE__ */ new Map();
}
/** Wraps apply so one package name is live at a time; refused mounts wait for release unless their fiber disposes first. */
function mountOnce(packageName, fn) {
	const mount = (...args) => {
		const mounted = mountedSet();
		const ctx = args[0];
		if (mounted.has(packageName)) {
			const waiters = mountWaiters();
			const queue = waiters.get(packageName) ?? [];
			let alive = true;
			const pending = { run: () => {
				if (alive) mount(...args);
			} };
			queue.push(pending);
			waiters.set(packageName, queue);
			ctx?.effect?.(() => () => {
				alive = false;
				const index = queue.indexOf(pending);
				if (index >= 0) queue.splice(index, 1);
			});
			if (!alive) {
				const index = queue.indexOf(pending);
				if (index >= 0) queue.splice(index, 1);
			}
			return;
		}
		mounted.add(packageName);
		let released = false;
		const release = () => {
			if (released) return;
			released = true;
			mounted.delete(packageName);
			const waiters = mountWaiters();
			const queue = waiters.get(packageName);
			if (queue === void 0) return;
			waiters.delete(packageName);
			for (const waiter of queue.splice(0)) queueMicrotask(() => {
				try {
					waiter.run();
				} catch {}
			});
		};
		try {
			ctx?.effect?.(() => release);
			return fn(...args);
		} catch (error) {
			release();
			throw error;
		}
	};
	return mount;
}
//#endregion
//#region src/index.ts
/**
* Declare the bundled preset to the registry and re-declare it after settings
* writes. The declaration disposer belongs to this plugin, and the optional
* announcement stays off by default.
*/
const name = "octavia";
const OCTAVIA_SETTINGS_NAMESPACE = "octavia";
const inject = ["systemPrompt"];
const PRESENTATION_OPTIONS = ["ptc", "native"];
const Config = z.object({
	enabled: z.boolean().default(true).volatile(),
	announceToAgent: z.boolean().default(false).volatile(),
	presentation: z.union([...PRESENTATION_OPTIONS, z.transform("both", () => "ptc").deprecated().hidden()]).default("ptc").volatile(),
	dispatcher: z.boolean().default(true).volatile(),
	pagedToolPatterns: z.string().default("").volatile(),
	idleReclaimSteps: z.number().min(0).default(0).volatile()
});
const DEFAULT_CONFIG = {
	enabled: true,
	announceToAgent: false,
	presentation: "ptc",
	dispatcher: true,
	pagedToolPatterns: "",
	idleReclaimSteps: 0
};
/** Read volatile references through `get()`; plain values pass through. */
function readField(field, fallback) {
	if (field === void 0 || field === null) return fallback;
	const ref = field;
	const value = typeof ref.get === "function" ? ref.get() : field;
	return value === void 0 ? fallback : value;
}
function resolveConfig(config) {
	const rawPresentation = readField(config?.presentation, DEFAULT_CONFIG.presentation);
	return {
		enabled: readField(config?.enabled, DEFAULT_CONFIG.enabled),
		announceToAgent: readField(config?.announceToAgent, DEFAULT_CONFIG.announceToAgent),
		presentation: rawPresentation === "both" ? "ptc" : rawPresentation,
		dispatcher: readField(config?.dispatcher, DEFAULT_CONFIG.dispatcher),
		pagedToolPatterns: readField(config?.pagedToolPatterns, DEFAULT_CONFIG.pagedToolPatterns),
		idleReclaimSteps: readField(config?.idleReclaimSteps, DEFAULT_CONFIG.idleReclaimSteps)
	};
}
const OCTAVIA_GUIDANCE = [
	"用户提到 octavia 模式或 octavia 预设时，指 dsh-octavia 预设。可在新会话的预设选择器里选。",
	"octavia 是并行协调程序员：R0 分诊、R1 拓扑、R-T 波次与合成（含派单前资源闸门）、R5 派单六要素、R6 两层验收（逐条初验 + 汇总终验）、R-W 等待纪律。",
	"默认 ptc 呈现（run_code）；多子代理并行在 run_code 里用 tools.subagent(...) 配 Promise.all 派。具体用法以当前工具目录为准。"
].join("");
const SECTION_ORDER = 150;
function bundledPresetDir() {
	return fileURLToPath(new URL("../presets/octavia/", import.meta.url));
}
function declaration(base, values, warn = () => {}) {
	return {
		...base,
		plugins: applyPresetOverrides(base.plugins, values, warn)
	};
}
const apply = mountOnce("dsh-octavia", applyImpl);
function applyImpl(ctx, config) {
	const registryOf = () => {
		try {
			return ctx.get("agentPresets");
		} catch {
			return;
		}
	};
	let release;
	let generation = 0;
	let closed = false;
	let queue = Promise.resolve();
	/** Late-registry recovery acts only after an activation missed the registry. */
	let registryMissing = false;
	/** Cache the parsed preset after a successful read; retry disk after failures. */
	let basePreset;
	const baseDefinition = () => {
		if (basePreset === void 0) basePreset = readPresetDefinition(OCTAVIA_PRESET_ID, bundledPresetDir());
		return basePreset;
	};
	const warn = (message) => {
		ctx.logger?.warn?.(`dsh-octavia: ${message}`);
	};
	const undeclare = async () => {
		const dispose = release;
		release = void 0;
		if (dispose === void 0) return;
		try {
			await dispose();
		} catch (error) {
			warn(`releasing the preset declaration failed: ${error instanceof Error ? error.message : String(error)}`);
		}
	};
	/** Queue declarations and skip superseded generations so a write burst settles on the last value. */
	const declare = () => {
		const target = ++generation;
		queue = queue.then(async () => {
			if (closed || target !== generation) return;
			await undeclare();
			const values = resolveConfig(config);
			if (!values.enabled) {
				registryMissing = false;
				return;
			}
			const registry = registryOf();
			if (registry === void 0) {
				registryMissing = true;
				warn("the agent-preset registry is unavailable; the preset is not declared");
				return;
			}
			try {
				release = await registry.register(declaration(baseDefinition(), values, warn));
				registryMissing = false;
				ctx.logger?.info?.(`octavia: preset ${OCTAVIA_PRESET_ID} declared`);
			} catch (error) {
				warn(`declaring the preset failed: ${error instanceof Error ? error.message : String(error)}`);
			}
		}).catch((error) => {
			warn(`preset declaration failed: ${error instanceof Error ? error.message : String(error)}`);
		});
	};
	let disposeSection;
	const rearm = () => {
		disposeSection?.();
		disposeSection = void 0;
		const values = resolveConfig(config);
		if (values.enabled && values.announceToAgent) disposeSection = ctx.systemPrompt.section({
			name: "plugin:dsh-octavia",
			order: SECTION_ORDER,
			text: OCTAVIA_GUIDANCE
		});
		declare();
	};
	ctx.on("loader/volatile-update", () => {
		rearm();
	});
	/**
	* Do not hard-inject the registry: a registry-less deployment must still boot.
	* `ctx.inject` repairs only an activation that missed a later publication, and
	* the closed/generation guards prevent duplicate or post-unload declarations.
	*/
	ctx.inject(["agentPresets"], () => {
		if (registryMissing) rearm();
	});
	ctx.effect(() => {
		rearm();
		return async () => {
			disposeSection?.();
			disposeSection = void 0;
			closed = true;
			generation += 1;
			await queue;
			await undeclare();
		};
	}, "dsh-octavia: preset declaration and announcement");
}
//#endregion
export { Config, DEFAULT_CONFIG, OCTAVIA_GUIDANCE, OCTAVIA_SETTINGS_NAMESPACE, PRESENTATION_OPTIONS, apply, bundledPresetDir, inject, name, resolveConfig };
