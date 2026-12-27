import { afterEach, expect, it, vi } from "vitest";

vi.mock("@playwright/test", () => ({
	defineConfig: (config: unknown) => config,
	devices: {},
}));

const argv = process.argv;
afterEach(() => {
	process.argv = argv;
	vi.unstubAllEnvs();
	vi.resetModules();
});

it.each([
	{ args: ["--project=desktop", "--ui"], enabled: false },
	{ args: ["--project=desktop-spa", "--ui"], enabled: true },
	{ args: ["--project=desktop", "--project=desktop-spa"], enabled: true },
	{ args: ["i18n.spec.ts"], enabled: false },
])(
	"aligns Desktop SPA preview, build and API reservation for $args",
	async ({ args, enabled }) => {
		vi.stubEnv("E2E_MODE", "production");
		vi.stubEnv("E2E_RUNTIME_DIR", "test-runtime");
		vi.stubEnv("E2E_PORT", "3001");
		vi.stubEnv("E2E_DESKTOP_SPA_PORT", "3002");
		process.argv = ["node", "playwright", "test", ...args];
		const { default: config } = await import("../../../playwright.config");
		const desktopSpa = config.projects?.find(
			(project) => project.name === "desktop-spa",
		);
		expect(desktopSpa).toBeDefined();
		expect(Boolean(desktopSpa?.webServer)).toBe(enabled);
		expect(config.metadata?.hasDesktopSpaServer).toBe(enabled);
		const server = Array.isArray(config.webServer)
			? config.webServer[0]
			: config.webServer;
		expect(server?.env?.E2E_BUILD_DESKTOP_SPA).toBe(enabled ? "1" : "0");
	},
);
