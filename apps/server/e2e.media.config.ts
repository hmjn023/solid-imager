import { web } from "@e2e-dev/web";
import { defineConfig } from "e2e";
import { mediaPilots, output, viewport } from "./scripts/media-pilot";

export default defineConfig({
	output,
	workers: 2,
	retries: 0,
	expect: { timeout: 15_000 },
	actionTimeout: 10_000,
	targets: mediaPilots.map(({ name, url }) => ({
		name,
		tests: `src/tests/e2e/pilot/${name}.e2e.ts`,
		engine: web({ app: { url }, viewport, reducedMotion: "reduce" }),
	})),
});
