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
 * Any other flag or positional argument is rejected before package.json is
 * touched or npm is called.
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
const BOOLEAN_FLAGS = new Set(["--major", "--minor", "--patch", "--keep", "--dry-run", "--publish"]);
const VALUE_FLAGS = new Set(["--version", "--tag", "--registry"]);

function fail(message) {
	console.error("[pack] ERROR: " + message);
	process.exit(1);
}

/** Validate the CLI before reading or writing package.json (J-d4). */
function parseArgs(argv) {
	const flags = [];
	const values = {};
	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index];
		if (BOOLEAN_FLAGS.has(arg)) {
			flags.push(arg);
			continue;
		}
		if (VALUE_FLAGS.has(arg)) {
			const value = argv[index + 1];
			if (value === undefined || value === "" || value.startsWith("-")) fail(arg + " requires a value");
			index++;
			values[arg] = value;
			continue;
		}
		if (arg.startsWith("-")) fail("unknown option " + arg);
		fail("unexpected argument " + arg + " (this script takes options only)");
	}
	return { flags, values };
}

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

const { flags, values } = parseArgs(process.argv.slice(2));
const level = flags.map((flag) => BUMP[flag]).find(Boolean);
const keep = flags.includes("--keep");
// H10: a bump flag beside --keep would be silently dropped, shipping the same
// version while the operator expects a bump; reject the contradiction instead.
if (keep && flags.some((flag) => BUMP[flag] !== undefined)) {
	fail("--keep cannot be combined with " + flags.filter((flag) => BUMP[flag] !== undefined).join(", "));
}
const dryRun = flags.includes("--dry-run");
const packaged = values["--version"];
const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
const current = String(packageJson.version || "");

let target = packaged;
if (packaged === undefined && !keep) {
	target = bumpNext(current, level || "patch");
	const reason = level ? "--" + level : "default patch";
	console.log("[pack] " + reason + ": " + current + " -> " + target + (dryRun ? " (dry run)" : ""));
	// The bump itself is done by build-package.mjs so validation stays in one place.
} else if (dryRun && packaged === undefined) {
	console.log("[pack] --keep: version stays " + current);
}

const forward = [];
if (dryRun) forward.push("--dry-run");
if (flags.includes("--publish")) forward.push("--publish");
if (values["--tag"] !== undefined) forward.push("--tag", values["--tag"]);
if (values["--registry"] !== undefined) forward.push("--registry", values["--registry"]);
if (target !== undefined) forward.push("--version", target);

try {
	execFileSync(process.execPath, [buildScript].concat(forward), { cwd: rootDir, stdio: "inherit" });
} catch (error) {
	process.exit(error && Number.isInteger(error.status) ? error.status : 1);
}
