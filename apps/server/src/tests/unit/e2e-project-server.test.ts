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
	{ args: ["--project=tauri", "--ui"], enabled: true },
	{ args: ["--project=desktop", "--project=tauri"], enabled: true },
	{ args: ["i18n.spec.ts"], enabled: false },
])(
	"aligns Tauri preview, build and API reservation for $args",
	async ({ args, enabled }) => {
		vi.stubEnv("E2E_MODE", "production");
		vi.stubEnv("E2E_RUNTIME_DIR", "test-runtime");
		vi.stubEnv("E2E_PORT", "3001");
		vi.stubEnv("E2E_TAURI_PORT", "3002");
		process.argv = ["node", "playwright", "test", ...args];
		const { default: config } = await import("../../../playwright.config");
		const tauri = config.projects?.find((project) => project.name === "tauri");
		expect(tauri).toBeDefined();
		expect(Boolean(tauri?.webServer)).toBe(enabled);
		expect(config.metadata?.hasTauriServer).toBe(enabled);
		const server = Array.isArray(config.webServer)
			? config.webServer[0]
			: config.webServer;
		expect(server?.env?.E2E_BUILD_TAURI).toBe(enabled ? "1" : "0");
	},
);
