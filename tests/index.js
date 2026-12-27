// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * Aggregator entry so `node --test tests/` works on Node 24+, where a
 * directory argument is matched by the glob "tests/" itself and then
 * resolved as a module entry. Importing every test file registers all of
 * their cases in one process. `node --test tests/*.test.mjs` runs the same
 * files individually and ignores this entry.
 */
import './dispatch-guard.test.mjs'
import './dispatcher-rules.test.mjs'
import './fact-ledger.test.mjs'
import './preset-composition.test.mjs'
import './subagent-routes.test.mjs'
import './tool-catalog.test.mjs'
