import { beforeEach, describe, expect, it, vi } from "vitest";
import { desktopRequest } from "../../infrastructure/desktop";
import {
	activateLocalLibrary,
	addServerConnection,
	getServerSettings,
	initializeServerSettings,
	removeServerConnection,
	updateServerConnection,
} from "../../infrastructure/settings/server-settings";

vi.mock("../../infrastructure/desktop", () => ({ desktopRequest: vi.fn() }));
const host = vi.mocked(desktopRequest);
const server = { id: "a", name: "A", baseUrl: "https://a.example" };
beforeEach(async () => {
	host.mockReset().mockResolvedValueOnce({
		schemaVersion: 1,
		activeServerId: server.id,
		servers: [server],
	});
	await initializeServerSettings();
	host.mockClear();
});

describe("desktop profile selection", () => {
	it("retains the identity on rename and rotates it on URL changes", async () => {
		const renamed = await updateServerConnection({ ...server, name: "B" });
		expect(renamed.id).toBe(server.id);
		const moved = await updateServerConnection({
			...renamed,
			baseUrl: "https://b.example/imager/api/rpc/",
		});
		expect(moved.id).not.toBe(server.id);
		expect(moved.baseUrl).toBe("https://b.example/imager");
		expect(getServerSettings().activeServerId).toBe(moved.id);
		expect(host).toHaveBeenLastCalledWith("save", getServerSettings());
	});
	it("keeps the last saved selection on failure and permits a retry", async () => {
		host.mockRejectedValueOnce(new Error("disk full"));
		await expect(activateLocalLibrary()).rejects.toThrow("disk full");
		expect(getServerSettings().activeServerId).toBe(server.id);
		await activateLocalLibrary();
		expect(getServerSettings().activeServerId).toBeNull();
	});
	it("serializes concurrent additions and returns to local on active removal", async () => {
		const additions = await Promise.all(
			["B", "C"].map((name) =>
				addServerConnection({ name, baseUrl: "https://example.org/" + name }),
			),
		);
		expect(host).toHaveBeenCalledTimes(2);
		expect(getServerSettings().activeServerId).toBe(additions[1].id);
		await removeServerConnection(additions[1].id);
		expect(getServerSettings()).toMatchObject({
			activeServerId: null,
			servers: [server, additions[0]],
		});
	});
	it.each(["invalid", "file:///etc", "https://user:pass@example.org"])(
		"rejects %s before saving",
		async (baseUrl) => {
			await expect(
				updateServerConnection({ ...server, baseUrl }),
			).rejects.toThrow();
			expect(host).not.toHaveBeenCalled();
		},
	);
});
