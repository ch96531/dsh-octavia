// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Behavioral tests for lib/client.js: review findings H2, H5, H6, J-c1..J-c8.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const source = readFileSync(resolve(root, "lib/client.js"), "utf8");

// Load the real browser module through the same __ModuleLoader__ shim the client uses.
let definition;
const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
const previousWindow = globalThis.window;
globalThis.window = { __ModuleLoader__: { load(def) { definition = def; } } };
try {
	new Function(source)();
} finally {
	if (hadWindow) globalThis.window = previousWindow;
	else delete globalThis.window;
}
assert.ok(definition !== undefined, "lib/client.js registers with __ModuleLoader__");

// Minimal React stand-in: enough to call the component as a pure vnode function.
const fakeReact = {
	Fragment: Symbol("react.fragment"),
	createElement(type, props, ...children) {
		return {
			type,
			props: props ?? {},
			children: children.length <= 1 ? children[0] : children
		};
	},
	useRef(initial) { return { current: initial }; },
	useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot(); }
};
const mod = definition.factory((name) => {
	if (name === "react") return fakeReact;
	throw new Error("unexpected require: " + name);
});
const { NS, OctaviaQuickController, OctaviaQuick, apply } = mod;

const octavia = { id: "octavia", name: "octavia" };
const standard = { id: "standard", name: "Standard" };
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
async function waitFor(check, timeout = 1500) {
	const started = Date.now();
	while (!check()) {
		if (Date.now() - started > timeout) throw new Error("timed out waiting for condition");
		await sleep(2);
	}
}

function makeList(byId = {}) {
	let snapshot = { byId: { ...byId } };
	const listeners = new Set();
	const emit = () => { for (const listener of [...listeners]) listener(); };
	return {
		subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
		getSnapshot: () => snapshot,
		setSession(id, row) {
			const next = { ...snapshot.byId };
			if (row === void 0) delete next[id]; else next[id] = row;
			snapshot = { byId: next };
			emit();
		}
	};
}

function makeRemote(agentPresets) {
	const handlers = new Map();
	const events = [];
	const remote = {
		$on(event, listener) {
			events.push(event);
			if (!handlers.has(event)) handlers.set(event, []);
			const list = handlers.get(event);
			list.push(listener);
			return () => {
				const index = list.indexOf(listener);
				if (index >= 0) list.splice(index, 1);
			};
		},
		emit(event, ...args) {
			for (const listener of [...(handlers.get(event) ?? [])]) listener(...args);
		},
		agentPresets
	};
	return { remote, handlers, events };
}

function makeCtx({ list, remote, on = true }) {
	const dictionaries = {};
	const events = [];
	const handlers = new Map();
	const effects = [];
	let registered;
	const ctx = {
		sessions: { list },
		remote,
		logger: { warn() {} },
		locale: {
			register(ns, dicts) { dictionaries[ns] = dicts; return () => {}; },
			bind(ns) {
				return (key, vars) => {
					const dict = dictionaries[ns]?.zh ?? {};
					let text = dict[key] ?? key;
					if (vars !== void 0) {
						for (const [name, value] of Object.entries(vars)) text = text.replace("{" + name + "}", String(value));
					}
					return text;
				};
			}
		},
		slots: {
			inject(name, callback) { callback(); return () => {}; },
			register(config) { registered = config; return () => {}; }
		},
		effect(fn) {
			const disposer = fn();
			if (typeof disposer === "function") effects.push(disposer);
		}
	};
	if (on) {
		ctx.on = (event, handler) => {
			events.push(event);
			if (!handlers.has(event)) handlers.set(event, []);
			const list = handlers.get(event);
			list.push(handler);
			return () => {
				const index = list.indexOf(handler);
				if (index >= 0) list.splice(index, 1);
			};
		};
	}
	return {
		ctx,
		dictionaries,
		events,
		handlers,
		registered: () => registered,
		dispose() {
			for (const disposer of effects.splice(0).reverse()) disposer();
		}
	};
}

function setupPlugin({ byId = {}, agentPresets, on = true }) {
	const list = makeList(byId);
	const { remote, handlers, events } = makeRemote(agentPresets);
	const env = makeCtx({ list, remote, on });
	apply(env.ctx);
	return { list, env, handlers, events, face: (sessionId) => env.registered().inject(sessionId) };
}

function findAll(node, predicate, out = []) {
	if (node === null || node === void 0) return out;
	if (Array.isArray(node)) {
		for (const child of node) findAll(child, predicate, out);
		return out;
	}
	if (typeof node !== "object") return out;
	if (predicate(node)) out.push(node);
	findAll(node.children, predicate, out);
	return out;
}
function nodeText(node) {
	if (typeof node === "string") return node;
	if (node === null || node === void 0) return "";
	if (Array.isArray(node)) return node.map(nodeText).join("");
	return nodeText(node.children);
}
function render(face) {
	return OctaviaQuick(face);
}
function errorNode(tree) {
	return findAll(tree, (node) => node.props?.className === "octavia-quick-error")[0];
}

