import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => {
	const initial = {
		schemaVersion: 1,
		activeServerId: "server-a",
		servers: [
			{ id: "server-a", name: "A", baseUrl: "https://a.example" },
			{ id: "server-b", name: "B", baseUrl: "https://b.example" },
		],
	};
	const store = { get: vi.fn(), set: vi.fn(), save: vi.fn() };
	const loadStore = vi.fn();
	const clearQueries = vi.fn();
	return {
		initial,
		store,
		loadStore,
		clearQueries,
		apiUrl: "https://a.example",
		memory: initial,
		saved: initial,
	};
});
vi.mock("@tauri-apps/plugin-store", () => ({
	Store: { load: fixture.loadStore },
}));
vi.mock("~/infrastructure/api-base", () => ({
	getBuildTimeServerUrl: () => "https://a.example",
	setApiBaseUrl: (url: string) => {
		fixture.apiUrl = url;
	},
}));
vi.mock("~/query-client", () => ({
	queryClient: { clear: fixture.clearQueries },
}));
beforeEach(() => {
	vi.resetModules();
	vi.resetAllMocks();
	fixture.apiUrl = "https://a.example";
	fixture.memory = structuredClone(fixture.initial);
	fixture.saved = structuredClone(fixture.initial);
	fixture.store.get.mockImplementation(async () => fixture.memory);
	fixture.store.set.mockImplementation(async (_key, value) => {
		fixture.memory = structuredClone(value);
	});
	fixture.store.save.mockImplementation(async () => {
		fixture.saved = structuredClone(fixture.memory);
	});
	fixture.loadStore.mockResolvedValue(fixture.store);
});
async function setup() {
	const settings = await import("./server-settings");
	await settings.initializeServerSettings();
	return { settings };
}
const edited = (name = "Updated") => ({
	id: "server-a",
	baseUrl: "https://new.example",
	name,
});

describe("server configuration transactions", () => {
	it("migrates saved RPC URLs while retaining the server cache identity", async () => {
		fixture.memory.servers[0].baseUrl = "https://a.example/imager/api/rpc/";
		const { settings } = await setup();
		expect(settings.getActiveServer()).toMatchObject({
			id: "server-a",
			baseUrl: "https://a.example/imager",
		});
		expect(fixture.saved).toEqual(settings.getServerSettings());
	});

	it.each([
		{ ...edited(), name: "a".repeat(101) },
		{ ...edited(), baseUrl: "not-a-url" },
		{ ...edited(), baseUrl: "https://user:secret@example.com" },
	])(
		"rejects invalid candidates without changing the store or query cache",
		async (candidate) => {
			const { settings } = await setup();
			await expect(
				settings.updateServerConnection(candidate),
			).rejects.toThrow();
			expect(fixture.store.set).not.toHaveBeenCalled();
			expect(fixture.clearQueries).not.toHaveBeenCalled();
			expect(settings.getActiveServer()?.id).toBe("server-a");
		},
	);
	it("restores saved settings even when save rejects after writing the candidate", async () => {
		const { settings } = await setup();
		fixture.store.save.mockImplementationOnce(async () => {
			fixture.saved = structuredClone(fixture.memory);
			throw new Error("save acknowledgement failed");
		});
		await expect(settings.updateServerConnection(edited())).rejects.toThrow(
			"save acknowledgement failed",
		);
		expect(fixture.saved).toEqual(fixture.initial);

		expect(fixture.clearQueries).not.toHaveBeenCalled();
		expect(fixture.apiUrl).toBe("https://a.example");
		expect(settings.getActiveServer()?.id).toBe("server-a");
	});
	it("retains query data on a rename or an inactive server edit", async () => {
		const { settings } = await setup();
		await settings.updateServerConnection({
			id: "server-a",
			name: "Renamed",
			baseUrl: "https://a.example/",
		});

		await settings.updateServerConnection({ ...edited(), id: "server-b" });
		expect(fixture.clearQueries).not.toHaveBeenCalled();
	});
	it("publishes a changed URL and clears queries only after saving", async () => {
		const { settings } = await setup();
		const saving = Promise.withResolvers<void>();
		fixture.store.save.mockReturnValueOnce(saving.promise);
		const updating = settings.updateServerConnection(edited());
		await vi.waitFor(() => expect(fixture.store.save).toHaveBeenCalled());

		expect(fixture.clearQueries).not.toHaveBeenCalled();
		expect(settings.getActiveServer()?.id).toBe("server-a");
		expect(fixture.apiUrl).toBe("https://a.example");
		saving.resolve();

		const updated = await updating;
		expect(updated.id).not.toBe("server-a");
		expect(settings.getActiveServer()).toEqual(updated);
		expect(fixture.apiUrl).toBe("https://new.example");
		expect(fixture.clearQueries).toHaveBeenCalledOnce();
	});
	it("clears queries on selection, fallback and removal of the last server", async () => {
		const { settings } = await setup();
		await settings.activateServer("server-b");
		expect(fixture.clearQueries).toHaveBeenCalledOnce();
		expect(fixture.apiUrl).toBe("https://b.example");
		await settings.activateServer("server-b");
		expect(fixture.clearQueries).toHaveBeenCalledOnce();
		await settings.removeServerConnection("server-b");
		expect(fixture.clearQueries).toHaveBeenCalledTimes(2);
		expect(fixture.apiUrl).toBe("https://a.example");
		await settings.removeServerConnection("server-a");
		expect(settings.getActiveServer()).toBeNull();
		expect(fixture.clearQueries).toHaveBeenCalledTimes(3);
	});
	it("does not lose another settings mutation while a save is pending", async () => {
		const { settings } = await setup();
		const saving = Promise.withResolvers<void>();
		fixture.store.save.mockReturnValueOnce(saving.promise);
		const first = settings.addServerConnection({
			name: "C",
			baseUrl: "https://c.example",
		});
		const second = settings.addServerConnection({
			name: "D",
			baseUrl: "https://d.example",
		});
		await vi.waitFor(() => expect(fixture.store.save).toHaveBeenCalled());
		saving.resolve();
		await Promise.all([first, second]);
		expect(
			settings.getServerSettings().servers.map((server) => server.name),
		).toEqual(["A", "B", "C", "D"]);
	});
	it("recovers to build-time default settings when persisted settings contain a malformed server URL", async () => {
		fixture.memory = {
			schemaVersion: 1,
			activeServerId: "broken",
			servers: [{ id: "broken", name: "Broken", baseUrl: "bad" }],
		};
		const settings = await import("./server-settings");
		const recovered = await settings.initializeServerSettings();
		expect(recovered.servers).toHaveLength(1);
		expect(recovered.servers[0]?.baseUrl).toBe("https://a.example");
		expect(fixture.store.set).toHaveBeenCalledWith("serverSettings", recovered);
		expect(fixture.store.save).toHaveBeenCalledOnce();
	});
});
