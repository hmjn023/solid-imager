import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import setup from "../e2e/support/worker-servers";

const { spawn, findAvailablePort, waitForSourceSync } = vi.hoisted(() => ({
	spawn: vi.fn(),
	findAvailablePort: vi.fn(),
	waitForSourceSync: vi.fn(),
}));

// Reuse Vitest's poll assertion without starting Playwright's test runtime.
vi.mock("@playwright/test", async () => ({
	expect: (await import("vitest")).expect,
}));
vi.mock("node:child_process", () => ({ spawn }));
vi.mock("../../../scripts/e2e-port", () => ({ findAvailablePort }));
vi.mock("../e2e/support/wait-for-source-sync", () => ({ waitForSourceSync }));

class ServerProcess extends EventEmitter {
	readonly exitCode = null;
	readonly signalCode = null;
	readonly kill = vi.fn(() => this.emit("close"));
}

describe("isolated E2E servers", () => {
	const children: ServerProcess[] = [];
	beforeEach(() => {
		vi.stubEnv("E2E_MODE", "production");
		vi.stubEnv("E2E_RUNTIME_DIR", "/tmp/solid-imager-e2e/test");
		vi.stubEnv("E2E_PORT", "4000");
		vi.stubEnv("E2E_WORKER_PORTS", "");
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response()),
		);
		spawn.mockImplementation(() => {
			const child = new ServerProcess();
			children.push(child);
			return child;
		});
		let port = 4000;
		findAvailablePort.mockImplementation(async () => String(++port));
	});

	afterEach(() => {
		children.length = 0;
		vi.resetAllMocks();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});

	it("reserves the main server for Desktop SPA and synchronizes every Web worker", async () => {
		const stop = await setup({
			workers: 2,
			metadata: { hasDesktopSpaServer: true },
		});
		expect(process.env.E2E_WORKER_PORTS).toBe("4001,4002");
		expect(new Set(waitForSourceSync.mock.calls.flat())).toEqual(
			new Set([
				"http://127.0.0.1:4000",
				"http://127.0.0.1:4001",
				"http://127.0.0.1:4002",
			]),
		);
		expect(spawn.mock.calls.map(([, args]) => args.at(-1))).toEqual([
			"worker-0",
			"worker-1",
		]);
		await stop?.();
		for (const child of children) expect(child.kill).toHaveBeenCalledOnce();
	});

	it("uses the main server for the first Web worker without Desktop SPA", async () => {
		const stop = await setup({
			workers: 2,
			metadata: { hasDesktopSpaServer: false },
		});
		expect(process.env.E2E_WORKER_PORTS).toBe("4000,4001");
		expect(spawn).toHaveBeenCalledOnce();
		expect(spawn.mock.calls[0][1]).toEqual([
			"scripts/e2e-server.ts",
			"worker-1",
		]);
		await stop?.();
	});

	it("bounds shutdown when a replica ignores termination and its pipes stay open", async () => {
		const stop = await setup({
			workers: 2,
			metadata: { hasDesktopSpaServer: false },
		});
		const child = children[0];
		child.kill
			.mockImplementationOnce(() => true)
			.mockImplementationOnce(() => child.emit("exit"));
		vi.useFakeTimers();
		try {
			const stopping = stop?.();
			expect(child.kill).toHaveBeenCalledOnce();
			await vi.advanceTimersByTimeAsync(10_000);
			expect(child.kill).toHaveBeenLastCalledWith("SIGKILL");
			await stopping;
		} finally {
			vi.useRealTimers();
		}
	});

	it("keeps dev and serial runs on the original server", async () => {
		await setup({ workers: 1, metadata: { hasDesktopSpaServer: true } });
		vi.stubEnv("E2E_MODE", "dev");
		await setup({ workers: 2, metadata: {} });
		expect(spawn).not.toHaveBeenCalled();
		expect(waitForSourceSync).toHaveBeenCalledTimes(2);
	});

	it("stops every replica if one source fails to synchronize", async () => {
		waitForSourceSync.mockImplementation(async (url: string) => {
			if (url.endsWith(":4002")) throw new Error("Sync failed");
		});
		await expect(setup({ workers: 3, metadata: {} })).rejects.toThrow(
			"Sync failed",
		);
		expect(process.env.E2E_WORKER_PORTS).toBe("");
		expect(children).toHaveLength(2);
		for (const child of children) expect(child.kill).toHaveBeenCalledOnce();
	});
});