test("H2: connection/reset is subscribed and reloads after the retry budget is exhausted", async () => {
	let offline = true;
	const calls = [];
	const { remote, events: remoteEvents } = makeRemote({
		async list() {
			calls.push("list");
			return offline
				? { ok: false, error: { code: "gateway/internal", message: "offline" } }
				: { ok: true, value: { presets: [octavia, standard] } };
		},
		async select() { return { ok: true, value: "octavia" }; }
	});
	const env = makeCtx({ list: makeList({}), remote });
	const c = new OctaviaQuickController(env.ctx, { retryDelayMs: 2, retryMaxDelayMs: 2, retryMaxAttempts: 2, missingRetryMaxAttempts: 2, listTimeoutMs: 200 });
	c.start();
	await waitFor(() => calls.length === 3);
	await sleep(15);
	assert.equal(calls.length, 3, "initial attempt + retryMaxAttempts=2");
	assert.equal(c.rows, void 0);
	assert.equal(c.retryCount, 2);
	assert.ok(env.events.includes("connection/reset"), "start() subscribes to connection/reset");
	assert.ok(remoteEvents.includes("settings/document-updated"));
	assert.ok(remoteEvents.includes("api-session/status"));
	offline = false;
	const resetHandlers = env.handlers.get("connection/reset") ?? [];
	assert.equal(resetHandlers.length, 1);
	resetHandlers[0]();
	await waitFor(() => c.rows !== void 0);
	assert.deepEqual(c.rows.map((row) => row.id), ["octavia", "standard"]);
	assert.equal(calls.length, 4);
	assert.equal(c.retryCount, 0);
	assert.equal(c.missingRetries, 0);
	c.dispose();
});

test("H5: a throwing remote.$on does not abort start(); the roster still loads", async () => {
	let listCalls = 0;
	let slotRegistered = false;
	const list = makeList({ A: { id: "A", blank: true, projectionValues: { agentPreset: "standard" } } });
	const { remote } = makeRemote({
		async list() {
			listCalls += 1;
			return { ok: true, value: { presets: [octavia, standard] } };
		}
	});
	remote.$on = () => { throw new Error("client api: forwarded events require interactions=answer"); };
	const env = makeCtx({ list, remote, on: false });
	env.ctx.slots.inject = (name, callback) => { const out = callback(); slotRegistered = true; return out; };
	assert.doesNotThrow(() => apply(env.ctx));
	assert.equal(slotRegistered, true);
	const face = env.registered().inject("A");
	await waitFor(() => listCalls === 1 && face.store.getSnapshot().state === "off");
	assert.equal(face.store.getSnapshot().state, "off");
	assert.equal(env.events.length, 0);
	env.dispose();
});

test("H6: a slot sessionId missing from byId is locked and never borrows the main view", async () => {
	const selectCalls = [];
	const list = makeList({ A: { id: "A", blank: true, retainedBy: { mainView: 1 }, projectionValues: { agentPreset: "octavia" } } });
	const { remote } = makeRemote({
		async select(id, target) { selectCalls.push([id, target]); return { ok: true, value: target }; }
	});
	const env = makeCtx({ list, remote });
	const c = new OctaviaQuickController(env.ctx, { listTimeoutMs: 200 });
	c.rows = [octavia, standard];
	assert.equal(c.sessionOf("B"), void 0);
	assert.equal(c.sessionOf(undefined)?.id, "A");
	const face = c.face("B");
	const snap = face.store.getSnapshot();
	assert.equal(snap.state, "locked");
	assert.equal(snap.restoreLabel, "");
	await face.push();
	await c.toggle("down", "B");
	assert.deepEqual(selectCalls, []);
	c.dispose();
});

test("J-c1: a session without an agentPreset projection uses composed() as fallback", async () => {
	const composedCalls = [];
	const list = makeList({ A: { id: "A", blank: true } });
	const { remote } = makeRemote({
		async list() { return { ok: true, value: { presets: [octavia, standard] } }; },
		async composed(id) { composedCalls.push(id); return { ok: true, value: "octavia" }; }
	});
	const env = makeCtx({ list, remote });
	const c = new OctaviaQuickController(env.ctx, { retryDelayMs: 2, retryMaxDelayMs: 2, listTimeoutMs: 200 });
	c.start();
	await waitFor(() => c.rows !== void 0);
	const face = c.face("A");
	assert.equal(face.store.getSnapshot().state, "off");
	await waitFor(() => face.store.getSnapshot().state === "on");
	assert.deepEqual(composedCalls, ["A"]);
	assert.equal(c.composedBySession.get("A"), "octavia");
	c.refresh();
	await sleep(10);
	assert.deepEqual(composedCalls, ["A"], "cached fallback is not re-requested");
	assert.equal(face.store.getSnapshot().state, "on");
	list.setSession("A", { id: "A", blank: true, projectionValues: { agentPreset: "standard" } });
	assert.equal(c.composedBySession.has("A"), false, "a projection supersedes the fallback cache");
	assert.equal(face.store.getSnapshot().state, "off");
	assert.deepEqual(composedCalls, ["A"]);
	c.dispose();
});

