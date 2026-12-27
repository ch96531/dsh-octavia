#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * Syntax-check every JavaScript source file with `node --check` (J-d8).
 * Covers lib/*.js, presets/octavia/*.mjs, scripts/*.mjs and tests/*.mjs + tests/*.js.
 * Exits 1 and names the failing files; otherwise prints the checked count.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, "..");

const GROUPS = [
	{ dir: "lib", extensions: [".js"] },
	{ dir: "presets/octavia", extensions: [".mjs"] },
	{ dir: "scripts", extensions: [".mjs"] },
	{ dir: "tests", extensions: [".mjs", ".js"] }
];

function listFiles(dir, extensions) {
	const absolute = join(rootDir, dir);
	if (!existsSync(absolute)) return [];
	return readdirSync(absolute, { withFileTypes: true })
		.filter(function (entry) {
			return entry.isFile() && extensions.some(function (extension) { return entry.name.endsWith(extension); });
		})
		.map(function (entry) { return join(absolute, entry.name); })
		.sort();
}

const files = GROUPS.flatMap(function (group) { return listFiles(group.dir, group.extensions); });
const failures = [];
for (const file of files) {
	const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
	if (result.status !== 0) {
		failures.push({ file, status: result.status, output: (result.stderr || result.stdout || "").trim() });
	}
}

if (files.length === 0) {
	console.error("[check-syntax] no source files found");
	process.exit(1);
}
if (failures.length > 0) {
	for (const failure of failures) {
		console.error("[check-syntax] FAIL " + relative(rootDir, failure.file) + " (exit " + failure.status + ")\n" + failure.output);
	}
	console.error("[check-syntax] " + failures.length + " of " + files.length + " files failed syntax check");
	process.exit(1);
}
console.log("[check-syntax] ok: " + files.length + " files checked");
