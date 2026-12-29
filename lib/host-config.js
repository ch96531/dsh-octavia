/**
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 * Host-half settings contract, kept free of @deepseek-ai/schemastery so the
 * validation can be tested with zero dependencies (CI runs `npm test` with no
 * install step). lib/index.js builds its Config schema through
 * createConfigSchema(z) and resolves values through resolveConfig().
 */

export const PRESENTATION_OPTIONS = ["ptc", "native"];

export const DEFAULT_CONFIG = {
	enabled: true,
	announceToAgent: false,
	presentation: "ptc",
	dispatcher: true,
	pagedToolPatterns: "",
	idleReclaimSteps: 0
};

/** Read volatile references through `get()`; plain values pass through. */
export function readField(field, fallback) {
	if (field === void 0 || field === null) return fallback;
	const ref = field;
	const value = typeof ref.get === "function" ? ref.get() : field;
	return value === void 0 ? fallback : value;
}

/**
 * H3: the three paging rows reject a non-integer idleReclaimSteps with a
 * TypeError at mount, so a fractional value must never get past this point.
 */
export function validateResolvedConfig(values) {
	if (!Number.isInteger(values.idleReclaimSteps) || values.idleReclaimSteps < 0) {
		throw new TypeError("octavia: idleReclaimSteps must be an integer >= 0 (got " + String(values.idleReclaimSteps) + ")");
	}
	if (typeof values.pagedToolPatterns !== "string") {
		throw new TypeError("octavia: pagedToolPatterns must be a string");
	}
	if (!PRESENTATION_OPTIONS.includes(values.presentation)) {
		throw new TypeError("octavia: presentation must be one of " + JSON.stringify(PRESENTATION_OPTIONS));
	}
	return values;
}

export function resolveConfig(config) {
	const rawPresentation = readField(config?.presentation, DEFAULT_CONFIG.presentation);
	return validateResolvedConfig({
		enabled: readField(config?.enabled, DEFAULT_CONFIG.enabled),
		announceToAgent: readField(config?.announceToAgent, DEFAULT_CONFIG.announceToAgent),
		presentation: rawPresentation === "both" ? "ptc" : rawPresentation,
		dispatcher: readField(config?.dispatcher, DEFAULT_CONFIG.dispatcher),
		pagedToolPatterns: readField(config?.pagedToolPatterns, DEFAULT_CONFIG.pagedToolPatterns),
		idleReclaimSteps: readField(config?.idleReclaimSteps, DEFAULT_CONFIG.idleReclaimSteps)
	});
}

/**
 * Build the Schemastery schema from the injected `z` so lib/index.js keeps a
 * single schema definition and tests can inspect the field wiring without
 * loading the host package.
 */
export function createConfigSchema(z) {
	return z.object({
		enabled: z.boolean().default(true).volatile(),
		announceToAgent: z.boolean().default(false).volatile(),
		presentation: z.union([...PRESENTATION_OPTIONS, z.transform("both", () => "ptc").deprecated().hidden()]).default("ptc").volatile(),
		dispatcher: z.boolean().default(true).volatile(),
		pagedToolPatterns: z.string().default("").volatile(),
		// H3: integer >= 0 only; a fractional value would fail the preset mount inside integerAtLeast.
		idleReclaimSteps: z.natural().default(0).volatile()
	});
}