test("J-c2: select() result.value is adopted immediately in both directions", async () => {
	const selectCalls = [];
	const list = makeList({ A: { id: "A", blank: true } });
	const { remote } = makeRemote({
		async list() { return { ok: true, value: { presets: [octavia, { ...standard, isDefault: true }] } }; },
		async select(id, target) { selectCalls.push([id, target]); return { ok: true, value: target }; }
	});
	const env = makeCtx({ list, remote });
	const c = new OctaviaQuickController(env.ctx, { retryDelayMs: 2, retryMaxDelayMs: 2, listTimeoutMs: 200 });
	c.start();
	await waitFor(() => c.rows !== void 0);
	const face = c.face("A");
	assert.equal(face.store.getSnapshot().state, "off");
	await face.pull();
	let snap = face.store.getSnapshot();
	assert.equal(snap.state, "on");
	assert.equal(snap.busy, false);
	assert.equal(snap.error, void 0);
	assert.equal(c.composedBySession.get("A"), "octavia");
	assert.deepEqual(selectCalls, [["A", "octavia"]]);
	await face.push();
	snap = face.store.getSnapshot();
	assert.equal(snap.state, "off");
	assert.equal(snap.busy, false);
	assert.deepEqual(selectCalls, [["A", "octavia"], ["A", "standard"]]);
	assert.equal(c.composedBySession.get("A"), "standard");
	assert.equal(list.getSnapshot().byId.A.projectionValues, void 0, "state did not depend on a list projection update");
	c.dispose();
});

test("J-c2: select commit wins over a stale list projection without waiting for the list", async () => {
	const list = makeList({ A: { id: "A", blank: true, projectionValues: { agentPreset: "standard" } } });
	const { remote } = makeRemote({
		async list() { return { ok: true, value: { presets: [octavia, standard] } }; },
		async select() { return { ok: true, value: "octavia" }; }
	});
	const env = makeCtx({ list, remote });
	const c = new OctaviaQuickController(env.ctx, { retryDelayMs: 2, retryMaxDelayMs: 2, listTimeoutMs: 200 });
	c.start();
	await waitFor(() => c.rows !== void 0);
	const face = c.face("A");
	assert.equal(face.store.getSnapshot().state, "off");
	await face.pull();
	assert.equal(face.store.getSnapshot().state, "on", "committed value is shown before the list catches up");
	assert.equal(c.composedBySession.get("A"), "octavia");
	assert.equal(list.getSnapshot().byId.A.projectionValues.agentPreset, "standard", "list projection is still stale");
	// H4: any unrelated refresh (settings/status/list event) before the projection
	// catches up must keep the committed value instead of flipping back to "off".
	c.refresh();
	assert.equal(face.store.getSnapshot().state, "on", "commit still wins after an unrelated refresh with a stale projection");
	assert.equal(c.composedBySession.get("A"), "octavia");
	c.dispose();
});
test("J-c5: a missing restore target reports targetMissing with its label", async () => {
	let selectCount = 0;
	const plugin = setupPlugin({
		byId: { A: { id: "A", blank: true, projectionValues: { agentPreset: "standard" } } },
		agentPresets: {
			async list() { return { ok: true, value: { presets: [octavia, standard] } }; },
			async select() {
				selectCount += 1;
				if (selectCount === 1) return { ok: true, value: "octavia" };
				return { ok: false, error: { code: "agent-preset/not-found", message: "gone" } };
			}
		}
	});
	const face = plugin.face("A");
	await waitFor(() => face.store.getSnapshot().state === "off");
	await face.pull();
	assert.equal(face.store.getSnapshot().state, "on");
	plugin.list.setSession("A", { id: "A", blank: true, projectionValues: { agentPreset: "octavia" } });
	assert.equal(face.store.getSnapshot().state, "on");
	await face.push();
	const snap = face.store.getSnapshot();
	assert.deepEqual(snap.error, { kind: "targetMissing", preset: "Standard" });
	assert.equal(snap.busy, false);
	const status = errorNode(render(face));
	assert.equal(nodeText(status), "切回目标 Standard 已不可用");
	assert.equal(status.props.title, "切回目标 Standard 已不可用");
	plugin.env.dispose();
});

test("J-c5: a not-found for octavia itself still reports missing", async () => {
	const plugin = setupPlugin({
		byId: { A: { id: "A", blank: true, projectionValues: { agentPreset: "standard" } } },
		agentPresets: {
			async list() { return { ok: true, value: { presets: [octavia, standard] } }; },
			async select() { return { ok: false, error: { code: "agent-preset/not-found" } }; }
		}
	});
	const face = plugin.face("A");
	await waitFor(() => face.store.getSnapshot().state === "off");
	await face.pull();
	const snap = face.store.getSnapshot();
	assert.deepEqual(snap.error, { kind: "missing" });
	const status = errorNode(render(face));
	assert.equal(nodeText(status), "octavia 预设不可用");
	plugin.env.dispose();
});

