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
		vi.stubEnv("E2E_DESKTOP_SPA_PORT", undefined);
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

it.each(["dev", "production"])(
	"waits for the complete bound SPA port in %s",
	async (mode) => {
		vi.stubEnv("E2E_MODE", mode);
		vi.stubEnv("E2E_RUNTIME_DIR", "test-runtime");
		vi.stubEnv("E2E_PORT", "3001");
		vi.stubEnv("E2E_DESKTOP_SPA_PORT", "3002");
		process.argv = ["node", "playwright", "test", "--project=desktop-spa"];
		const { default: config } = await import("../../../playwright.config");
		const project = config.projects?.find(
			(entry) => entry.name === "desktop-spa",
		);
		const server = project?.webServer;
		if (!server || Array.isArray(server))
			throw new Error("Expected a single SPA server");
		expect(server.url).toBeUndefined();
		expect(server.command).not.toMatch(/--port|--strictPort/);
		const ready = server.wait?.stdout;
		expect(ready?.exec("Desktop SPA listening on 51")).toBeNull();
		expect(ready?.exec("Desktop SPA listening on 5175\r\n")?.groups).toEqual({
			E2E_DESKTOP_SPA_PORT: "5175",
		});
	},
);
