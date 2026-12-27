import { it, expect, vi } from "vitest";
// Only route matching is tested here. Bun SQL is exercised by the packaged probe.
vi.mock("bun", () => ({ SQL: class {}, Glob: class {} }));
vi.mock("drizzle-orm/bun-sql", () => ({ drizzle: vi.fn() }));
import { walkProcedureContractsSync } from "@orpc/server";
import {
	createDesktopHttp,
	desktopHttpRouter,
} from "@solid-imager/backend/api/desktop-http";
import { dedicated } from "../scripts/ipc-coverage";

it("mounts only reviewed file transfers and viewer routes", () => {
	const paths: string[] = [];
	walkProcedureContractsSync(desktopHttpRouter, (_, path) => {
		paths.push(path.join("."));
	});
	const expected = [...dedicated.keys()].filter(
		(key) =>
			key.startsWith("viewer.") ||
			[
				"ai.segmentRegion",
				"media.upload",
				"sources.enqueueImport",
				"jobs.downloadArtifact",
			].includes(key),
	);
	expect(paths.sort()).toEqual(
		[
			...expected,
			"ai.tag",
			"ai.tagOppaiOracle",
			"ai.detectAndCropCharacters",
		].sort(),
	);
});
it("rejects invalid viewer requests before upstream access and does not mount administration", async () => {
	const handle = createDesktopHttp();
	const request = (path: string, method = "GET") =>
		handle(
			new Request("http://127.0.0.1/key/api" + path, { method }),
			"/key/api",
		);
	for (const path of [
		"/config",
		"/viewer/pixiv/browser",
		"/sources",
		"/jobs",
		"/imports",
	])
		expect((await request(path)).status, path).toBe(404);
	expect(
		(await request("/viewer/pixiv/image?url=https://example.org/x.png")).status,
	).toBe(400);
	expect((await request("/viewer/pixiv/session", "DELETE")).ok).toBe(true);
});