test("J-c6: sole-preset aria-label and the persistent status region", async () => {
	const plugin = setupPlugin({
		byId: { A: { id: "A", blank: true, projectionValues: { agentPreset: "octavia" } } },
		agentPresets: {
			async list() { return { ok: true, value: { presets: [octavia] } }; }
		}
	});
	const face = plugin.face("A");
	await waitFor(() => face.store.getSnapshot().state === "on");
	const snap = face.store.getSnapshot();
	assert.equal(snap.restoreLabel, "");
	let tree = render(face);
	let button = findAll(tree, (node) => node.type === "button")[0];
	assert.ok(button);
	assert.equal(button.props["aria-label"], face.t("quick.hint.sole"));
	assert.equal(button.props["aria-label"], "当前已是 octavia，且没有可切回的预设");
	assert.equal(button.props.disabled, true);
	let status = errorNode(tree);
	assert.ok(status, "status span is rendered even without an error");
	assert.equal(status.props.role, "status");
	assert.equal(status.props["aria-live"], "polite");
	assert.equal(status.props.title, void 0);
	assert.equal(nodeText(status), "");
	face.store.set({ ...snap, running: true });
	tree = render(face);
	button = findAll(tree, (node) => node.type === "button")[0];
	assert.equal(button.props["aria-label"], face.t("quick.running"));
	face.store.set({ ...face.store.getSnapshot(), running: false, error: { kind: "targetMissing", preset: "Standard" } });
	tree = render(face);
	status = errorNode(tree);
	assert.equal(status.props.role, "status");
	assert.equal(status.props["aria-live"], "polite");
	assert.equal(nodeText(status), "切回目标 Standard 已不可用");
	assert.equal(status.props.title, "切回目标 Standard 已不可用");
	plugin.env.dispose();
});

test("J-c3: a settings event during an in-flight list triggers a second load", async () => {
	const listCalls = [];
	let resolveFirst;
	const { remote } = makeRemote({
		list() {
			const index = listCalls.length;
			listCalls.push(index);
			if (index === 0) return new Promise((resolveFirstList) => { resolveFirst = resolveFirstList; });
			return Promise.resolve({ ok: true, value: { presets: [octavia, standard] } });
		}
	});
	const env = makeCtx({ list: makeList({}), remote });
	const c = new OctaviaQuickController(env.ctx, { listTimeoutMs: 500, retryDelayMs: 5, retryMaxDelayMs: 5, retryMaxAttempts: 2 });
	c.start();
	await waitFor(() => listCalls.length === 1 && resolveFirst !== void 0);
	assert.equal(c.loading, true);
	remote.emit("settings/document-updated", "agent-preset-registry");
	assert.equal(listCalls.length, 1, "in-flight load must not race a second list()");
	assert.equal(c.loading, true);
	resolveFirst({ ok: false, error: { code: "gateway/internal", message: "offline" } });
	await waitFor(() => listCalls.length === 2 && c.rows !== void 0);
	assert.deepEqual(c.rows.map((row) => row.id), ["octavia", "standard"]);
	await sleep(15);
	assert.equal(listCalls.length, 2, "the pending retry timer from the failed first load was cleared");
	remote.emit("settings/document-updated", "agent-preset-registry");
	await waitFor(() => listCalls.length === 3);
	c.dispose();
});

test("J-c8: list() is bounded by listTimeoutMs and a timeout retries until the roster loads", async () => {
	const listCalls = [];
	const { remote } = makeRemote({
		list() {
			listCalls.push(listCalls.length);
			if (listCalls.length === 1) return new Promise(() => {});
			return Promise.resolve({ ok: true, value: { presets: [octavia, standard] } });
		}
	});
	const env = makeCtx({ list: makeList({}), remote });
	const c = new OctaviaQuickController(env.ctx, { listTimeoutMs: 8, retryDelayMs: 5, retryMaxDelayMs: 5, retryMaxAttempts: 3, missingRetryMaxAttempts: 2 });
	c.start();
	await waitFor(() => listCalls.length === 2 && c.rows !== void 0);
	assert.deepEqual(c.rows.map((row) => row.id), ["octavia", "standard"]);
	assert.equal(c.loading, false);
	assert.equal(c.retryCount, 0);
	await sleep(15);
	assert.equal(listCalls.length, 2, "success with octavia stops retrying");
	c.dispose();
});

test("J-c8: missing-octavia retries use their own budget", async () => {
	const listCalls = [];
	const { remote } = makeRemote({
		async list() { listCalls.push(listCalls.length); return { ok: true, value: { presets: [standard] } }; }
	});
	const env = makeCtx({ list: makeList({}), remote });
	const c = new OctaviaQuickController(env.ctx, { retryDelayMs: 2, retryMaxDelayMs: 2, retryMaxAttempts: 10, missingRetryMaxAttempts: 2, listTimeoutMs: 200 });
	c.start();
	await waitFor(() => listCalls.length === 3);
	await sleep(15);
	assert.equal(listCalls.length, 3, "initial load + missingRetryMaxAttempts=2");
	assert.equal(c.missingRetries, 2);
	assert.equal(c.retryCount, 0, "missing retries do not consume the error budget");
	c.dispose();
});

