import { web } from "@e2e-dev/web";
import { defineConfig } from "e2e";
import {
	profileFor,
	reviewDirectory,
	selectedViewports,
} from "./scripts/ui-review-scenes";

const port = process.env.UI_REVIEW_PORT;
if (!port || !/^\d+$/.test(port)) throw new Error("Use bun run review:ui");

// Set the root size before hydration on every document, including reloads.
function textScaleScripts(width: number) {
	const size = profileFor(width)?.fontSize;
	if (!size || size === 16) return [];
	return [
		`{
		const apply = () => document.documentElement.style.setProperty("font-size", "${size}px", "important");
		if (document.documentElement) apply();
		else {
			const observer = new MutationObserver(() => {
				if (!document.documentElement) return;
				observer.disconnect();
				apply();
			});
			observer.observe(document, {childList:true});
		}
	}`,
	];
}

export default defineConfig({
	output: `${reviewDirectory()}/e2e/${process.env.UI_REVIEW_WIDTH ?? "all"}`,
	tests: "src/tests/e2e/ui-review.e2e.ts",
	workers: 1,
	retries: 0,
	expect: { timeout: 15_000 },
	targets: selectedViewports().map((viewport) => ({
		name: `width-${viewport.width}`,
		engine: web({
			app: {
				url: `http://127.0.0.1:${port}`,
				permissions: { "clipboard-read": "grant", "clipboard-write": "grant" },
			},
			viewport,
			touchscreen: viewport.width < 768 || !!profileFor(viewport.width),
			initScripts: textScaleScripts(viewport.width),
			reducedMotion: "reduce",
			locale: "ja-JP",
		}),
	})),
});
