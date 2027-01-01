import fs from "node:fs";
import fsPromises from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import {
	AppConfigUpdateSchema,
	defaultAppConfig,
} from "@solid-imager/core/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServerConfigService } from "@solid-imager/backend/services/server-config-service";

vi.mock("node:fs");
vi.mock("node:fs/promises");

describe("ConfigService", () => {
	let service: ServerConfigService;

	beforeEach(() => {
		vi.resetAllMocks();
		vi.unstubAllEnvs();
		service = new ServerConfigService();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllEnvs();
	});

	describe("configuration location", () => {
		beforeEach(() => {
			vi.stubGlobal("Bun", { isStandaloneExecutable: true });
			vi.stubEnv("CONFIG_PATH", undefined);
			vi.stubEnv("SOLID_IMAGER_HOME", undefined);
			vi.stubEnv("XDG_CONFIG_HOME", undefined);
			vi.mocked(fs.existsSync).mockReturnValue(false);
		});

		afterEach(() => {
			vi.unstubAllGlobals();
		});

		it.each([undefined, "", "relative"])(
			"uses the home directory for standalone builds with XDG_CONFIG_HOME=%s",
			(value) => {
				vi.stubEnv("XDG_CONFIG_HOME", value);
				new ServerConfigService().load();
				const dir = path.join(homedir(), ".config", "solid-imager");
				expect(fs.mkdirSync).toHaveBeenCalledWith(dir, {
					recursive: true,
					mode: 0o700,
				});
				expect(fs.writeFileSync).toHaveBeenCalledWith(
					path.join(dir, "config.json"),
					expect.any(String),
				);
			},
		);

		it("reads the standalone config from an absolute XDG directory even in a checkout", () => {
			const dir = path.resolve("custom-config");
			vi.stubEnv("XDG_CONFIG_HOME", dir);
			vi.mocked(fs.existsSync).mockReturnValue(true);
			vi.mocked(fs.readFileSync).mockReturnValue(
				JSON.stringify(defaultAppConfig),
			);
			new ServerConfigService().load();
			expect(fs.readFileSync).toHaveBeenCalledWith(
				path.join(dir, "solid-imager", "config.json"),
				"utf-8",
			);
		});

		it("prefers CONFIG_PATH over XDG_CONFIG_HOME", () => {
			vi.stubEnv("XDG_CONFIG_HOME", path.resolve("custom-config"));
			vi.stubEnv("CONFIG_PATH", "instance/config.json");
			new ServerConfigService().load();
			expect(fs.writeFileSync).toHaveBeenCalledWith(
				path.resolve("instance/config.json"),
				expect.any(String),
			);
		});

		it("resolves thumbnail paths at runtime without persisting the XDG root", async () => {
			const root = path.resolve("cache");
			vi.stubEnv("XDG_CACHE_HOME", root);
			vi.stubEnv("CONFIG_STORAGE_THUMBNAIL_DIR", undefined);
			const server = new ServerConfigService();
			server.load();
			expect(server.getConfig().storage.thumbnailDir).toBe(
				path.join(root, "solid-imager/thumbnails"),
			);
			await server.updateConfig(
				AppConfigUpdateSchema.assert({ logging: { level: "debug" } }),
			);
			expect(vi.mocked(fsPromises.writeFile).mock.lastCall?.[1]).toContain(
				'".cache/thumbnails"',
			);
			await server.updateConfig(
				AppConfigUpdateSchema.assert({ storage: { thumbnailDir: "preview" } }),
			);
			expect(server.getConfig().storage.thumbnailDir).toBe(
				path.join(root, "solid-imager/preview"),
			);
			expect(vi.mocked(fsPromises.writeFile).mock.lastCall?.[1]).toContain(
				'"preview"',
			);
			expect(defaultAppConfig.storage.thumbnailDir).toBe(".cache/thumbnails");
		});

		it("keeps the workspace config for non-compiled servers", () => {
			vi.stubGlobal("Bun", { isStandaloneExecutable: false });
			vi.mocked(fs.existsSync).mockImplementation(
				(file) => file === path.resolve("apps/server"),
			);
			new ServerConfigService().load();
			expect(fs.writeFileSync).toHaveBeenCalledWith(
				path.resolve("apps/server/config.json"),
				expect.any(String),
			);
		});
	});

	it("should load default config if file does not exist", () => {
		vi.mocked(fs.existsSync).mockReturnValue(false);

		service.load();

		expect(service.getConfig()).toEqual(defaultAppConfig);
		// Should write defaults to disk
		expect(fs.writeFileSync).toHaveBeenCalled();
	});

	it("should load existing config from file", () => {
		const fileConfig = {
			...defaultAppConfig,
			jobs: { ...defaultAppConfig.jobs, concurrency: 10 },
		};
		vi.mocked(fs.existsSync).mockReturnValue(true);
		vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(fileConfig));

		service.load();

		expect(service.getConfig().jobs.concurrency).toBe(10);
	});

	it("should migrate existing config with new default fields", () => {
		const legacyConfig = {
			version: defaultAppConfig.version,
			jobs: defaultAppConfig.jobs,
			ai: defaultAppConfig.ai,
			storage: defaultAppConfig.storage,
			media: defaultAppConfig.media,
			logging: defaultAppConfig.logging,
		};
		vi.mocked(fs.existsSync).mockReturnValue(true);
		vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(legacyConfig));

		service.load();

		expect(service.getConfig().downloads).toEqual(defaultAppConfig.downloads);
		expect(service.getConfig().tagDictionary.fetchMissingWiki).toBe(false);
		expect(fs.writeFileSync).toHaveBeenCalledTimes(1);
		expect(vi.mocked(fs.writeFileSync).mock.calls[0]?.[0]).toContain(
			"config.json",
		);
		const serializedConfig = vi.mocked(fs.writeFileSync).mock.calls[0]?.[1];
		if (typeof serializedConfig !== "string") {
			throw new Error("Expected the configuration to be serialized as text.");
		}
		expect(JSON.parse(serializedConfig)).toEqual({
			...legacyConfig,
			downloads: defaultAppConfig.downloads,
			mcp: defaultAppConfig.mcp,
			tagDictionary: { fetchMissingWiki: false },
		});
	});

	it("preserves explicit empty publication lists and merges independent settings updates on disk", async () => {
		vi.mocked(fs.existsSync).mockReturnValue(true);
		vi.mocked(fs.readFileSync).mockReturnValue(
			JSON.stringify({ mcp: { http: [], web: ["tags_list"] } }),
		);
		service.load();
		expect(service.getConfig().mcp).toEqual({ http: [], web: ["tags_list"] });
		await Promise.all([
			service.updateConfig(
				AppConfigUpdateSchema.assert({ mcp: { http: ["jobs_list"] } }),
			),
			service.updateConfig(
				AppConfigUpdateSchema.assert({ logging: { level: "debug" } }),
			),
			service.updateConfig(AppConfigUpdateSchema.assert({ mcp: { web: [] } })),
		]);
		const saved = service.getConfig();
		expect(saved.mcp).toEqual({ http: ["jobs_list"], web: [] });
		expect(saved.logging.level).toBe("debug");
		expect(vi.mocked(fsPromises.writeFile).mock.lastCall?.[1]).toBe(
			JSON.stringify(saved, null, 2),
		);
	});

	it("accepts legacy config.json containing removed simplified MCP tool names without failing startup", () => {
		const legacyTools = {
			http: ["list_sources", "search_media", "get_media_details"],
			web: ["list_sources", "edit_media_tags", "get_current_view"],
		};
		vi.mocked(fs.existsSync).mockReturnValue(true);
		vi.mocked(fs.readFileSync).mockReturnValue(
			JSON.stringify({ mcp: legacyTools }),
		);
		expect(() => service.load()).not.toThrow();
		expect(service.getConfig().mcp).toEqual(legacyTools);
	});

	it("should override config with environment variables", () => {
		vi.mocked(fs.existsSync).mockReturnValue(false);
		vi.stubEnv("CONFIG_JOBS_CONCURRENCY", "50");

		service.load();

		expect(service.getConfig().jobs.concurrency).toBe(50);
	});

	it("should handle nested env overrides", () => {
		vi.mocked(fs.existsSync).mockReturnValue(false);
		// media.tagExtraction.comfyui.positiveNodeTypes
		vi.stubEnv(
			"CONFIG_MEDIA_TAGEXTRACTION_COMFYUI_POSITIVENODETYPES",
			'["TestNode"]',
		);

		service.load();

		expect(
			service.getConfig().media.tagExtraction.comfyui.positiveNodeTypes,
		).toEqual(["TestNode"]);
	});

	it("should ignore invalid env keys", () => {
		vi.mocked(fs.existsSync).mockReturnValue(false);
		vi.stubEnv("CONFIG_INVALID_KEY", "value");

		service.load();

		// Should not throw and config should be default
		expect(service.getConfig()).toEqual(defaultAppConfig);
	});

	it("should update config and notify listeners", async () => {
		vi.mocked(fs.existsSync).mockReturnValue(false);
		service.load();

		const listener = vi.fn();
		service.onChange(listener);

		// Partial update
		const UpdatedConcurrency = 5;
		await service.updateConfig({
			jobs: { concurrency: UpdatedConcurrency },
		} as any);
		const newConfig = service.getConfig();
		expect(newConfig.jobs.concurrency).toBe(UpdatedConcurrency);
		// Listener should receive full updated config
		expect(listener).toHaveBeenCalledWith(
			expect.objectContaining({
				jobs: expect.objectContaining({ concurrency: 5 }),
			}),
		);
		expect(fsPromises.writeFile).toHaveBeenCalled();
		expect(fsPromises.rename).toHaveBeenCalled();
	});

	it("should throw on invalid update", async () => {
		vi.mocked(fs.existsSync).mockReturnValue(false);
		service.load();

		// Try setting invalid type (string for number)
		await expect(
			service.updateConfig({ jobs: { concurrency: "invalid" } } as any),
		).rejects.toThrow();
	});
});