test("H6/H2 regression: only an undefined sessionId falls back to main view; dispose unsubscribes", async () => {
	const selectCalls = [];
	const list = makeList({ A: { id: "A", blank: true, retainedBy: { mainView: 1 }, projectionValues: { agentPreset: "octavia" } } });
	const { remote } = makeRemote({
		async list() { return { ok: true, value: { presets: [octavia, standard] } }; },
		async select(id, target) { selectCalls.push([id, target]); return { ok: true, value: target }; }
	});
	const env = makeCtx({ list, remote });
	const c = new OctaviaQuickController(env.ctx, { retryDelayMs: 2, retryMaxDelayMs: 2, listTimeoutMs: 200 });
	c.start();
	await waitFor(() => c.rows !== void 0);
	assert.equal(c.sessionOf("B"), void 0);
	assert.equal(c.sessionOf(undefined)?.id, "A");
	const face = c.face(undefined);
	assert.equal(face.sessionId, "");
	assert.equal(face.store.getSnapshot().state, "on");
	await face.push();
	assert.deepEqual(selectCalls, [["A", "standard"]]);
	assert.equal(face.store.getSnapshot().state, "off");
	assert.equal((env.handlers.get("connection/reset") ?? []).length, 1);
	c.face("ghost");
	assert.equal(c.stores.size, 2);
	c.previousBySession.set("ghost", "standard");
	c.composedBySession.set("ghost", "octavia");
	c.dispose();
	assert.equal(c.disposed, true);
	assert.equal(c.stores.size, 0);
	assert.equal(c.previousBySession.size, 0);
	assert.equal(c.composedBySession.size, 0);
	for (const [event, handlers] of env.handlers) assert.equal(handlers.length, 0, "disposer removed " + event);
	assert.equal(env.handlers.get("connection/reset").length, 0);
	await sleep(10);
	assert.equal(selectCalls.length, 1, "no work happens after dispose");
});

test("J-c4: refresh prunes unmounted stores and stale maps; dispose clears everything", () => {
	const list = makeList({ A: { id: "A", blank: true } });
	const { remote } = makeRemote({ async list() { return { ok: true, value: { presets: [octavia, standard] } }; } });
	const env = makeCtx({ list, remote });
	const c = new OctaviaQuickController(env.ctx, { listTimeoutMs: 200 });
	c.rows = [octavia, standard];
	const faceA = c.face("A");
	const unsubscribeA = faceA.store.subscribe(() => {});
	assert.equal(faceA.store.subscriberCount, 1);
	const faceGhost = c.face("ghost");
	assert.equal(faceGhost.store.subscriberCount, 0);
	const faceKept = c.face("kept");
	const unsubscribeKept = faceKept.store.subscribe(() => {});
	c.previousBySession.set("A", "standard");
	c.previousBySession.set("ghost", "standard");
	c.composedBySession.set("A", "octavia");
	c.composedBySession.set("ghost", "octavia");
	c.refresh();
	assert.equal(c.stores.has("A"), true);
	assert.equal(c.stores.has("ghost"), false, "unsubscribed store for a vanished session is pruned");
	assert.equal(c.stores.has("kept"), true, "subscribed store is kept");
	assert.equal(c.previousBySession.has("ghost"), false);
	assert.equal(c.previousBySession.has("A"), true);
	assert.equal(c.composedBySession.has("ghost"), false);
	assert.equal(c.composedBySession.has("A"), true);
	unsubscribeKept();
	assert.equal(faceKept.store.subscriberCount, 0);
	c.refresh();
	assert.equal(c.stores.has("kept"), false, "now-unsubscribed store is pruned");
	unsubscribeA();
	c.dispose();
	assert.equal(c.stores.size, 0);
	assert.equal(c.previousBySession.size, 0);
	assert.equal(c.composedBySession.size, 0);
});

test("J-c7: the dead web-ui-octavia roster id is gone; unrelated settings do not reload", async () => {
	assert.equal(source.includes("web-ui-octavia"), false);
	const listCalls = [];
	const { remote } = makeRemote({ async list() { listCalls.push(listCalls.length); return { ok: true, value: { presets: [octavia] } }; } });
	const env = makeCtx({ list: makeList({}), remote });
	const c = new OctaviaQuickController(env.ctx, { listTimeoutMs: 200 });
	c.start();
	await waitFor(() => c.rows !== void 0);
	assert.equal(listCalls.length, 1);
	remote.emit("settings/document-updated", "unrelated");
	await sleep(10);
	assert.equal(listCalls.length, 1);
	remote.emit("settings/document-updated", "octavia");
	await waitFor(() => listCalls.length === 2);
	c.dispose();
});

