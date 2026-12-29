// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * Aggregator entry so `node --test tests/` works on Node 24+, where a
 * directory argument is matched by the glob "tests/" itself and then
 * resolved as a module entry. Importing every test file registers all of
 * their cases in one process. `node --test tests/*.test.mjs` runs the same
 * files individually and ignores this entry.
 */
import './build-scripts.test.mjs'
import './check-syntax.test.mjs'
import './client-quick.test.mjs'
import './dispatch-guard.test.mjs'
import './dispatcher-rules.test.mjs'
import './fact-ledger.test.mjs'
import './frontend-evidence-skill.test.mjs'
import './host-config.test.mjs'
import './paging.test.mjs'
import './preset-composition.test.mjs'
import './subagent-routes.test.mjs'
import './tool-activate-ptc.test.mjs'
import './tool-catalog.test.mjs'
import './tool-catalog-paging.test.mjs'
import './working-context.test.mjs'
import './yaml-subset.test.mjs'
