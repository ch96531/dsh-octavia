#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * Build the npm tarball for this package and drop it into `publish/`.
 *
 * Usage:
 *   node scripts/build-package.mjs                   pack the current version
 *   node scripts/build-package.mjs --version 0.3.0  bump the version first
 *   node scripts/build-package.mjs --dry-run        report only, change nothing
 *   node scripts/build-package.mjs --publish        pack, then npm publish
 *
 * No third-party dependencies (Node >= 18); it calls the npm CLI for `npm pack`,
 * so the build machine needs a working npm.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, "..");
const publishDir = join(rootDir, "publish");
const packageJsonPath = join(rootDir, "package.json");

const args = process.argv.slice(2);
const hasFlag = (name) => args.includes(name);
const readOption = (name) => {
	const index = args.indexOf(name);
	if (index === -1) return undefined;
	const value = args[index + 1];
	if (value === undefined || value.startsWith("--")) fail(name + " requires a value");
	return value;
};

const dryRun = hasFlag("--dry-run");
const doPublish = hasFlag("--publish");
const nextVersion = readOption("--version");
const publishTag = readOption("--tag");
const publishRegistry = readOption("--registry");

function fail(message) {
	console.error("\n[build-package] ERROR: " + message + "\n");
	process.exit(1);
}

function readPackageJson() {
	if (!existsSync(packageJsonPath)) fail("package.json not found at " + packageJsonPath);
	return JSON.parse(readFileSync(packageJsonPath, "utf8"));
}