test("FE-B1: a composed() that never settles times out, releases in-flight, and is retried by the next event", async () => {
	const composedCalls = [];
	const { remote } = makeRemote({
		async list() { return { ok: true, value: { presets: [octavia, standard] } }; },
		composed(id) {
			composedCalls.push(id);
			if (composedCalls.length === 1) return new Promise(() => {});
			return Promise.resolve({ ok: true, value: "octavia" });
		}
	});
	const env = makeCtx({ list: makeList({ A: { id: "A", blank: true } }), remote });
	const c = new OctaviaQuickController(env.ctx, { listTimeoutMs: 200, composedTimeoutMs: 10, retryDelayMs: 5, retryMaxDelayMs: 5 });
	c.start();
	await waitFor(() => c.rows !== void 0);
	const face = c.face("A");
	await waitFor(() => composedCalls.length === 1);
	assert.equal(c.composedInFlight.has("A"), true, "the hanging composed() is tracked in flight");
	await waitFor(() => c.composedInFlight.size === 0, 1000);
	assert.deepEqual(composedCalls, ["A"], "a timeout alone does not start polling");
	await sleep(20);
	assert.deepEqual(composedCalls, ["A"], "no retry happens without a refresh-triggering event");
	remote.emit("api-session/status");
	await waitFor(() => composedCalls.length === 2);
	await waitFor(() => face.store.getSnapshot().state === "on");
	assert.equal(c.composedBySession.get("A"), "octavia");
	assert.deepEqual(composedCalls, ["A", "A"]);
	c.dispose();
});

test("FE-B1: a null composed() result is negatively cached so spaced events do not re-request it", async () => {
	const composedCalls = [];
	const { remote } = makeRemote({
		async list() { return { ok: true, value: { presets: [octavia, standard] } }; },
		async composed(id) { composedCalls.push(id); return { ok: true, value: null }; }
	});
	const env = makeCtx({ list: makeList({ A: { id: "A", blank: true } }), remote });
	const c = new OctaviaQuickController(env.ctx, { listTimeoutMs: 200, composedTimeoutMs: 50 });
	c.start();
	await waitFor(() => c.rows !== void 0);
	const face = c.face("A");
	await waitFor(() => c.composedBySession.has("A"));
	assert.equal(c.composedBySession.get("A"), null, "null is cached as an answered 'no preset composed'");
	await waitFor(() => face.store.getSnapshot().state === "off");
	for (let i = 0; i < 3; i += 1) {
		remote.emit("api-session/status");
		await sleep(8);
	}
	remote.emit("settings/document-updated", "octavia");
	await sleep(30);
	assert.deepEqual(composedCalls, ["A"], "negative cache survives repeated events and refreshes");
	assert.equal(c.composedBySession.get("A"), null);
	assert.equal(face.store.getSnapshot().state, "off", "a null composed result is not shown as the octavia preset");
	assert.equal(face.store.getSnapshot().engaged, false);
	c.dispose();
});

test("FE-B1: failed composed() responses clear in-flight without caching and are retried on the next event", async () => {
	const composedCalls = [];
	let step = 0;
	const { remote } = makeRemote({
		async list() { return { ok: true, value: { presets: [octavia, standard] } }; },
		composed(id) {
			composedCalls.push(id);
			step += 1;
			if (step === 1) throw new Error("composed offline");
			if (step === 2) return { ok: false, error: { code: "gateway/internal", message: "offline" } };
			return { ok: true, value: "octavia" };
		}
	});
	const env = makeCtx({ list: makeList({ A: { id: "A", blank: true } }), remote });
	const c = new OctaviaQuickController(env.ctx, { listTimeoutMs: 200, composedTimeoutMs: 50, retryDelayMs: 2, retryMaxDelayMs: 2 });
	c.start();
	await waitFor(() => c.rows !== void 0);
	const face = c.face("A");
	await waitFor(() => composedCalls.length === 1 && c.composedInFlight.size === 0);
	assert.equal(c.composedBySession.has("A"), false, "a thrown composed() is not cached");
	remote.emit("api-session/status");
	await waitFor(() => composedCalls.length === 2 && c.composedInFlight.size === 0);
	assert.equal(c.composedBySession.has("A"), false, "ok:false is not cached");
	remote.emit("api-session/status");
	await waitFor(() => composedCalls.length === 3);
	await waitFor(() => face.store.getSnapshot().state === "on");
	assert.equal(c.composedBySession.get("A"), "octavia");
	assert.deepEqual(composedCalls, ["A", "A", "A"]);
	c.dispose();
});

