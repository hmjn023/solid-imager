import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SmartCoercionHandlerPlugin } from "@orpc/json-schema";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { ZodToJsonSchemaConverter } from "@orpc/zod";
import { aiContract } from "@solid-imager/core/contract";
import { call, implement } from "@orpc/server";
import { defaultAppConfig } from "@solid-imager/core/config";
import { createRepositories } from "@solid-imager/db";
import { medias, mediaSources } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import fc from "fast-check";
import sharp from "sharp";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { db } from "~/infrastructure/db";
import { aiRouter } from "~/infrastructure/api/routers/ai-router";

const remote = vi.fn(async (_input: { file: File; transparent: boolean }) => ({
	detections: [],
}));
const handler = new OpenAPIHandler(
	{
		detectAndCropCharacters: implement(
			aiContract,
		).detectAndCropCharacters.handler(({ input }) => {
			if (!("file" in input)) throw new Error("Remote received local media ID");
			return remote(input);
		}),
	},
	{
		plugins: [
			new SmartCoercionHandlerPlugin({
				converters: [new ZodToJsonSchemaConverter()],
			}),
		],
	},
);
vi.mock("~/infrastructure/service-registry", () => ({
	services: {
		getConfigService: () => ({
			getConfig: () => ({
				ai: {
					...defaultAppConfig.ai,
					baseUrl: "https://inference.example.org",
				},
			}),
		}),
		getMediaRepository: () => repositories.media,
		getSourceRepository: () => repositories.source,
	},
}));
const repositories = createRepositories(() => db, console);
const mediaId = crypto.randomUUID(),
	mediaSourceId = crypto.randomUUID();
let root: string;
beforeAll(async () => {
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		const request = new Request(url, init);
		const { response } = await handler.handle(request, { prefix: "/api" });
		if (!response) throw new Error("No crop handler");
		return response;
	});
	root = await mkdtemp(join(tmpdir(), "crop-test-"));
	await sharp({
		create: { width: 80, height: 60, channels: 3, background: "white" },
	})
		.png()
		.toFile(join(root, "sample.png"));
	await db.insert(mediaSources).values({
		id: mediaSourceId,
		name: "local",
		type: "local",
		connectionInfo: { path: root },
	});
	await db.insert(medias).values({
		id: mediaId,
		mediaSourceId,
		fileName: "sample.png",
		filePath: "sample.png",
		mediaType: "image",
		width: 80,
		height: 60,
	});
});
afterAll(async () => {
	vi.unstubAllGlobals();
	if (root) await rm(root, { recursive: true, force: true });
});
const law = "remote-crop-profile";
oracleProperty({
	id: law,
	law: {
		statement:
			"Remote detection sends the local image as a file and preserves each requested transparency flag, defaulting to opaque.",
		authority: "#617",
		limits: "Real router, local file and PGlite. Remote inference is stubbed.",
	},
	owns: ["src/infrastructure/api/routers/ai-router.ts"],
	histories: {
		arbitrary: fc.array(fc.constantFrom(true, false, undefined), {
			minLength: 1,
			maxLength: 5,
		}),
		runs: 4,
		fixedSeeds: [617],
		fixed: [{ name: "toggle", history: [true, false, true, undefined] }],
	},
	model: (actions) => actions.map((flag) => flag ?? false),
	driver: async (actions, observe) => {
		for (const transparent of actions) {
			remote.mockClear();
			await call(aiRouter.detectAndCropCharacters, { mediaId, transparent });
			expect(remote).toHaveBeenCalledTimes(1);
			const [input] = remote.mock.calls[0];
			expect(input.file.name).toBe("sample.png");
			expect(input.file.size).toBeGreaterThan(0);
			expect(input).not.toHaveProperty("mediaId");
			observe("sent", input.transparent);
		}
	},
	check: (actions, trace, model) =>
		differs(
			actions.join(","),
			law,
			trace.map((t) => t.value),
			model,
		) ?? pass,
	calibrations: [
		{
			name: "ignore transparency",
			law,
			history: { fixed: "toggle" },
			corrupt: (trace) => trace.map((t) => ({ ...t, value: false })),
		},
	],
});

it.each([
	["false", 200],
	["invalid", 400],
] as const)("validates multipart transparent=%s", async (value, status) => {
	remote.mockClear();
	const form = new FormData();
	form.set("file", new File(["test"], "sample.png"));
	form.set("transparent", value);
	const response = await fetch(
		"https://inference.example.org/api/ai/character-crops",
		{ method: "POST", body: form },
	);
	expect(response.status).toBe(status);
	if (status === 200) expect(remote.mock.calls[0][0].transparent).toBe(false);
	else expect(remote).not.toHaveBeenCalled();
});
