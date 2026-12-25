/**
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 *
 * dsh-octavia — Client half.
 *
 * Adds a compact quick-toggle button for the octavia agent preset to the
 * composer tool row (`conversation.input.left`), beside the native agent-preset
 * control. It uses the same preset-switch mechanism as the dsh-liangshen lever
 * (ctx.remote.agentPresets.select), but only for a blank (new) session, where
 * the harness allows changing the preset.
 */
window.__ModuleLoader__.load({
	id: "dsh-octavia",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		const React = require("react");
		const h = React.createElement;

		//#region snapshot store
		/** Minimal external store for useSyncExternalStore. */
		function createSnapshotStore(initial) {
			let state = initial;
			const listeners = new Set();
			return {
				getSnapshot: () => state,
				subscribe: (listener) => {
					listeners.add(listener);
					return () => {
						listeners.delete(listener);
					};
				},
				set(patch) {
					state = { ...state, ...patch };
					for (const listener of [...listeners]) listener();
				}
			};
		}
		//#endregion

		//#region core
		const NS = "octavia";
		const OCTAVIA_PRESET_ID = "octavia";
		const ROSTER_SETTINGS_ENTRY_IDS = [
			"agent-preset-registry",
			"octavia",
			"web-ui-octavia"
		];

		function leverState(facts) {
			if (facts.known === false) return "loading";
			if (!facts.available.includes(OCTAVIA_PRESET_ID)) return "missing";
			if (!facts.blank) return "locked";
			return facts.agentPreset === OCTAVIA_PRESET_ID ? "on" : "off";
		}

		/**
		 * Skip Octavia and stale roster ids when choosing a restore target; the
		 * fallback keeps the toggle usable when the deployment default is Octavia.
		 */
		function restoreTarget(facts) {
			for (const candidate of [facts.previous, facts.fallback]) {
				if (candidate === void 0 || candidate === OCTAVIA_PRESET_ID) continue;
				if (facts.available.includes(candidate)) return candidate;
			}
			return facts.available.find((candidate) => candidate !== OCTAVIA_PRESET_ID);
		}

		function isActionable(state) {
			return state === "on" || state === "off";
		}

		function presetOf(session) {
			const value = session?.projectionValues?.["agentPreset"];
			return typeof value === "string" ? value : void 0;
		}

		function mainViewSessionId(byId) {
			if (byId === void 0 || byId === null) return void 0;
			for (const row of Object.values(byId)) {
				if (row !== void 0 && (row.retainedBy?.mainView ?? 0) > 0) return row.id;
			}
		}

		function readService(read) {
			try {
				return read();
			} catch {
				return void 0;
			}
		}

		function message(error) {
			return error instanceof Error ? error.message : String(error);
		}

		function refusal(error) {
			if (error.code === "agent-preset/locked") return { kind: "locked" };
			if (error.code === "agent-preset/not-found") return { kind: "missing" };
			const details = error.details;
			if (typeof details === "object" && details !== null && typeof details.reason === "string") {
				return { kind: "failed", reason: details.reason };
			}
			return { kind: "failed", reason: error.message ?? error.code ?? "unknown" };
		}

		class SwitchTimeout extends Error {
			constructor() {
				super("the preset switch did not answer in time");
				this.name = "SwitchTimeout";
			}
		}

		/**
		 * J-i: a timed-out remote request cannot be cancelled here; the late
		 * result is ignored and the next `refresh()` reconciles the state.
		 */
		function withTimeout(work, ms) {
			return new Promise((resolve, reject) => {
				const timer = setTimeout(() => {
					reject(new SwitchTimeout());
				}, ms);
				work.then((value) => {
					clearTimeout(timer);
					resolve(value);
				}, (error) => {
					clearTimeout(timer);
					reject(error instanceof Error ? error : new Error(String(error)));
				});
			});
		}

		class OctaviaQuickController {
			constructor(ctx, options = {}) {
				this.ctx = ctx;
				this.selectTimeoutMs = options.selectTimeoutMs ?? 1e4;
				this.retryDelayMs = options.retryDelayMs ?? 1e3;
				this.retryMaxDelayMs = options.retryMaxDelayMs ?? 3e4;
				this.retryMaxAttempts = options.retryMaxAttempts ?? 10;
				this.missingRetryMaxAttempts = options.missingRetryMaxAttempts ?? 5;
				this.previousStoragePrefix = options.previousStoragePrefix ?? "dsh-octavia:previous-preset";
				this.sessions = readService(() => ctx.sessions);
				/** sessionId (or "" for unknown) -> snapshot store, one per mounted slot. */
				this.stores = new Map();
				/** Roster is `undefined` until the first successful `list()` (H2: unknown != missing). */
				this.rows = void 0;
				this.loading = false;
				this.retryTimer = void 0;
				this.retryCount = 0;
				this.missingRetries = 0;
				this.disposed = false;
				this.previousBySession = new Map();
				this.disposers = [];
				this.cachedTranslate = void 0;
			}

			start() {
				const list = this.sessions?.list;
				if (list !== void 0) {
					this.disposers.push(list.subscribe(() => {
						this.refresh();
					}));
				}
				const remote = readService(() => this.ctx.remote);
				if (typeof remote?.$on === "function") {
					this.disposers.push(remote.$on("settings/document-updated", (ns) => {
						if (ROSTER_SETTINGS_ENTRY_IDS.includes(ns)) this.load();
					}));
				}
				this.refresh();
				this.load();
			}

			dispose() {
				this.disposed = true;
				if (this.retryTimer !== void 0) {
					clearTimeout(this.retryTimer);
					this.retryTimer = void 0;
				}
				for (const dispose of this.disposers.splice(0)) dispose();
			}

			face(sessionId) {
				const key = sessionId ?? "";
				const store = this.faceStore(key);
				this.refreshOne(key);
				const face = {
					sessionId: key,
					store,
					pull: () => {
						this.toggle("down", sessionId);
					},
					push: () => {
						this.toggle("up", sessionId);
					},
					t: (textKey, vars) => {
						const translate = this.translate();
						return translate === void 0 ? textKey : translate(textKey, vars);
					}
				};
				return face;
			}

			translate() {
				const cached = this.cachedTranslate;
				if (cached !== void 0) return cached;
				const bound = readService(() => this.ctx.locale.bind(NS));
				if (typeof bound !== "function") return void 0;
				this.cachedTranslate = bound;
				return bound;
			}

			async load() {
				if (this.loading || this.disposed) return;
				const remote = readService(() => this.ctx.remote?.agentPresets);
				if (remote === void 0) return this.scheduleRetry();
				this.loading = true;
				let loaded = false;
				try {
					const result = await remote.list();
					if (result.ok) {
						this.rows = result.value?.presets ?? [];
						loaded = true;
					}
				} catch {
					// keep the last roster; the next event retries
				} finally {
					this.loading = false;
				}
				if (loaded) {
					// The host may register the preset shortly after the client
					// mounts; retry a few times before declaring it missing.
					const hasOctavia = this.rows.some((row) => row.id === OCTAVIA_PRESET_ID);
					if (!hasOctavia && this.missingRetries < this.missingRetryMaxAttempts) {
						this.missingRetries += 1;
						this.scheduleRetry();
					} else {
						this.retryCount = 0;
						this.missingRetries = 0;
					}
					this.refresh();
					return;
				}
				this.scheduleRetry();
				this.refresh();
			}

			scheduleRetry() {
				if (this.disposed || this.retryTimer !== void 0) return;
				if (this.retryCount >= this.retryMaxAttempts) return;
				const delay = Math.min(this.retryDelayMs * 2 ** this.retryCount, this.retryMaxDelayMs);
				this.retryCount += 1;
				this.retryTimer = setTimeout(() => {
					this.retryTimer = void 0;
					this.load();
				}, delay);
			}

			faceStore(key) {
				let store = this.stores.get(key);
				if (store === void 0) {
					store = createSnapshotStore({ state: "loading", restoreLabel: "", busy: false });
					this.stores.set(key, store);
				}
				return store;
			}

			facts(sessionId) {
				const summary = this.sessionOf(sessionId);
				const known = this.rows !== void 0;
				const available = known ? this.rows.filter((row) => row.broken === void 0).map((row) => row.id) : [];
				const fallback = known ? this.rows.find((row) => row.isDefault)?.id : void 0;
				const currentPreset = presetOf(summary);
				const blank = summary?.blank === true;
				return {
					known,
					blank,
					agentPreset: currentPreset,
					available,
					fallback,
					previous: this.previousFor(sessionId, summary, currentPreset, blank)
				};
			}

			refresh() {
				const listState = this.sessions?.list?.getSnapshot?.();
				const ids = new Set(this.stores.keys());
				if (listState?.byId !== void 0 && listState.byId !== null) {
					for (const row of Object.values(listState.byId)) {
						if (row?.id !== void 0) ids.add(row.id);
					}
				}
				for (const id of ids) this.refreshOne(id);
			}

			refreshOne(sessionId) {
				const store = this.stores.get(sessionId ?? "");
				if (store === void 0) return;
				const facts = this.facts(sessionId);
				const snapshot = store.getSnapshot();
				const state = leverState(facts);
				const restoreLabel = facts.blank ? this.restoreLabelOf(facts) : "";
				if (snapshot.state === state && snapshot.restoreLabel === restoreLabel) return;
				// H4: a state transition invalidates the stale failure hint.
				store.set({ ...snapshot, state, restoreLabel, error: void 0 });
			}

			restoreLabelOf(facts) {
				const target = restoreTarget(facts);
				return target === void 0 ? "" : this.labelOf(target);
			}

			async toggle(direction, sessionId) {
				const key = sessionId ?? "";
				const store = this.faceStore(key);
				const snapshot = store.getSnapshot();
				if (snapshot.busy) return;
				const remote = readService(() => this.ctx.remote?.agentPresets);
				if (remote === void 0) return;
				const facts = this.facts(sessionId);
				if (!isActionable(leverState(facts))) return;
				const target = direction === "down" ? OCTAVIA_PRESET_ID : restoreTarget(facts);
				const id = sessionId ?? this.currentSessionId();
				if (target === void 0 || id === void 0) return;
				if (facts.agentPreset === target) {
					this.refreshOne(key);
					return;
				}
				store.set({ ...snapshot, busy: true, error: void 0 });
				let result;
				try {
					result = await withTimeout(remote.select(id, target), this.selectTimeoutMs);
				} catch (error) {
					const mapped = error instanceof SwitchTimeout
						? { kind: "timeout" }
						: { kind: "failed", reason: message(error) };
					store.set({ ...store.getSnapshot(), busy: false, error: mapped });
					this.refreshOne(key);
					return;
				}
				// Contract: a failed RemoteResult carries `error`; guard anyway (H4).
				if (result === void 0 || !result.ok) {
					const failure = result !== void 0 && result.error !== void 0 && result.error !== null
						? refusal(result.error)
						: { kind: "failed", reason: "unknown remote failure" };
					store.set({ ...store.getSnapshot(), busy: false, error: failure });
					this.refreshOne(key);
					return;
				}
				if (direction === "down") {
					const prev = facts.agentPreset ?? this.detectPreset(key);
					if (prev !== void 0 && prev !== OCTAVIA_PRESET_ID) this.rememberPrevious(key, prev);
				}
				store.set({ ...store.getSnapshot(), busy: false, error: void 0 });
				this.refreshOne(key);
			}

			detectPreset(key) {
				try {
					if (typeof sessionStorage !== "undefined") {
						const stored = sessionStorage.getItem(`${this.previousStoragePrefix}${key ?? ""}`);
						if (stored && stored !== OCTAVIA_PRESET_ID && (this.rows ?? []).some((row) => row.id === stored)) {
							return stored;
						}
					}
				} catch {
					// storage may be unavailable (privacy mode); ignore
				}
			}

			rememberPrevious(sessionId, presetId) {
				if (presetId === void 0 || presetId === OCTAVIA_PRESET_ID) return;
				this.previousBySession.set(sessionId ?? "", presetId);
				try {
					if (typeof sessionStorage !== "undefined") {
						sessionStorage.setItem(`${this.previousStoragePrefix}${sessionId ?? ""}`, presetId);
					}
				} catch {
					// ignore
				}
			}

			/** Derive the restore candidate without writing storage (J-h). */
			previousFor(sessionId, summary, currentPreset, blank) {
				const key = sessionId ?? "";
				const memory = this.previousBySession.get(key);
				if (memory !== void 0) return memory;
				if (blank && currentPreset !== void 0 && currentPreset !== OCTAVIA_PRESET_ID) return currentPreset;
				return this.detectPreset(key);
			}

			currentSessionId() {
				return mainViewSessionId(this.sessions?.list?.getSnapshot?.()?.byId);
			}

			currentSession() {
				const state = this.sessions?.list.getSnapshot();
				const current = mainViewSessionId(state?.byId);
				if (state === void 0 || current === void 0) return void 0;
				return state.byId[current];
			}

			labelOf(id) {
				return (this.rows ?? []).find((candidate) => candidate.id === id)?.name ?? id;
			}

			/** H3: prefer the slot's sessionId; the main-view scan is only a fallback. */
			sessionOf(sessionId) {
				const state = this.sessions?.list?.getSnapshot?.();
				if (state === void 0 || state.byId === void 0 || state.byId === null) return void 0;
				if (sessionId !== void 0 && state.byId[sessionId] !== void 0) return state.byId[sessionId];
				const current = mainViewSessionId(state.byId);
				return current === void 0 ? void 0 : state.byId[current];
			}
		}
		//#endregion

		//#region dictionaries
		const zh = {
			"quick.name": "octavia",
			"quick.a11y": "切换 octavia 模式",
			"quick.hint.pull": "启用 octavia 模式",
			"quick.hint.push": "切回 {preset}",
			"quick.hint.sole": "当前已是 octavia，且没有可切回的预设",
			"quick.busy": "切换中…",
			"quick.failed.locked": "会话已开始，无法切换预设",
			"quick.failed.missing": "octavia 预设不可用",
			"quick.failed.timeout": "切换超时，请重试",
			"quick.failed.failed": "切换失败：{reason}"
		};
		const en = {
			"quick.name": "octavia",
			"quick.a11y": "Toggle octavia mode",
			"quick.hint.pull": "Enable octavia mode",
			"quick.hint.push": "Switch back to {preset}",
			"quick.hint.sole": "Already on octavia; no other preset to switch back to",
			"quick.busy": "Switching…",
			"quick.failed.locked": "The session already started; preset cannot change",
			"quick.failed.missing": "octavia preset unavailable",
			"quick.failed.timeout": "Switch timed out; try again",
			"quick.failed.failed": "Switch failed: {reason}"
		};
		//#endregion

		//#region component
		const CSS = [
			".octavia-quick{display:inline-flex;align-items:center;gap:5px;font-size:12px;line-height:1;position:relative}",
			".octavia-quick-btn{font:inherit;display:inline-flex;align-items:center;gap:5px;cursor:pointer;touch-action:none;-webkit-user-select:none;user-select:none;color:var(--dsw-alias-label-secondary,inherit);background:transparent;border:1px solid transparent;border-radius:999px;padding:3px 9px 3px 7px;transition:background-color .16s,color .16s,border-color .16s}",
			".octavia-quick-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14))}",
			".octavia-quick-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,currentColor);outline-offset:2px}",
			".octavia-quick-btn:disabled{cursor:default;opacity:.55}",
			".octavia-quick[data-state=on] .octavia-quick-btn{color:var(--dsw-alias-brand-primary,#4d6bfe);border-color:var(--dsw-alias-brand-primary,rgba(77,107,254,.35));background:var(--dsw-alias-bg-layer-2,rgba(77,107,254,.12))}",
			".octavia-quick[data-busy=true] .octavia-quick-mark{animation:octavia-quick-wobble .9s ease-in-out infinite}",
			"@keyframes octavia-quick-wobble{0%,100%{transform:rotate(-8deg)}50%{transform:rotate(8deg)}}",
			".octavia-quick-mark{display:inline-flex;transform-origin:50% 60%}",
			".octavia-quick-error{color:var(--dsw-alias-state-error-primary,#d64545);white-space:nowrap;max-width:16em;overflow:hidden;text-overflow:ellipsis}"
		].join("");

		function OctopusMark() {
			return h("svg", {
				width: 14,
				height: 14,
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": true,
				children: [
					h("circle", { cx: 8, cy: 5.8, r: 3.3, fill: "currentColor" }),
					h("path", {
						d: "M5.4 8.6C4.3 10.4 3 11.2 2.3 13M6.9 9.2C6.7 11.2 6.2 12.4 5.7 14M9.1 9.2C9.3 11.2 9.8 12.4 10.3 14M10.6 8.6C11.7 10.4 13 11.2 13.7 13",
						stroke: "currentColor",
						strokeWidth: 1.3,
						strokeLinecap: "round"
					})
				]
			});
		}

		function octaviaHint(face, state, restoreLabel) {
			if (state === "locked") return face.t("quick.failed.locked");
			if (state === "missing") return face.t("quick.failed.missing");
			if (state === "on" && restoreLabel === "") return face.t("quick.hint.sole");
			if (state === "on") return face.t("quick.hint.push", { preset: restoreLabel });
			return face.t("quick.hint.pull");
		}

		function OctaviaQuick(face) {
			const snapshot = React.useSyncExternalStore(
				face.store.subscribe,
				face.store.getSnapshot,
				face.store.getSnapshot
			);
			const { state, restoreLabel, busy, error } = snapshot;
			const on = state === "on";
			// H5: on-but-sole is shown as a disabled state instead of vanishing.
			const actionable = !busy && (state === "off" || (state === "on" && restoreLabel !== ""));
			if (state === "locked" || state === "missing" || state === "loading") {
				return null;
			}
			const errorText = error === void 0
				? void 0
				: error.kind === "locked"
					? face.t("quick.failed.locked")
					: error.kind === "missing"
						? face.t("quick.failed.missing")
						: error.kind === "timeout"
							? face.t("quick.failed.timeout")
							: face.t("quick.failed.failed", { reason: error.reason });
			const toggle = () => {
				if (!actionable) return;
				if (on) face.push();
				else face.pull();
			};
			return h(
				React.Fragment,
				null,
				h("style", null, CSS),
				h(
					"span",
					{
						className: "octavia-quick",
						"data-dsh-plugin": "octavia",
						"data-dsh-part": "quick",
						"data-state": state,
						"data-busy": busy ? "true" : void 0
					},
					h(
						"button",
						{
							type: "button",
							role: "switch",
							"aria-checked": on,
							"aria-label": face.t("quick.a11y"),
							"aria-busy": busy,
							title: octaviaHint(face, state, restoreLabel),
							className: "octavia-quick-btn",
							disabled: !actionable,
							onClick: toggle
						},
						h("span", { className: "octavia-quick-mark", "aria-hidden": true }, h(OctopusMark)),
						h("span", { className: "octavia-quick-label" },
							busy ? face.t("quick.busy") : face.t("quick.name"))
					),
					errorText !== void 0 && h(
						"span",
						{
							className: "octavia-quick-error",
							role: "status",
							title: errorText
						},
						errorText
					)
				)
			);
		}
		//#endregion

		//#region plugin
		/**
		 * Declare both `remote` and `remote.agentPresets`; a nested service does not
		 * inject its parent.
		 */
		const inject = [
			"slots",
			"locale",
			"sessions",
			"remote",
			"remote.agentPresets"
		];

		function apply(ctx) {
			const warn = (text, error) => {
				try {
					if (typeof console !== "undefined") console.warn(`[dsh-octavia] ${text}`, error);
				} catch {
					// logging must never break the slot
				}
			};
			ctx.effect(() => {
				try {
					return ctx.locale.register(NS, { zh, en });
				} catch (error) {
					warn("locale register failed", error);
					return () => {};
				}
			}, "octavia: quick button dictionaries");
			const controller = new OctaviaQuickController(ctx);
			ctx.effect(() => () => controller.dispose(), "octavia: quick button controller");
			try {
				controller.start();
			} catch {
				// an uninjected service leaves the button inert instead of failing
			}
			ctx.slots.inject("conversation.input.left", () => {
				try {
					const unregister = ctx.slots.register({
						name: "conversation.input.left",
						id: "octavia-quick",
						order: 10,
						inject: (sessionId) => controller.face(sessionId)
					}, OctaviaQuick);
					return () => {
						unregister();
					};
				} catch (error) {
					warn("slot register failed", error);
					return () => {};
				}
			});
		}

		exports.OCTAVIA_PRESET_ID = OCTAVIA_PRESET_ID;
		exports.OctaviaQuickController = OctaviaQuickController;
		exports.OctaviaQuick = OctaviaQuick;
		exports.NS = NS;
		exports.apply = apply;
		exports.inject = inject;
		exports.leverState = leverState;
		exports.restoreTarget = restoreTarget;
		return module.exports;
	}
});