test("FE-C1: the button is described by the current hint through aria-describedby", async () => {
	const plugin = setupPlugin({
		byId: {
			A: { id: "A", blank: true, projectionValues: { agentPreset: "standard" } },
			B: { id: "B", blank: true, projectionValues: { agentPreset: "octavia" } },
			C: { id: "C", blank: false, running: true, projectionValues: { agentPreset: "octavia" } }
		},
		agentPresets: {
			async list() { return { ok: true, value: { presets: [octavia, { ...standard, isDefault: true }] } }; }
		}
	});
	const hintOf = (tree) => {
		const button = findAll(tree, (node) => node.type === "button")[0];
		assert.ok(button, "the lever renders a button");
		const id = button.props["aria-describedby"];
		assert.equal(typeof id, "string", "button carries aria-describedby");
		assert.ok(id.startsWith("octavia-quick-hint-"), "hint id is namespaced");
		const target = findAll(tree, (node) => node.props?.id === id)[0];
		assert.ok(target, "aria-describedby resolves inside the rendered tree");
		assert.equal(target.props.className, "octavia-quick-hint");
		assert.equal(target.props["aria-hidden"], undefined, "the description stays exposed to assistive tech");
		return { button, text: nodeText(target) };
	};
	const faceA = plugin.face("A");
	await waitFor(() => faceA.store.getSnapshot().state === "off");
	let tree = render(faceA);
	let { button, text } = hintOf(tree);
	assert.equal(text, faceA.t("quick.hint.pull"));
	assert.equal(text, "启用 octavia 模式");
	assert.equal(button.props["aria-label"], faceA.t("quick.a11y"), "the accessible name branch is unchanged");
	assert.equal(findAll(tree, (node) => node.props?.className === "octavia-quick")[0].props.title, text, "tooltip and description agree");
	faceA.store.set({ ...faceA.store.getSnapshot(), busy: true });
	tree = render(faceA);
	({ button, text } = hintOf(tree));
	assert.equal(text, "启用 octavia 模式", "busy keeps the lever's hint");
	assert.equal(button.props["aria-busy"], true);
	faceA.store.set({ ...faceA.store.getSnapshot(), busy: false });
	const faceB = plugin.face("B");
	await waitFor(() => faceB.store.getSnapshot().state === "on");
	tree = render(faceB);
	({ button, text } = hintOf(tree));
	assert.equal(text, "切回 Standard");
	assert.equal(text, faceB.t("quick.hint.push", { preset: "Standard" }));
	assert.equal(button.props["aria-label"], faceB.t("quick.a11y"));
	const faceC = plugin.face("C");
	await waitFor(() => faceC.store.getSnapshot().state === "locked" && faceC.store.getSnapshot().running === true);
	tree = render(faceC);
	({ button, text } = hintOf(tree));
	// J5: while answering the accessible name is quick.running; the description
	// must carry complementary text instead of announcing the same sentence twice.
	assert.equal(text, faceC.t("quick.hint.running"));
	assert.equal(text, "正在回答，暂不可切换预设");
	assert.notEqual(text, faceC.t("quick.running"), "description does not repeat the accessible name");
	assert.equal(button.props["aria-label"], faceC.t("quick.running"));
	plugin.env.dispose();
});

test("FE-C1: hint ids are namespaced and unique across two rendered instances", async () => {
	const plugin = setupPlugin({
		byId: {
			A: { id: "A", blank: true, projectionValues: { agentPreset: "standard" } },
			B: { id: "B", blank: true, projectionValues: { agentPreset: "standard" } }
		},
		agentPresets: { async list() { return { ok: true, value: { presets: [octavia, standard] } }; } }
	});
	const faceA = plugin.face("A");
	const faceB = plugin.face("B");
	await waitFor(() => faceA.store.getSnapshot().state === "off" && faceB.store.getSnapshot().state === "off");
	const treeA = render(faceA);
	const treeB = render(faceB);
	const idA = findAll(treeA, (node) => node.type === "button")[0].props["aria-describedby"];
	const idB = findAll(treeB, (node) => node.type === "button")[0].props["aria-describedby"];
	assert.equal(typeof idA, "string");
	assert.equal(typeof idB, "string");
	assert.notEqual(idA, idB, "two mounted pills must not share a description id");
	assert.equal(findAll(treeA, (node) => node.props?.id === idA).length, 1);
	assert.equal(findAll(treeB, (node) => node.props?.id === idB).length, 1);
	plugin.env.dispose();
});

test("FE-H1: a failing api-session/status subscription is warned and start() keeps loading", async () => {
	const warnings = [];
	const list = makeList({ A: { id: "A", blank: true, projectionValues: { agentPreset: "standard" } } });
	const { remote, handlers: remoteHandlers } = makeRemote({
		async list() { return { ok: true, value: { presets: [octavia, standard] } }; }
	});
	const originalOn = remote.$on.bind(remote);
	const subscribed = [];
	remote.$on = (event, listener) => {
		subscribed.push(event);
		if (event === "api-session/status") throw new Error("status events are not forwarded");
		return originalOn(event, listener);
	};
	const env = makeCtx({ list, remote });
	env.ctx.logger.warn = (...args) => { warnings.push(args.map(String).join(" ")); };
	assert.doesNotThrow(() => apply(env.ctx));
	const face = env.registered().inject("A");
	await waitFor(() => face.store.getSnapshot().state === "off");
	assert.deepEqual(subscribed, ["settings/document-updated", "api-session/status"]);
	assert.equal(warnings.length, 1, "only the failing subscription warns");
	assert.match(warnings[0], /^\[dsh-octavia\] api-session\/status subscription failed/);
	assert.equal((remoteHandlers.get("settings/document-updated") ?? []).length, 1, "the earlier subscription remains active");
	env.dispose();
});

