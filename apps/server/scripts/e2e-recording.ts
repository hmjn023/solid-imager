// Retaining only failed recordings still captures every passing test.
export const E2E_RECORDING =
	process.env.CI || process.env.E2E_RECORD === "1"
		? "retain-on-failure"
		: "off";
