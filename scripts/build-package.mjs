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
 *   node scripts/build-package.mjs --tag next --registry <url>
 *                                                   forwarded to npm publish
 * Any other flag or positional argument is rejected before anything is
 * written or npm is called.
 *
 * The tarball is packed and validated in a temporary staging directory first;
 * only a validated tarball is installed into `publish/`, and older tarballs
 * are removed only after that install (and publish, when requested) succeeded.
 * Any failure after --version wrote package.json restores the original file.
 *
 * No third-party dependencies (verified on Node 24); it calls the npm CLI for
 * `npm pack`, so the build machine needs a working npm.
 */

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { removeStagingDir } from "./staging-cleanup.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, "..");
const publishDir = join(rootDir, "publish");
const packageJsonPath = join(rootDir, "package.json");

class BuildError extends Error {}

function fail(message) {
	throw new BuildError(message);
}

const BOOLEAN_FLAGS = new Set(["--dry-run", "--publish"]);
const VALUE_FLAGS = new Set(["--version", "--tag", "--registry"]);

/** Validate the CLI before touching package.json, publish/ or npm (J-d4). */
function parseArgs(argv) {
	const options = { dryRun: false, publish: false, version: undefined, tag: undefined, registry: undefined };
	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index];
		if (BOOLEAN_FLAGS.has(arg)) {
			if (arg === "--dry-run") options.dryRun = true;
			else options.publish = true;
			continue;
		}
		if (VALUE_FLAGS.has(arg)) {
			const value = argv[index + 1];
			if (value === undefined || value === "" || value.startsWith("-")) fail(arg + " requires a value");
			index++;
			if (arg === "--version") options.version = value;
			else if (arg === "--tag") options.tag = value;
			else options.registry = value;
			continue;
		}
		if (arg.startsWith("-")) fail("unknown option " + arg);
		fail("unexpected argument " + arg + " (this script takes options only)");
	}
	return options;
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

