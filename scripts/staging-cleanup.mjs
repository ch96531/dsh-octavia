// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * H9: remove the packaging staging directory with the same post-publish
 * cleanup policy as stale-tarball cleanup. Before publish a removal failure
 * is a real error; after a successful publish the release cannot be undone,
 * so the failure is reported through `warn` and the run still exits 0.
 */
import { rmSync } from "node:fs";

export function removeStagingDir(stagingDir, options = {}, remove = rmSync) {
	if (!stagingDir) return;
	try {
		remove(stagingDir, { recursive: true, force: true });
	} catch (error) {
		if (!options.published) throw error;
		const detail = error && error.message ? error.message : String(error);
		if (typeof options.warn === "function") options.warn(detail);
	}
}
