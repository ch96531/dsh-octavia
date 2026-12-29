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
				get subscriberCount() {
					return listeners.size;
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
			"octavia"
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

		function refusal(error, target, targetLabel) {
			if (error.code === "agent-preset/locked") return { kind: "locked" };
			if (error.code === "agent-preset/not-found") {
				if (target !== OCTAVIA_PRESET_ID) return { kind: "targetMissing", preset: targetLabel || target };
				return { kind: "missing" };
			}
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
				this.listTimeoutMs = options.listTimeoutMs ?? 1e4;
				this.composedTimeoutMs = options.composedTimeoutMs ?? 1e4;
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
				this.reloadRequested = false;
				this.retryTimer = void 0;
				this.retryCount = 0;
				this.missingRetries = 0;
				this.disposed = false;
				this.previousBySession = new Map();
				this.composedBySession = new Map();
				this.composedInFlight = new Set();
				// H4: select() commit baseline per session: the projection seen when the
				// commit was adopted. A stale projection (still equal to the baseline) must
				// not overwrite the committed value until the projection actually moves.
				this.commitBaseline = new Map();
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
				// H2: the host emits `connection/reset` on reconnect; without it a roster
				// stuck at its retry budget would never reload (settings edits are not replayed).
				const resetDisposer = readService(() => this.ctx.on?.("connection/reset", () => {
					this.requestLoad({ reset: true });
				}));
				if (typeof resetDisposer === "function") this.disposers.push(resetDisposer);
				const remote = readService(() => this.ctx.remote);
				if (typeof remote?.$on === "function") {
					// H5: an unguarded `$on` throw (non-answer host) would abort start() before
					// refresh()/load() ever run, so every subscription goes through readService.
					const settingsDisposer = readService(() => remote.$on("settings/document-updated", (ns) => {
						if (ROSTER_SETTINGS_ENTRY_IDS.includes(ns)) this.requestLoad();
					}));
					if (typeof settingsDisposer === "function") this.disposers.push(settingsDisposer);
					else this.warn("settings/document-updated subscription failed");
					// The list row already carries `running`; this only refreshes sooner than the
					// next list notification so the arms start and stop with the answer. Guarded:
					// an older host without the event must not break the rest of `start()`.
					const statusDisposer = readService(() => remote.$on("api-session/status", () => {
						this.refresh();
					}));
					if (typeof statusDisposer === "function") this.disposers.push(statusDisposer);
					else this.warn("api-session/status subscription failed");
				}
				this.refresh();
				this.requestLoad();
			}

			warn(text, error) {
				readService(() => this.ctx.logger?.warn?.(`[dsh-octavia] ${text}`, error));
			}

			dispose() {
				this.disposed = true;
				if (this.retryTimer !== void 0) {
					clearTimeout(this.retryTimer);
					this.retryTimer = void 0;
				}
				for (const dispose of this.disposers.splice(0)) dispose();
				this.reloadRequested = false;
				this.stores.clear();
				this.previousBySession.clear();
				this.composedBySession.clear();
				this.composedInFlight.clear();
				this.commitBaseline.clear();
			}

			face(sessionId) {
				const key = sessionId ?? "";
				const store = this.faceStore(key);
				this.refreshOne(sessionId);
				const face = {
					sessionId: key,
					store,
					pull: () => {
						return this.toggle("down", sessionId);
					},
					push: () => {
						return this.toggle("up", sessionId);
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

			requestLoad(options = {}) {
				if (this.disposed) return;
				if (options.reset === true) {
					if (this.retryTimer !== void 0) {
						clearTimeout(this.retryTimer);
						this.retryTimer = void 0;
					}
					this.retryCount = 0;
					this.missingRetries = 0;
				}
				// J-c3: a roster event arriving mid-flight must not be dropped.
				if (this.loading) {
					this.reloadRequested = true;
					return;
				}
				// J7: load()'s tail runs outside its try/finally; never leave its rejection unhandled.
				void this.load().catch((error) => this.warn("load failed", error));
			}

			async load() {
				if (this.loading || this.disposed) return;
				if (this.retryTimer !== void 0) {
					clearTimeout(this.retryTimer);
					this.retryTimer = void 0;
				}
				const remote = readService(() => this.ctx.remote?.agentPresets);
				if (remote === void 0) return this.scheduleRetry("error");
				this.loading = true;
				let loaded = false;
				try {
					const result = await withTimeout(Promise.resolve().then(() => remote.list()), this.listTimeoutMs);
					if (this.disposed) return;
					if (result !== void 0 && result.ok) {
						this.rows = result.value?.presets ?? [];
						loaded = true;
					}
				} catch {
					// keep the last roster; the next event retries
				} finally {
					this.loading = false;
				}
				if (this.disposed) return;
				if (loaded) {
					// The host may register the preset shortly after the client
					// mounts; retry a few times before declaring it missing.
					const hasOctavia = this.rows.some((row) => row.id === OCTAVIA_PRESET_ID);
					if (hasOctavia) {
						this.retryCount = 0;
						this.missingRetries = 0;
					} else {
						this.scheduleRetry("missing");
					}
				} else {
					this.scheduleRetry("error");
				}
				this.refresh();
				if (this.disposed) return;
				if (this.reloadRequested) {
					this.reloadRequested = false;
					return this.load();
				}
			}

			scheduleRetry(kind = "error") {
				if (this.disposed || this.retryTimer !== void 0) return;
				const missing = kind === "missing";
				const attempts = missing ? this.missingRetries : this.retryCount;
				const max = missing ? this.missingRetryMaxAttempts : this.retryMaxAttempts;
				if (attempts >= max) return;
				const delay = Math.min(this.retryDelayMs * 2 ** attempts, this.retryMaxDelayMs);
				if (missing) this.missingRetries += 1;
				else this.retryCount += 1;
				this.retryTimer = setTimeout(() => {
					this.retryTimer = void 0;
					void this.load().catch((error) => this.warn("load failed", error));
				}, delay);
			}

			faceStore(key) {
				let store = this.stores.get(key);
				if (store === void 0) {
					store = createSnapshotStore({ state: "loading", restoreLabel: "", busy: false, running: false, engaged: false });
					this.stores.set(key, store);
				}
				return store;
			}

			facts(sessionId, presetOverride) {
				const summary = this.sessionOf(sessionId);
				const known = this.rows !== void 0;
				const available = known ? this.rows.filter((row) => row.broken === void 0).map((row) => row.id) : [];
				const fallback = known ? this.rows.find((row) => row.isDefault)?.id : void 0;
				const projected = presetOf(summary);
				const cacheKey = sessionId ?? summary?.id ?? "";
				const baseline = this.commitBaseline.get(cacheKey);
				if (projected !== void 0) {
					// J-c1: a real projection supersedes any composed() fallback. Keep the cache
					// written by a select() commit for that commit's own refresh (presetOverride).
					// H4: a projection still equal to the commit baseline is the stale pre-commit
					// value, so the commit keeps winning until the projection actually moves.
					if (presetOverride === void 0 && (baseline === void 0 || projected !== baseline)) {
						this.composedBySession.delete(cacheKey);
						this.commitBaseline.delete(cacheKey);
					}
				} else if (summary !== void 0) {
					this.requestComposed(sessionId ?? "", cacheKey, sessionId ?? summary.id);
				}
				// FE-B1: a cached null means "asked, and the host composed no preset"; it
				// must read as absent instead of leaking into the lever state.
				const cached = this.composedBySession.get(cacheKey);
				// H4: while the projection still shows the pre-commit baseline, it is stale;
				// let the committed cache supply the current preset.
				const staleProjection = presetOverride === void 0 && baseline !== void 0
					&& projected === baseline && typeof cached === "string";
				const currentPreset = presetOverride ?? (staleProjection ? void 0 : projected) ?? (typeof cached === "string" ? cached : void 0);
				const blank = summary?.blank === true;
				return {
					known,
					blank,
					running: summary?.running === true,
					agentPreset: currentPreset,
					available,
					fallback,
					previous: this.previousFor(sessionId, summary, currentPreset, blank)
				};
			}

			/** J-c1: official parity for sessions whose header carries no agentPreset projection. */
			requestComposed(storeKey, cacheKey, sessionId) {
				if (this.disposed || sessionId === void 0) return;
				if (this.composedBySession.has(cacheKey) || this.composedInFlight.has(cacheKey)) return;
				const remote = readService(() => this.ctx.remote?.agentPresets);
				if (typeof remote?.composed !== "function") return;
				this.composedInFlight.add(cacheKey);
				// FE-B1: bound composed() like list()/select(). A timeout or rejection only
				// frees the in-flight slot (no cache write, no polling); the next
				// event-driven refresh retries.
				withTimeout(Promise.resolve().then(() => remote.composed(sessionId)), this.composedTimeoutMs).then((result) => {
					this.composedInFlight.delete(cacheKey);
					if (this.disposed) return;
					// A select() commit that landed meanwhile is newer than this read.
					if (this.composedBySession.has(cacheKey)) return;
					if (result !== void 0 && result.ok) {
						if (typeof result.value === "string") {
							this.composedBySession.set(cacheKey, result.value);
							this.refreshOne(storeKey === "" ? void 0 : storeKey);
						} else if (result.value === null) {
							// An answered "no preset composed" is a negative cache entry; without
							// it every later list/status/settings notification re-requests it.
							this.composedBySession.set(cacheKey, null);
						}
					}
				}, () => {
					this.composedInFlight.delete(cacheKey);
				});
			}

			refresh() {
				const listState = this.sessions?.list?.getSnapshot?.();
				const byId = listState?.byId;
				if (byId !== void 0 && byId !== null) {
					// J-c4: drop per-session stores/maps for sessions that left the roster.
					for (const [key, store] of [...this.stores]) {
						if (key !== "" && store.subscriberCount === 0 && byId[key] === void 0) this.stores.delete(key);
					}
					for (const key of [...this.previousBySession.keys()]) {
						if (key !== "" && byId[key] === void 0) {
							this.previousBySession.delete(key);
							this.forgetStoredPrevious(key);
						}
					}
					// J6: sweep stored presets whose session left the roster while the page lived.
					this.prunePreviousStorage(byId);
					for (const key of [...this.composedBySession.keys()]) {
						if (key !== "" && byId[key] === void 0) this.composedBySession.delete(key);
					}
					for (const key of [...this.commitBaseline.keys()]) {
						if (key !== "" && byId[key] === void 0) this.commitBaseline.delete(key);
					}
				}
				const ids = new Set(this.stores.keys());
				if (byId !== void 0 && byId !== null) {
					for (const row of Object.values(byId)) {
						if (row?.id !== void 0) ids.add(row.id);
					}
				}
				for (const id of ids) this.refreshOne(id === "" ? void 0 : id);
			}

			refreshOne(sessionId, presetOverride) {
				const store = this.stores.get(sessionId ?? "");
				if (store === void 0) return;
				const facts = this.facts(sessionId, presetOverride);
				const snapshot = store.getSnapshot();
				const state = leverState(facts);
				const restoreLabel = facts.blank ? this.restoreLabelOf(facts) : "";
				const running = facts.running;
				// A started session cannot change preset, but while it answers the pill stays
				// on screen and reports whether octavia is the preset doing the answering.
				const engaged = state === "locked" && facts.agentPreset === OCTAVIA_PRESET_ID;
				// H4: only the lever itself invalidates a stale failure hint - an unrelated
				// busy/answer ping must not wipe a pending 切换失败 message.
				const leverChanged = snapshot.state !== state || snapshot.restoreLabel !== restoreLabel;
				if (!leverChanged && snapshot.running === running && snapshot.engaged === engaged) return;
				store.set({
					...snapshot,
					state,
					restoreLabel,
					running,
					engaged,
					error: leverChanged ? void 0 : snapshot.error
				});
			}

			restoreLabelOf(facts) {
				const target = restoreTarget(facts);
				return target === void 0 ? "" : this.labelOf(target);
			}

			async toggle(direction, sessionId) {
				if (this.disposed) return;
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
					this.refreshOne(sessionId);
					return;
				}
				store.set({ ...snapshot, busy: true, error: void 0 });
				let result;
				try {
					result = await withTimeout(Promise.resolve().then(() => remote.select(id, target)), this.selectTimeoutMs);
				} catch (error) {
					if (this.disposed) return;
					const mapped = error instanceof SwitchTimeout
						? { kind: "timeout" }
						: { kind: "failed", reason: message(error) };
					store.set({ ...store.getSnapshot(), busy: false, error: mapped });
					this.refreshOne(sessionId);
					return;
				}
				if (this.disposed) return;
				// Contract: a failed RemoteResult carries `error`; guard anyway (H4).
				if (result === void 0 || !result.ok) {
					const failure = result !== void 0 && result.error !== void 0 && result.error !== null
						? refusal(result.error, target, this.labelOf(target))
						: { kind: "failed", reason: "unknown remote failure" };
					store.set({ ...store.getSnapshot(), busy: false, error: failure });
					this.refreshOne(sessionId);
					return;
				}
				if (direction === "down") {
					const prev = facts.agentPreset ?? this.detectPreset(key);
					if (prev !== void 0 && prev !== OCTAVIA_PRESET_ID) this.rememberPrevious(key, prev);
				}
				// J-c2: the host returns the committed preset id; adopt it before the list catches up.
				// H4: remember the projection seen at commit time as the stale baseline.
				const committed = typeof result.value === "string" && result.value !== "" ? result.value : void 0;
				const commitKey = sessionId ?? id;
				if (committed !== void 0) {
					const baseline = presetOf(this.sessionOf(sessionId));
					if (baseline !== void 0) this.commitBaseline.set(commitKey, baseline);
					this.composedBySession.set(commitKey, committed);
				}
				store.set({ ...store.getSnapshot(), busy: false, error: void 0 });
				this.refreshOne(sessionId, committed);
			}

			detectPreset(key) {
				try {
					if (typeof sessionStorage !== "undefined") {
						const stored = sessionStorage.getItem(`${this.previousStoragePrefix}${key ?? ""}`);
						if (stored && stored !== OCTAVIA_PRESET_ID && (this.rows ?? []).some((row) => row.id === stored)) {
							return stored;
						}
						// J6: a known roster that no longer lists the remembered preset makes the
						// stored entry stale; drop it instead of leaving it for a later restore.
						if (stored && this.rows !== void 0) sessionStorage.removeItem(`${this.previousStoragePrefix}${key ?? ""}`);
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

			/** J6: drop one session's remembered preset from sessionStorage. */
			forgetStoredPrevious(key) {
				try {
					if (typeof sessionStorage !== "undefined") {
						sessionStorage.removeItem(`${this.previousStoragePrefix}${key ?? ""}`);
					}
				} catch {
					// storage may be unavailable (privacy mode); ignore
				}
			}

			/** J6: sweep stored presets whose session is no longer in the roster. */
			prunePreviousStorage(byId) {
				try {
					if (typeof sessionStorage === "undefined") return;
					const prefix = this.previousStoragePrefix;
					for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
						const storageKey = sessionStorage.key(index);
						if (typeof storageKey !== "string" || !storageKey.startsWith(prefix)) continue;
						const sessionKey = storageKey.slice(prefix.length);
						if (sessionKey !== "" && byId[sessionKey] === void 0) sessionStorage.removeItem(storageKey);
					}
				} catch {
					// storage may be unavailable (privacy mode); ignore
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

			/** H6: prefer the slot's sessionId; only an undefined id scans the main view. */
			sessionOf(sessionId) {
				const state = this.sessions?.list?.getSnapshot?.();
				if (state === void 0 || state.byId === void 0 || state.byId === null) return void 0;
				if (sessionId !== void 0) return state.byId[sessionId];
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
			"quick.running": "octavia 正在回答…",
			"quick.hint.running": "正在回答，暂不可切换预设",
			"quick.failed.locked": "会话已开始，无法切换预设",
			"quick.failed.missing": "octavia 预设不可用",
			"quick.failed.targetMissing": "切回目标 {preset} 已不可用",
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
			"quick.running": "octavia is answering…",
			"quick.hint.running": "Answering; the preset cannot be switched right now",
			"quick.failed.locked": "The session already started; preset cannot change",
			"quick.failed.missing": "octavia preset unavailable",
			"quick.failed.targetMissing": "The restore preset {preset} is no longer available",
			"quick.failed.timeout": "Switch timed out; try again",
			"quick.failed.failed": "Switch failed: {reason}"
		};
		//#endregion

		//#region component
		const CSS = [
			// Type metrics and family mirror the composer chips this pill shares its row with,
			// so the label cannot drift from the client (host default text stack).
			".octavia-quick{display:inline-flex;align-items:center;gap:5px;position:relative;font-family:var(--dsw-font-family,-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif);font-size:13px;line-height:20px;font-weight:500}",
			".octavia-quick-btn{position:relative;font:inherit;display:inline-flex;align-items:center;gap:6px;cursor:pointer;touch-action:none;-webkit-user-select:none;user-select:none;color:var(--dsw-alias-label-secondary,inherit);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));border:1px solid rgba(127,127,127,.32);border-radius:999px;padding:3px 10px 3px 8px;transition:background-color .16s,color .16s,border-color .16s,transform .12s}",
			".octavia-quick-btn:hover:not(:disabled):not([aria-disabled=true]){background:rgba(127,127,127,.22);border-color:rgba(127,127,127,.5)}",
			".octavia-quick-btn:active:not(:disabled):not([aria-disabled=true]){transform:scale(.96)}",
			".octavia-quick-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,currentColor);outline-offset:2px}",
			// pointer-events:none lets the wrapper carry the tooltip: a disabled button never
			// shows its own title in Chromium.
			".octavia-quick-btn:disabled,.octavia-quick-btn[aria-disabled=true]{cursor:default;opacity:.55;pointer-events:none}",
			// A dimmed pill hides the tapping arms, so an answering session keeps it lit.
			".octavia-quick[data-running=true] .octavia-quick-btn:disabled,.octavia-quick[data-running=true] .octavia-quick-btn[aria-disabled=true]{opacity:.8}",
			// Engaged state reads through two green cues only: the status lamp at the
			// top-left corner and the border. Text and fill stay neutral.
			".octavia-quick-btn::before{content:\"\";position:absolute;top:-2px;left:-2px;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-success-primary,#2fd67f);box-shadow:0 0 6px 1px rgba(47,214,127,.5);pointer-events:none;opacity:0;transition:opacity .16s}",
			".octavia-quick[data-state=on] .octavia-quick-btn{border-color:rgba(47,214,127,.55)}",
			".octavia-quick[data-state=on] .octavia-quick-btn{border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary,#2fd67f) 55%, transparent)}",
			".octavia-quick[data-state=on] .octavia-quick-btn:hover:not(:disabled):not([aria-disabled=true]){border-color:rgba(47,214,127,.75)}",
			".octavia-quick[data-state=on] .octavia-quick-btn:hover:not(:disabled):not([aria-disabled=true]){border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary,#2fd67f) 75%, transparent)}",
			// The glow keeps the success token in both themes; the literal stays as the pre-color-mix fallback.
			".octavia-quick[data-state=on] .octavia-quick-btn::before{box-shadow:0 0 6px 1px color-mix(in srgb, var(--dsw-alias-state-success-primary,#2fd67f) 50%, transparent)}",
			".octavia-quick[data-state=on] .octavia-quick-btn::before{opacity:1}",
			// FE-D2: the host success token is tuned for dark surfaces; on the light pill it
			// reads at 1.95:1 (lamp) / 1.48:1 (55% border) against the fallback fill. A
			// darker green literal in the light theme keeps both cues above 3:1; the dark
			// theme keeps the host token and raises its resting border alpha so that cue
			// clears 3:1 there too.
			"body:not([data-ds-dark-theme]) .octavia-quick-btn::before{background:#15803d}",
			"body:not([data-ds-dark-theme]) .octavia-quick[data-state=on] .octavia-quick-btn{border-color:rgba(21,128,61,.85)}",
			"body:not([data-ds-dark-theme]) .octavia-quick[data-state=on] .octavia-quick-btn:hover:not(:disabled):not([aria-disabled=true]){border-color:rgba(21,128,61,.9)}",
			"body[data-ds-dark-theme] .octavia-quick[data-state=on] .octavia-quick-btn{border-color:rgba(34,197,94,.65)}",
			"body[data-ds-dark-theme] .octavia-quick[data-state=on] .octavia-quick-btn{border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary,#2fd67f) 65%, transparent)}",
			".octavia-quick[data-busy=true] .octavia-quick-mark{animation:octavia-quick-wobble .9s ease-in-out infinite}",
			"@keyframes octavia-quick-wobble{0%,100%{transform:rotate(-8deg)}50%{transform:rotate(8deg)}}",
			".octavia-quick-mark{display:inline-flex;transform-origin:50% 60%}",
			// Each tentacle is its own path so the tap keyframes can phase them one after
			// another: while an answer streams the mark reads as typing, then settles.
			".octavia-quick-tent{transform-box:fill-box;transform-origin:50% 0}",
			// A keyboard only shows up while the arms are typing: at rest the mark is
			// still the plain octopus.
			".octavia-quick-desk{opacity:0;transition:opacity .16s}",
			".octavia-quick[data-running=true] .octavia-quick-desk{opacity:1}",
			".octavia-quick[data-running=true] .octavia-quick-tent{animation:octavia-quick-tap-l .72s cubic-bezier(.4,0,.2,1) infinite}",
			"@keyframes octavia-quick-tap-l{0%,100%{transform:translateY(0) rotate(0)}40%{transform:translateY(1.5px) rotate(-7deg)}}",
			"@keyframes octavia-quick-tap-r{0%,100%{transform:translateY(0) rotate(0)}40%{transform:translateY(1.5px) rotate(7deg)}}",
			".octavia-quick[data-running=true] .octavia-quick-tent-r{animation-name:octavia-quick-tap-r}",
			// Stagger is keyed off explicit indexes: nth-of-type would miscount once the
			// mantle head (also a path) joined the sibling list.
			".octavia-quick[data-running=true] .octavia-quick-tent-2{animation-delay:.18s}",
			".octavia-quick[data-running=true] .octavia-quick-tent-3{animation-delay:.09s}",
			".octavia-quick[data-running=true] .octavia-quick-tent-4{animation-delay:.27s}",
			"@media (prefers-reduced-motion:reduce){.octavia-quick-btn:active:not(:disabled):not([aria-disabled=true]){transform:none}.octavia-quick[data-running=true] .octavia-quick-tent{animation:none}.octavia-quick[data-busy=true] .octavia-quick-mark{animation:none}.octavia-quick-desk{transition:none}}",
			".octavia-quick-error{color:var(--dsw-alias-state-error-primary,#d64545);white-space:nowrap;max-width:16em;overflow:hidden;text-overflow:ellipsis}",
			// FE-D1: the host error tokens miss 4.5:1 on the surfaces this status line sits
			// on (light #ec1313 on white = 4.498; dark #f25a5a on the #2c2c2e composer =
			// 4.24). Darker light-theme / lighter dark-theme literals restore margin.
			"body:not([data-ds-dark-theme]) .octavia-quick-error{color:#d61f1f}",
			"body[data-ds-dark-theme] .octavia-quick-error{color:#ff8a8a}",
			// FE-C1: visually hidden hint referenced by aria-describedby; clipped rather
			// than display:none so assistive tech still reads it.
			".octavia-quick-hint{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}",
			// The status region stays mounted for assistive tech (J-c6); while empty it takes no room.
			".octavia-quick-error:empty{display:none}"
		].join("");

		/**
		 * Four arms, one path each: `right` picks the tap direction and the index the
		 * stagger delay, so the pair alternates like hands on a keyboard while the
		 * session is answering. Arms reach for the desk drawn by the same mark.
		 */
		const OCTOPUS_TENTACLES = [
			{ d: "M4.95 8.8C3.5 9.95 2.45 11.6 3 13.35", right: false },
			{ d: "M6.6 9.5C6 11.1 5.75 12.3 6 13.7", right: false },
			{ d: "M9.4 9.5C10 11.1 10.25 12.3 10 13.7", right: true },
			{ d: "M11.05 8.8C12.5 9.95 13.55 11.6 13 13.35", right: true }
		];
		/** Side-on keyboard: the tilt is baked into the outline so no rotated corner
		 * can leave the viewBox and get clipped. */
		const OCTOPUS_DECK = "M4.6 13L11.4 12.4L13.6 15.9H2.4Z";
		/** Key gaps cut through the top edge: at 16px the silhouette has to read as keys. */
		const OCTOPUS_KEY_GAPS = ["M7.15 11.9v2.1", "M9.35 11.7v2.1"];

				/**
		 * Mask ids are document-global: two pills in one document would otherwise share
		 * one mask and the second mark would borrow the first's holes. One lazily
		 * allocated number per mount keeps them apart.
		 */
		let octaviaMarkSeq = 0;
		/** FE-C1: description ids use their own per-mount counter, shared by every pill. */
		let octaviaHintSeq = 0;

		function OctopusMark() {
			const seqRef = React.useRef(void 0);
			if (seqRef.current === void 0) seqRef.current = (octaviaMarkSeq += 1);
			const eyesId = "octavia-quick-eyes-" + seqRef.current;
			const keysId = "octavia-quick-keys-" + seqRef.current;
			return h("svg", {
				width: 16,
				height: 16,
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": true,
				// Split into one path per tentacle: while the session runs, each taps in turn.
				children: [
					// Eyes are punched out of the mantle with a mask, so they stay true holes
					// (the pill background shows through) in both light and dark themes.
					h("mask", {
						id: eyesId,
						maskUnits: "userSpaceOnUse",
						x: 0,
						y: 0,
						width: 16,
						height: 16,
						children: [
							h("rect", { x: 0, y: 0, width: 16, height: 16, fill: "#fff" }),
							h("circle", { cx: 6.4, cy: 6, r: .95, fill: "#000" }),
							h("circle", { cx: 9.6, cy: 6, r: .95, fill: "#000" })
						]
					}),
					h("path", {
						mask: "url(#" + eyesId + ")",
						fill: "currentColor",
						d: "M8 1.7c2.6 0 4.35 1.9 4.35 4.2 0 1.6-.7 2.8-1.55 3.45-.75.6-1.7.8-2.8.8s-2.05-.2-2.8-.8C4.35 8.7 3.65 7.5 3.65 5.9 3.65 3.6 5.4 1.7 8 1.7z"
					}),
					// A tilted trapezoid reads as a keyboard seen from the side, not a bar. The
					// key gaps are cut through the top edge with a mask: at 16px the silhouette
					// has to carry the shape, interior detail would blur away.
					h("mask", {
						id: keysId,
						maskUnits: "userSpaceOnUse",
						x: 0,
						y: 0,
						width: 16,
						height: 16,
						children: [
							h("rect", { x: 0, y: 0, width: 16, height: 16, fill: "#fff" }),
							...OCTOPUS_KEY_GAPS.map((gap) => h("path", {
								key: gap,
								d: gap,
								stroke: "#000",
								strokeWidth: .9,
								strokeLinecap: "round"
							}))
						]
					}),
					h("g", {
						className: "octavia-quick-desk",
						children: h("path", {
							mask: "url(#" + keysId + ")",
							fill: "currentColor",
							opacity: .62,
							d: OCTOPUS_DECK
						})
					}),
					// The desk paints BEFORE the arms: the tentacle tips have to rest on the
					// keys, not vanish behind the slab - that is the typing read.
					...OCTOPUS_TENTACLES.map((tentacle, index) => h("path", {
						key: tentacle.d,
						className: "octavia-quick-tent " + (tentacle.right ? "octavia-quick-tent-r" : "octavia-quick-tent-l") + " octavia-quick-tent-" + (index + 1),
						d: tentacle.d,
						stroke: "currentColor",
						strokeWidth: 1.25,
						strokeLinecap: "round"
					}))
				]
			});
		}

		function octaviaHint(face, state, restoreLabel, running) {
			// J5: while answering the accessible name already says quick.running; the
			// description and tooltip carry complementary text instead of repeating it.
			if (running) return face.t("quick.hint.running");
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
			// FE-C1: one description id per mounted pill, allocated lazily like the mask ids.
			const hintRef = React.useRef(void 0);
			if (hintRef.current === void 0) hintRef.current = (octaviaHintSeq += 1);
			const hintId = "octavia-quick-hint-" + hintRef.current;
			const { state, restoreLabel, busy, error, running, engaged } = snapshot;
			// Only an octavia answer moves the arms: a blank (switchable) session or a started
			// session whose preset really is octavia. Any other session leaves the mark at rest.
			const typing = running === true && (state === "on" || engaged === true);
			// While a started session answers, octavia being its preset still reads as "on".
			const on = state === "on" || (state === "locked" && engaged === true);
			// H5: on-but-sole is shown as a disabled state instead of vanishing.
			const switchable = state === "off" || (state === "on" && restoreLabel !== "");
			const actionable = !busy && switchable;
			// A started session cannot switch presets, so the lever hides again - except
			// while octavia is answering, which is when the arms have something to show.
			if (state === "missing" || state === "loading" || (state === "locked" && !typing)) {
				return null;
			}
			const errorText = error === void 0
				? void 0
				: error.kind === "locked"
					? face.t("quick.failed.locked")
					: error.kind === "missing"
						? face.t("quick.failed.missing")
						: error.kind === "targetMissing"
							? face.t("quick.failed.targetMissing", { preset: error.preset })
								: error.kind === "timeout"
									? face.t("quick.failed.timeout")
									: face.t("quick.failed.failed", { reason: error.reason });
			const toggle = () => {
				if (!actionable) return;
				if (on) face.push();
				else face.pull();
			};
			const hint = octaviaHint(face, state, restoreLabel, typing);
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
						// The tooltip lives on the wrapper: while the lever is disabled the button
						// swallows no hover (pointer-events:none) and shows no title of its own.
						title: hint,
						"data-state": on ? "on" : state,
						"data-busy": busy ? "true" : void 0,
						"data-running": typing ? "true" : void 0
					},
					h(
						"button",
						{
							type: "button",
							role: "switch",
							"aria-checked": on,
							// A switch reading alone cannot say "answering": while the arms tap the
							// accessible name carries that instead of the toggle instruction. The tooltip
							// lives on the wrapper span, which is not disabled.
							// J-c6: the accessible name follows the visible state instead of always
							// reading as the toggle instruction.
							"aria-label": typing
								? face.t("quick.running")
								: state === "on" && restoreLabel === ""
									? face.t("quick.hint.sole")
									: face.t("quick.a11y"),
							// FE-C1: the wrapper title is not an accessible description; the hidden
							// span below carries the same hint through aria-describedby.
							"aria-describedby": hintId,
							"aria-busy": busy,
							className: "octavia-quick-btn",
							// J4: only a permanently un-switchable lever uses the native disabled attribute;
							// a busy toggle stays focusable (aria-disabled + guarded onClick) so a keyboard
							// user does not lose focus after every switch.
							disabled: !switchable,
							"aria-disabled": !actionable ? true : void 0,
							onClick: toggle
						},
						h("span", { className: "octavia-quick-mark", "aria-hidden": true }, h(OctopusMark)),
						h("span", { className: "octavia-quick-label" },
							busy ? face.t("quick.busy") : face.t("quick.name"))
					),
					// FE-C1: clipped, never display:none, so assistive tech can read it.
					h("span", { id: hintId, className: "octavia-quick-hint" }, hint),
					// J-c6: the status region is always mounted so assistive tech can find it;
					// CSS `:empty` keeps the bare region invisible when there is no error.
					h(
						"span",
						{
							className: "octavia-quick-error",
							role: "status",
							"aria-live": "polite",
							title: errorText === void 0 ? void 0 : errorText
						},
						errorText === void 0 ? "" : errorText
					)
				)
			);
		}
		//#endregion

		//#region plugin
		/**
		 * Declare both `remote` and `remote:agentPresets`; a nested service does not
		 * inject its parent. Since DSH 0.4.0 the associated service key uses `:`
		 * (property access stays `ctx.remote.agentPresets`).
		 */
		const inject = [
			"slots",
			"locale",
			"sessions",
			"remote",
			"remote:agentPresets"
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