// J3: cmd.exe re-parses arguments joined into a shell command line, so the
// npm.cmd fallback must never receive shell metacharacters (a tag/registry
// value or a path could otherwise inject a command).
const WIN_SHELL_META = /[&|<>^"%!\r\n]/;

function runNpm(npmArgs, options) {
	const settings = options || {};
	const usesShell = !npmCli && process.platform === "win32";
	if (usesShell) {
		const unsafe = npmArgs.find(function (arg) { return WIN_SHELL_META.test(String(arg)); });
		if (unsafe !== undefined) {
			fail("npm-cli.js was not found and the Windows npm.cmd fallback cannot safely pass argument " + JSON.stringify(unsafe)
				+ " (shell metacharacters); install npm so node_modules/npm/bin/npm-cli.js exists, or drop the offending --tag/--registry value");
		}
	}
	const command = npmCli ? process.execPath : (process.platform === "win32" ? "npm.cmd" : "npm");
	const argv = npmCli ? [npmCli].concat(npmArgs) : npmArgs;
	return execFileSync(command, argv, {
		cwd: settings.cwd || rootDir,
		encoding: "utf8",
		stdio: settings.stdio || "pipe",
		shell: usesShell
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
	"lib/host-config.js",
	"lib/yaml-subset.js",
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
	"presets/octavia/frontend-evidence-skill.mjs",
	"presets/octavia/skills/frontend-evidence/SKILL.md",
	"presets/octavia/NOTICE",
	"locale/zh.json",
	"locale/en.json",
	"LICENSE",
	"NOTICE",
	"LICENSES/Apache-2.0.txt",
	"LICENSES/MIT.txt",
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
	// rmSync without recursive throws a bare ERR_FS_EISDIR for directories; name
	// the stray path in a BuildError instead so the operator knows what to remove.
	if (lstatSync(target).isDirectory()) fail(label + " is a directory, not a tarball; refusing to remove it (remove it manually)");
	rmSync(target, { force: true });
	console.log("[build-package] removed " + label);
}

/** Undo a partial install: remove the new tarball and restore a same-name backup. */
function rollbackInstall(state, keep) {
	if (!state) return;
	if (keep) {
		if (state.backupPath) rmSync(state.backupPath, { force: true });
		if (state.tempTarget) rmSync(state.tempTarget, { force: true });
		return;
	}
	if (state.tempTarget) rmSync(state.tempTarget, { force: true });
	if (state.installed && existsSync(state.targetPath)) rmSync(state.targetPath, { force: true });
	if (state.movedOld && state.backupPath && existsSync(state.backupPath)) renameSync(state.backupPath, state.targetPath);
}

function main() {
	const options = parseArgs(process.argv.slice(2));
	const pkg = readPackageJson();
	const pkgName = pkg.name;
	if (!pkgName) fail("package.json has no name");

	const dryRun = options.dryRun;
	const doPublish = options.publish;
	const nextVersion = options.version;

	// H9: validate before touching package.json on disk.
	if (!SEMVER.test(String(pkg.version ?? ""))) fail("package.json has an invalid version: " + pkg.version);
	if (nextVersion !== undefined && !SEMVER.test(nextVersion)) {
		fail("--version must be a semver like 0.3.0 (got " + nextVersion + ")");
	}
	verifyRequiredSources();

	const version = nextVersion || pkg.version;
	const stem = tarballStem(pkgName);
	const expectedName = stem + "-" + version + ".tgz";

	// Older builds in publish/ and the package root, removed only after the new
	// tarball is installed (and published) so a failed run keeps the old one.
	const staleInPublish = existsSync(publishDir)
		? readdirSync(publishDir).filter(function (entry) {
			return entry.endsWith(".tgz") && entry.startsWith(stem + "-") && entry !== expectedName;
		})
		: [];
	const staleInRoot = readdirSync(rootDir).filter(function (entry) {
		return entry.endsWith(".tgz") && entry.startsWith(stem + "-");
	});

	if (dryRun) {
		if (nextVersion) console.log("[build-package] would set version " + pkg.version + " -> " + nextVersion);
		for (const entry of staleInPublish) {
			console.log("[build-package] would remove stale tarball " + relative(rootDir, join(publishDir, entry)));
		}
		for (const entry of staleInRoot) console.log("[build-package] would remove root tarball " + entry);
		if (!existsSync(publishDir)) console.log("[build-package] would create " + relative(rootDir, publishDir));
		console.log("[build-package] required sources present: " + REQUIRED_ENTRIES.length);
		console.log("[build-package] dry run complete; would create " + relative(rootDir, join(publishDir, expectedName)));
		return;
	}

	const originalPackageJson = readFileSync(packageJsonPath, "utf8");
	let pkgWritten = false;
	let stagingDir;
	let install;
	let published = false;
	let publishCreated = false;

	try {
		if (nextVersion) {
			pkg.version = nextVersion;
			writePackageJson(pkg);
			pkgWritten = true;
			console.log("[build-package] version set to " + nextVersion);
		}

		if (!existsSync(publishDir)) {
			mkdirSync(publishDir, { recursive: true });
			publishCreated = true;
			console.log("[build-package] created " + relative(rootDir, publishDir));
		}

		// H3: pack and validate in a staging directory; publish/ is untouched until
		// the new tarball has passed every check.
		stagingDir = mkdtempSync(join(publishDir, ".staging-"));
		let raw;
		try {
			raw = runNpm(["pack", "--pack-destination", stagingDir, "--json"]);
		} catch (error) {
			const detail = [error && error.stdout, error && error.stderr].filter(Boolean).join("") || (error && error.message) || String(error);
			fail("npm pack failed:\n" + detail);
		}
		let report;
		try {
			report = JSON.parse(raw)[0];
		} catch (error) {
			fail("npm pack returned invalid JSON: " + error.message);
		}
		if (!report) fail("npm pack produced no report");

		const filename = report.filename;
		if (typeof filename !== "string" || filename !== basename(filename) || !filename.endsWith(".tgz")) {
			fail("npm pack reported an unsafe tarball name: " + JSON.stringify(filename));
		}
		if (filename !== expectedName) {
			fail("npm pack produced " + JSON.stringify(filename) + ", expected " + expectedName);
		}

		const entries = (report.files || []).map(function (file) { return file.path; });
		const missing = REQUIRED_ENTRIES.filter(function (entry) { return !entries.includes(entry); });
		if (missing.length > 0) fail("tarball is missing required entries:\n  " + missing.join("\n  "));

		const forbidden = entries.filter(function (entry) {
			return FORBIDDEN_PATTERNS.some(function (pattern) { return pattern.test(entry); });
		});
		if (forbidden.length > 0) fail("tarball contains forbidden entries:\n  " + forbidden.join("\n  "));

		const stagedTarball = join(stagingDir, filename);
		if (!existsSync(stagedTarball)) fail("expected tarball not found at " + relative(rootDir, stagedTarball));

		// Install only the validated tarball. A same-name target is moved aside
		// first so a failure can put it back; the swap itself is a rename.
		const targetPath = join(publishDir, filename);
		const tempTarget = join(publishDir, "." + filename + "." + process.pid + ".tmp");
		const backupPath = join(publishDir, "." + filename + "." + process.pid + ".backup");
		install = { targetPath, tempTarget, backupPath: undefined, movedOld: false, installed: false };
		if (existsSync(targetPath)) {
			rmSync(backupPath, { force: true });
			renameSync(targetPath, backupPath);
			install.backupPath = backupPath;
			install.movedOld = true;
		}
		copyFileSync(stagedTarball, tempTarget);
		renameSync(tempTarget, targetPath);
		install.installed = true;

		console.log("[build-package] packed " + filename);
		console.log("[build-package] entries: " + (report.entryCount || entries.length));
		console.log("[build-package] size: " + (report.size / 1024).toFixed(1) + " KiB");
		console.log("[build-package] unpacked: " + (report.unpackedSize / 1024).toFixed(1) + " KiB");
		console.log("[build-package] output: " + relative(rootDir, targetPath));

		if (doPublish) {
			const publishArgs = ["publish", targetPath];
			if (options.tag) publishArgs.push("--tag", options.tag);
			if (options.registry) publishArgs.push("--registry", options.registry);
			console.log("[build-package] running npm " + publishArgs.join(" "));
			try {
				runNpm(publishArgs, { cwd: publishDir, stdio: "inherit" });
			} catch (error) {
				const status = error && Number.isInteger(error.status) ? " (exit code " + error.status + ")" : "";
				fail("npm publish failed" + status);
			}
			console.log("[build-package] published");
			published = true;
		}

		// Only a fully successful run cleans up older builds.
		// A cleanup failure is fatal (and rolled back) only before publish. Once
		// npm publish succeeded the release cannot be undone: keep the new
		// version and tarball, warn about the residue and still exit 0 (G1-2).
		// H5: verify every stale target is a removable file BEFORE removing any,
		// so a blocked target cannot leave earlier deletions unrolled.
		const staleTargets = [
			...staleInPublish.map(function (entry) {
				return { path: join(publishDir, entry), label: "stale tarball " + relative(rootDir, join(publishDir, entry)) };
			}),
			...staleInRoot.map(function (entry) {
				return { path: join(rootDir, entry), label: "root tarball " + entry };
			}),
		];
		let blockedLabel;
		for (const target of staleTargets) {
			if (!existsSync(target.path)) continue;
			if (lstatSync(target.path).isDirectory()) {
				blockedLabel = target.label + " is a directory, not a tarball; refusing to remove it (remove it manually)";
				break;
			}
		}
		if (blockedLabel !== undefined && !published) fail(blockedLabel);
		const cleanup = function (target, remove) {
			try {
				remove();
			} catch (error) {
				if (!published) throw error;
				const detail = error && error.message ? error.message : String(error);
				console.warn("[build-package] WARNING: cleanup failed after publish: " + detail + "; left in place: " + relative(rootDir, target));
			}
		};
		for (const entry of staleInPublish) {
			const stale = join(publishDir, entry);
			if (stale === targetPath) continue;
			cleanup(stale, function () { removeIfExists(stale, "stale tarball " + relative(rootDir, stale)); });
		}
		for (const entry of staleInRoot) {
			const stale = join(rootDir, entry);
			cleanup(stale, function () { removeIfExists(stale, "root tarball " + entry); });
		}
		// The new tarball is installed, published (if asked) and old builds are
		// gone: drop the same-name backup, if any.
		if (install && install.backupPath) {
			const backupPath = install.backupPath;
			cleanup(backupPath, function () { rmSync(backupPath, { force: true }); });
		}
		install = undefined;
	} catch (error) {
		rollbackInstall(install, published);
		if (pkgWritten) {
			writeFileSync(packageJsonPath, originalPackageJson, "utf8");
			console.log("[build-package] restored package.json");
		}
		if (publishCreated) {
			try {
				if (readdirSync(publishDir).length === 0) rmdirSync(publishDir);
			} catch { /* publish/ was created by us and is already gone */ }
		}
		throw error;
	} finally {
		// H9: once publish succeeded the release cannot be undone, so a locked
		// staging directory must only warn (exit 0), matching the post-publish
		// cleanup policy instead of flipping a green release to exit 1.
		// H9: shared post-publish cleanup policy (scripts/staging-cleanup.mjs).
		removeStagingDir(stagingDir, {
			published,
			warn: (detail) => console.warn("[build-package] WARNING: cleanup failed after publish: staging " + relative(rootDir, stagingDir) + "; left in place: " + detail),
		});
	}
}

try {
	main();
} catch (error) {
	if (error instanceof BuildError) {
		console.error("\n[build-package] ERROR: " + error.message + "\n");
	} else {
		console.error("\n[build-package] ERROR: " + (error && error.stack ? error.stack : String(error)) + "\n");
	}
	process.exitCode = 1;
}