function writePackageJson(pkg) {
	writeFileSync(packageJsonPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
}

/**
 * Locate the npm CLI entry so we can call it with process.execPath.
 * That avoids the Windows .cmd shim, which needs a shell and concatenates
 * arguments unescaped.
 */
function findNpmCli() {
	const candidates = [];
	// J-c: only trust npm_execpath when it points at an existing npm CLI script.
	const execPath = process.env.npm_execpath;
	if (execPath && /(^|[\\/])npm-cli\.js$/.test(execPath) && existsSync(execPath)) candidates.push(execPath);
	const prefix = process.env.npm_config_prefix || dirname(dirname(process.execPath));
	candidates.push(join(prefix, "node_modules", "npm", "bin", "npm-cli.js"));
	candidates.push(join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"));
	for (const candidate of candidates) {
		if (candidate && existsSync(candidate)) return candidate;
	}
	return undefined;
}

const npmCli = findNpmCli();

function runNpm(npmArgs, options) {
	const settings = options || {};
	const command = npmCli ? process.execPath : (process.platform === "win32" ? "npm.cmd" : "npm");
	const argv = npmCli ? [npmCli].concat(npmArgs) : npmArgs;
	return execFileSync(command, argv, {
		cwd: settings.cwd || rootDir,
		encoding: "utf8",
		stdio: settings.stdio || "pipe",
		shell: !npmCli && process.platform === "win32"
	});
}

/**
 * Entries the DSH bundle loader needs; a missing one means a broken package.
 * npm pack --json reports paths relative to the package root, no package/ prefix.
 * Kept in sync with package.json `files` (H8).
 */
const REQUIRED_ENTRIES = [
	"package.json",
	"lib/index.js",
	"lib/client.js",
	"cordis.patch.yml",
	"presets/octavia/preset.yml",
	"presets/octavia/agent.cordis.yml",
	"presets/octavia/dispatcher-rules.mjs",
	"presets/octavia/minimal-prompt.mjs",
	"presets/octavia/tool-catalog.mjs",
	"presets/octavia/tool-activate.mjs",
	"presets/octavia/working-context.mjs",
	"presets/octavia/paging.mjs",
	"presets/octavia/wire-presentation.mjs",
	"presets/octavia/fact-ledger.mjs",
	"presets/octavia/subagent-routes.mjs",
	"presets/octavia/dispatch-guard.mjs",
	"presets/octavia/NOTICE",
	"locale/zh.json",
	"locale/en.json",
	"LICENSE",
	"NOTICE",
	"LICENSES/Apache-2.0.txt",
	"README.md",
	"icon.svg"
];

/** Validate the required source files exist before the version is written (H9). */
function verifyRequiredSources() {
	const missing = REQUIRED_ENTRIES.filter(function (entry) {
		return !existsSync(join(rootDir, entry));
	});
	if (missing.length > 0) fail("source tree is missing required files:\n  " + missing.join("\n  "));
}

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** Entries that must never end up inside the tarball. */
const FORBIDDEN_PATTERNS = [/^node_modules\//, /^publish\//, /^scripts\//, /\.tgz$/, /^\.git\//];

/** npm-safe file stem for a package name: @scope/name becomes scope-name. */
function tarballStem(name) {
	return name.replace(/^@/, "").replace(/\//g, "-");
}

function removeIfExists(target, label) {
	if (!existsSync(target)) return;
	rmSync(target, { force: true });
	console.log("[build-package] removed " + label);
}

function main() {
	const pkg = readPackageJson();
	const pkgName = pkg.name;
	if (!pkgName) fail("package.json has no name");

	// H9: validate before touching package.json on disk.
	if (!SEMVER.test(String(pkg.version ?? ""))) fail("package.json has an invalid version: " + pkg.version);
	if (nextVersion !== undefined && !SEMVER.test(nextVersion)) {
		fail("--version must be a semver like 0.3.0 (got " + nextVersion + ")");
	}
	verifyRequiredSources();
	const originalPackageJson = readFileSync(packageJsonPath, "utf8");
	let pkgWritten = false;

	if (nextVersion) {
		if (dryRun) {
			console.log("[build-package] would set version " + pkg.version + " -> " + nextVersion);
		} else {
			pkg.version = nextVersion;
			writePackageJson(pkg);
			pkgWritten = true;
			console.log("[build-package] version set to " + nextVersion);
		}
	}

	const version = nextVersion || pkg.version;
	const stem = tarballStem(pkgName);
	const expectedName = stem + "-" + version + ".tgz";

	// publish/ keeps only the newest build of this package.
	if (existsSync(publishDir)) {
		for (const entry of readdirSync(publishDir)) {
			if (!entry.endsWith(".tgz")) continue;
			if (!entry.startsWith(stem + "-")) continue;
			if (entry === expectedName) continue;
			const stale = join(publishDir, entry);
			if (dryRun) console.log("[build-package] would remove stale tarball " + relative(rootDir, stale));
			else removeIfExists(stale, "stale tarball " + relative(rootDir, stale));
		}
	}

	// Older builds lived in the package root; keep one source of truth.
	for (const entry of readdirSync(rootDir)) {
		if (!entry.endsWith(".tgz")) continue;
		if (!entry.startsWith(stem + "-")) continue;
		const stale = join(rootDir, entry);
		if (dryRun) console.log("[build-package] would remove root tarball " + entry);
		else removeIfExists(stale, "root tarball " + entry);
	}

	if (!existsSync(publishDir)) {
		if (dryRun) {
			console.log("[build-package] would create " + relative(rootDir, publishDir));
		} else {
			mkdirSync(publishDir, { recursive: true });
			console.log("[build-package] created " + relative(rootDir, publishDir));
		}
	}

	if (dryRun) {
		verifyRequiredSources();
		console.log("[build-package] required sources present: " + REQUIRED_ENTRIES.length);
		console.log("[build-package] dry run complete; would create " + relative(rootDir, join(publishDir, expectedName)));
		return;
	}

	let report;
	try {
		const raw = runNpm(["pack", "--pack-destination", publishDir, "--json"]);
		report = JSON.parse(raw)[0];
	} catch (error) {
		fail("npm pack failed:\n" + (error.stdout || "") + (error.stderr || ""));
	}

	if (!report) fail("npm pack produced no report");

	const entries = (report.files || []).map(function (file) { return file.path; });
	const missing = REQUIRED_ENTRIES.filter(function (entry) { return !entries.includes(entry); });
	if (missing.length > 0) {
		if (pkgWritten) writeFileSync(packageJsonPath, originalPackageJson, "utf8");
		fail("tarball is missing required entries:\n  " + missing.join("\n  "));
	}

	const forbidden = entries.filter(function (entry) {
		return FORBIDDEN_PATTERNS.some(function (pattern) { return pattern.test(entry); });
	});
	if (forbidden.length > 0) {
		if (pkgWritten) writeFileSync(packageJsonPath, originalPackageJson, "utf8");
		fail("tarball contains forbidden entries:\n  " + forbidden.join("\n  "));
	}

	const tarballPath = join(publishDir, report.filename);
	if (!existsSync(tarballPath)) fail("expected tarball not found at " + tarballPath);

	console.log("[build-package] packed " + report.filename);
	console.log("[build-package] entries: " + (report.entryCount || entries.length));
	console.log("[build-package] size: " + (report.size / 1024).toFixed(1) + " KiB");
	console.log("[build-package] unpacked: " + (report.unpackedSize / 1024).toFixed(1) + " KiB");
	console.log("[build-package] output: " + relative(rootDir, tarballPath));

	if (doPublish) {
		const publishArgs = ["publish", tarballPath];
		if (publishTag) publishArgs.push("--tag", publishTag);
		if (publishRegistry) publishArgs.push("--registry", publishRegistry);
		console.log("[build-package] running npm " + publishArgs.join(" "));
		runNpm(publishArgs, { cwd: publishDir, stdio: "inherit" });
		console.log("[build-package] published");
	}
}

try {
	main();
} catch (error) {
	fail(error && error.stack ? error.stack : String(error));
}
