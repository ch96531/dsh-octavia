#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * One-click packaging: bump (optional) -> validate -> npm pack -> verify tarball.
 * Thin wrapper around scripts/build-package.mjs so the next version is picked
 * automatically instead of typed by hand.
 *
 * Usage:
 *   node scripts/pack.mjs             bump patch (0.2.0 -> 0.2.1), pack
 *   node scripts/pack.mjs --minor     bump minor (0.2.0 -> 0.3.0), pack
 *   node scripts/pack.mjs --major     bump major
 *   node scripts/pack.mjs --keep      pack the current version, no bump
 *   node scripts/pack.mjs --dry-run   report only (bumps as a "would" message)
 *   extra flags (--version, --tag, --registry, --publish) are forwarded to
 *   build-package.mjs; --version wins over the automatic bump.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, "..");
const buildScript = join(scriptDir, "build-package.mjs");
const packageJsonPath = join(rootDir, "package.json");

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;
const BUMP = { "--major": "major", "--minor": "minor", "--patch": "patch" };

function bumpNext(current, level) {
	const match = current.match(SEMVER);
	if (!match) {
		console.error("[pack] package.json version is not semver: " + current);
		process.exit(1);
	}
	const major = Number(match[1]);
	const minor = Number(match[2]);
	const patch = Number(match[3]);
	// Any prerelease bumps to the next stable line of the same base.
	if (level === "major") return (major + 1) + ".0.0";
	if (level === "minor") return major + "." + (minor + 1) + ".0";
	if (match[4]) return major + "." + minor + "." + patch; // 0.3.0-rc.1 -> 0.3.0
	return major + "." + minor + "." + (patch + 1);
}

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (flag) => {
	const index = args.indexOf(flag);
	return index === -1 || args[index + 1] === undefined || args[index + 1].startsWith("--")
		? undefined
		: args[index + 1];
};

const forward = args.filter((arg) => !(arg in BUMP) && arg !== "--keep");
const level = args.map((arg) => BUMP[arg]).find(Boolean);
const keep = has("--keep");
const dryRun = has("--dry-run");
const packaged = valueOf("--version");
const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
const current = String(packageJson.version || "");

let target = packaged;
if (packaged === undefined && !keep) {
	target = bumpNext(current, level || "patch");
	const reason = level ? "--" + level : "default patch";
	console.log("[pack] " + reason + ": " + current + " -> " + target + (dryRun ? " (dry run)" : ""));
	// The bump itself is done by build-package.mjs so validation stays in one place.
	forward.push("--version", target);
} else if (dryRun && packaged === undefined) {
	console.log("[pack] --keep: version stays " + current);
}

try {
	execFileSync(process.execPath, [buildScript].concat(forward), { cwd: rootDir, stdio: "inherit" });
} catch (error) {
	process.exit(error && Number.isInteger(error.status) ? error.status : 1);
}