test("J6: remembered presets are dropped from sessionStorage when the session or roster moves on", async () => {
	// Node has no sessionStorage; a Map-backed shim lets the controller's storage path run.
	const backing = new Map();
	const fakeStorage = {
		getItem: (key) => (backing.has(key) ? backing.get(key) : null),
		setItem: (key, value) => { backing.set(key, String(value)); },
		removeItem: (key) => { backing.delete(key); },
		key: (index) => [...backing.keys()][index] ?? null,
		get length() { return backing.size; }
	};
	const hadStorage = Object.prototype.hasOwnProperty.call(globalThis, "sessionStorage");
	const previousStorage = globalThis.sessionStorage;
	globalThis.sessionStorage = fakeStorage;
	try {
		const list = makeList({ A: { id: "A", blank: true, projectionValues: { agentPreset: "standard" } } });
		const { remote } = makeRemote({
			async list() { return { ok: true, value: { presets: [octavia, standard] } }; },
			async select() { return { ok: true, value: "octavia" }; }
		});
		const env = makeCtx({ list, remote });
		const c = new OctaviaQuickController(env.ctx, { listTimeoutMs: 200 });
		c.start();
		await waitFor(() => c.rows !== void 0);
		// rememberPrevious for a session that stays, and one that leaves the roster.
		c.rememberPrevious("A", "standard");
		c.rememberPrevious("ghost", "standard");
		const prefix = "dsh-octavia:previous-preset";
		assert.equal(backing.get(prefix + "A"), "standard");
		assert.equal(backing.get(prefix + "ghost"), "standard");
		// The roster no longer lists ghost -> its stored entry is swept; A survives.
		c.refresh();
		assert.equal(backing.has(prefix + "ghost"), false, "ghost entry swept by the roster sweep");
		assert.equal(backing.get(prefix + "A"), "standard");
		// A remembered preset that the roster no longer offers is stale: dropped on read.
		backing.set(prefix + "A", "vanished");
		const detected = c.detectPreset("A");
		assert.equal(detected, void 0, "a vanished preset is not restored");
		assert.equal(backing.has(prefix + "A"), false, "stale entry removed on read");
		c.dispose();
	} finally {
		if (hadStorage) globalThis.sessionStorage = previousStorage;
		else delete globalThis.sessionStorage;
	}
});

test("J4: a busy toggle stays focusable (aria-disabled) instead of using the disabled attribute", async () => {
	const plugin = setupPlugin({
		byId: { A: { id: "A", blank: true, projectionValues: { agentPreset: "standard" } } },
		agentPresets: { async list() { return { ok: true, value: { presets: [octavia, standard] } }; } }
	});
	const face = plugin.face("A");
	await waitFor(() => face.store.getSnapshot().state === "off");
	let button = findAll(render(face), (node) => node.type === "button")[0];
	assert.equal(button.props.disabled, false);
	assert.equal(button.props["aria-disabled"], void 0);
	face.store.set({ ...face.store.getSnapshot(), busy: true });
	button = findAll(render(face), (node) => node.type === "button")[0];
	assert.equal(button.props.disabled, false, "a busy button keeps keyboard focus");
	assert.equal(button.props["aria-disabled"], true);
	assert.equal(button.props["aria-busy"], true);
	// Guarded onClick: a click while busy is a no-op.
	const before = plugin.list.getSnapshot().byId.A.projectionValues.agentPreset;
	button.props.onClick();
	assert.equal(plugin.list.getSnapshot().byId.A.projectionValues.agentPreset, before);
	// A permanently un-switchable lever (sole preset) still uses the native disabled attribute.
	const sole = setupPlugin({
		byId: { A: { id: "A", blank: true, projectionValues: { agentPreset: "octavia" } } },
		agentPresets: { async list() { return { ok: true, value: { presets: [octavia] } }; } }
	});
	const soleFace = sole.face("A");
	await waitFor(() => soleFace.store.getSnapshot().state === "on");
	const soleButton = findAll(render(soleFace), (node) => node.type === "button")[0];
	assert.equal(soleButton.props.disabled, true);
	assert.equal(soleButton.props["aria-disabled"], true);
	sole.env.dispose();
	plugin.env.dispose();
});

test("J7: a throw in load()'s tail is reported through warn, not an unhandled rejection", async () => {
	let unhandled = 0;
	const onUnhandled = (reason) => {
		unhandled += 1;
		throw reason;
	};
	process.on("unhandledRejection", onUnhandled);
	const warnings = [];
	const list = makeList({ A: { id: "A", blank: true, projectionValues: { agentPreset: "standard" } } });
	const { remote } = makeRemote({
		async list() { return { ok: true, value: { presets: { not: "an array" } } }; }
	});
	const env = makeCtx({ list, remote });
	env.ctx.logger.warn = (...args) => { warnings.push(args.map(String).join(" ")); };
	try {
		const c = new OctaviaQuickController(env.ctx, { listTimeoutMs: 200, retryMaxAttempts: 0 });
		c.start();
		await waitFor(() => warnings.some((line) => line.includes("load failed")));
		assert.equal(unhandled, 0, "no unhandled rejection from the load() tail");
		c.dispose();
	} finally {
		process.off("unhandledRejection", onUnhandled);
	}
});
