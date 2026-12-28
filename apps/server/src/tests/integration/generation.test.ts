import { MediaService } from "@solid-imager/backend/services/media-service";
import { recoverMediaPublications } from "@solid-imager/backend/services/recover-media-publications";
import { ServerMediaStorage } from "@solid-imager/backend/storage/server-media-storage";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { initServices } from "~/infrastructure/bootstrap";
import { db } from "@solid-imager/backend/db";
import {
	mediaPublications,
	mediaSources,
	medias,
	generationPresets,
} from "@solid-imager/db/schema";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { handleApiRequest } from "~/infrastructure/api/http-handler";
import profile from "../../../examples/anima.json";

const workflow = {
	90: { class_type: "PrimitiveStringMultiline", inputs: { value: "old" } },
	91: { class_type: "PrimitiveStringMultiline", inputs: { value: "" } },
	92: { class_type: "KSampler", inputs: { seed: 0 } },
	93: { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "anima" } },
	94: {
		class_type: "LoraStack",
		inputs: { switch_1: false, lora_name_1: "", strength_1: 0, clip_1: 0 },
	},
	95: { class_type: "LoadImage", inputs: { image: "blank.png" } },
	96: { class_type: "LazySwitchKJ", inputs: { switch: true } },
};
const preset = {
	id: crypto.randomUUID(),
	name: "Alice",
	kind: "character",
	positivePrompt: "alice",
	negativePrompt: "blur",
	references: [],
	models: ["anima"],
	loras: [{ name: "alice.safetensors", strength: 0.7 }],
};
const settings = {
	positive: "sky",
	negative: "",
	seed: 42,
	references: [],
	useReferences: false,
	useLoras: true,
	presets: [preset],
};
async function invoke(path: string, body?: object) {
	const res = await handleApiRequest(
		new Request("http://localhost/api/generation/" + path, {
			method: body ? "POST" : "GET",
			headers: { "content-type": "application/json" },
			body: body ? JSON.stringify(body) : undefined,
		}),
		() => {},
	);
	const data = await res.json();
	expect(res.status, JSON.stringify(data)).toBe(200);
	return data;
}
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});
function fakeMcp(loraSwitch: boolean | "On" | "Off" = false) {
	vi.stubEnv("COMFY_MCP_URL", "http://local.test/mcp");
	vi.stubEnv("COMFY_MCP_TOKEN", "only-on-server");
	vi.stubEnv(
		"ANIMA_STACK_PROFILE",
		fileURLToPath(new URL("../../../examples/anima.json", import.meta.url)),
	);
	const validated: (typeof workflow)[] = [];
	const submissions: string[] = [];
	vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
		expect(new Headers(init.headers).get("authorization")).toBe(
			"Bearer only-on-server",
		);
		if (url.pathname.startsWith("/artifacts/"))
			return new Response(
				Buffer.from(
					"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
					"base64",
				),
				{ headers: { "Content-Type": "image/png" } },
			);
		if (typeof init.body !== "string") throw new Error("Expected JSON");
		const { id, params } = JSON.parse(init.body);
		const args = params.arguments;
		function reply(structuredContent: object) {
			return new Response(
				"data: " +
					JSON.stringify({
						jsonrpc: "2.0",
						id,
						result: { structuredContent },
					}) +
					"\n\n",
				{ headers: { "content-type": "text/event-stream" } },
			);
		}
		switch (params.name) {
			case "upload_file":
				expect(args.data_base64).toMatch(/^iVBOR/);
				return reply({ input: "mcp/reference.png" });
			case "workflows":
				return reply({
					workflow: {
						...workflow,
						94: {
							...workflow[94],
							inputs: { ...workflow[94].inputs, switch_1: loraSwitch },
						},
					},
					revision: profile.revision,
				});
			case "search_models":
				return reply({ items: [{ name: "alice.safetensors" }], more: false });
			case "validate_workflow":
				validated.push(args.workflow);
				return reply({ valid: true, can_submit: true, plan_id: "plan" });
			case "run_workflow":
				submissions.push(args.request_id);
				if (submissions.length === 1) throw new TypeError("network");
				return reply({ prompt_id: "prompt", status: "pending" });
			case "job":
				return reply({
					prompt_id: "prompt",
					status: args.action === "cancel" ? "cancelled" : "completed",
				});
			case "fetch_outputs":
				return reply({
					outputs: [
						{
							node: "100",
							name: "z.png",
							artifact_id: "out",
							url: "sensitive",
							generation: { positive: "a", row_index: 1, seed: "123" },
						},
						{
							node: "100",
							name: "a.png",
							artifact_id: "second",
							generation: { positive: "b", row_index: 2, seed: "124" },
						},
					],
				});
			default:
				throw new Error(params.name);
		}
	});
	return { validated, submissions };
}
it("keeps the character when swapping outfits and retries with the same request ID", async () => {
	const { validated, submissions } = fakeMcp();
	for (const outfit of ["coat", "dress"]) {
		const prepared = await invoke("prepare", {
			...settings,
			presets: [
				preset,
				{
					...preset,
					id: crypto.randomUUID(),
					kind: "outfit",
					positivePrompt: outfit,
					loras: [],
				},
			],
		});
		expect(prepared.snapshot.positive).toBe("alice, " + outfit + ", sky");
		const result = await invoke(prepared.id + "/run", {});
		expect(result.outputs.slice(0, 1)).toMatchObject([
			{ artifactId: "out", row: 1, positive: "a" },
		]);
		expect(JSON.stringify(result)).not.toContain("sensitive");
		expect((await invoke(prepared.id + "/cancel", {})).status).toBe(
			"cancelled",
		);
	}
	expect(submissions).toHaveLength(3);
	expect(submissions[0]).toBe(submissions[1]);
	expect(validated.map((g) => g[90].inputs.value)).toEqual([
		"alice, coat, sky",
		"alice, dress, sky",
	]);
	expect(validated[0][94].inputs).toMatchObject({
		strength_1: 0.7,
		switch_1: true,
	});
	expect(validated[0][96].inputs.switch).toBe(false);
	expect(workflow[90].inputs.value).toBe("old");
});

it.each([
	{ initial: "Off", useLoras: true, expected: "On" },
	{ initial: "On", useLoras: false, expected: "Off" },
	{ initial: true, useLoras: false, expected: false },
] as const)(
	"sets a LoRA switch from $initial to $expected",
	async ({ initial, useLoras, expected }) => {
		const { validated } = fakeMcp(initial);
		await invoke("prepare", { ...settings, useLoras });
		expect(validated[0][94].inputs.switch_1).toBe(expected);
	},
);

it("rejects unreviewed revisions, missing LoRA and slot overflow before validation", async () => {
	const { validated, submissions } = fakeMcp();
	for (const input of [
		{ ...settings, revision: "previous" },
		{
			...settings,
			presets: [{ ...preset, loras: [{ name: "missing", strength: 1 }] }],
		},
		{
			...settings,
			presets: [{ ...preset, loras: [...preset.loras, ...preset.loras] }],
		},
	]) {
		const response = await handleApiRequest(
			new Request("http://localhost/api/generation/prepare", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(input),
			}),
			() => {},
		);
		expect(response.status).toBe(400);
	}
	expect(validated).toHaveLength(0);
	expect(submissions).toHaveLength(0);
});

it("imports rows in reverse order exactly once and retains the original preset", async () => {
	initServices();
	const dir = await mkdtemp(join(tmpdir(), "anima-"));
	const [source] = await db
		.insert(mediaSources)
		.values({
			type: "local",
			name: crypto.randomUUID(),
			connectionInfo: { path: dir },
		})
		.returning();
	const { id, name, kind, ...rest } = preset;
	await db.insert(generationPresets).values({ id, name, kind, settings: rest });
	try {
		const { validated } = fakeMcp();
		const plan = await invoke("prepare", settings);
		await invoke(plan.id + "/run", {});
		await db
			.update(generationPresets)
			.set({ name: "changed" })
			.where(eq(generationPresets.id, id));
		const get = (artifactId: string) =>
			invoke(plan.id + "/import", { sourceId: source.id, artifactId });
		const [second, duplicate] = await Promise.all([
			get("second"),
			get("second"),
		]);
		expect(duplicate.mediaId).toBe(second.mediaId);
		const first = await get("out");
		expect(second.output).toMatchObject({
			row: 2,
			positive: "b",
			seed: "124",
			negative: null,
		});
		expect(first.output).toMatchObject({ row: 1, positive: "a", seed: "123" });
		expect((await get("second")).mediaId).toBe(second.mediaId);
		expect(
			await db.select().from(medias).where(eq(medias.mediaSourceId, source.id)),
		).toHaveLength(2);
		await db.delete(generationPresets).where(eq(generationPresets.id, id));
		await invoke("prepare", {
			...settings,
			useReferences: true,
			references: [{ sourceId: source.id, mediaId: first.mediaId }],
		});
		expect(validated.at(-1)?.[95].inputs.image).toBe("mcp/reference.png");
		expect(validated.at(-1)?.[96].inputs.switch).toBe(true);
		const history = await invoke("media/" + first.mediaId);
		expect(history.snapshot.settings.presets[0]).toEqual(preset);
		expect(JSON.stringify(history)).not.toMatch(/sensitive|only-on-server/);
	} finally {
		await db.delete(mediaSources).where(eq(mediaSources.id, source.id));
		await rm(dir, { recursive: true, force: true });
	}
});

it("publishes only one file for competing destination sources", async () => {
	initServices();
	fakeMcp();
	const dir = await mkdtemp(join(tmpdir(), "competing-"));
	const sources = await db
		.insert(mediaSources)
		.values(
			await Promise.all(
				["a", "b"].map(async (name) => ({
					type: "local" as const,
					name: crypto.randomUUID(),
					connectionInfo: { path: await mkdtemp(join(dir, name)) },
				})),
			),
		)
		.returning();
	try {
		const plan = await invoke("prepare", settings);
		await invoke(plan.id + "/run", {});
		const results = await Promise.all(
			sources.map((source) =>
				invoke(plan.id + "/import", { sourceId: source.id, artifactId: "out" }),
			),
		);
		expect(results[0].mediaId).toBe(results[1].mediaId);
		const rows = await Promise.all(
			sources.map((source) =>
				db.select().from(medias).where(eq(medias.mediaSourceId, source.id)),
			),
		);
		expect(rows.flat()).toHaveLength(1);
		const sourceId = results[0].sourceId;
		const targetId = sources[0].id === sourceId ? sources[1].id : sources[0].id;
		const original = results[0].mediaId;
		const copy = await MediaService.copyMedia(original, targetId);
		expect(await invoke("media/" + copy.media.id)).toBeNull();
		const moved = await MediaService.moveMedia(original, targetId);
		expect(await invoke("media/" + original)).toBeNull();
		expect(await invoke("media/" + moved.media.id)).toMatchObject({
			id: plan.id,
			sourceId: targetId,
			output: results[0].output,
		});
		expect(
			(await invoke(plan.id + "/import", { sourceId, artifactId: "out" }))
				.mediaId,
		).toBe(moved.media.id);
	} finally {
		for (const source of sources)
			await db.delete(mediaSources).where(eq(mediaSources.id, source.id));
		await rm(dir, { recursive: true, force: true });
	}
});

it.each([false, true])(
	"recovers an interrupted output with a competing retry: %s",
	async (retry) => {
		initServices();
		fakeMcp();
		const dir = await mkdtemp(join(tmpdir(), "generation-recovery-"));
		const [source] = await db
			.insert(mediaSources)
			.values({
				type: "local",
				name: crypto.randomUUID(),
				connectionInfo: { path: dir },
			})
			.returning();
		const [other] = await db
			.insert(mediaSources)
			.values({
				type: "local",
				name: crypto.randomUUID(),
				connectionInfo: { path: await mkdtemp(join(dir, "other-")) },
			})
			.returning();
		const save = ServerMediaStorage.saveFile;
		const spy = vi
			.spyOn(ServerMediaStorage, "saveFile")
			.mockImplementationOnce((base, file, options) => {
				const publish = options.publish;
				if (!publish) throw new Error("Missing publication");
				return save(base, file, {
					...options,
					publish: (info, commit) =>
						publish(info, async (tx) => {
							await commit(tx);
							throw new Error("Interrupted after publication");
						}),
				});
			});
		try {
			const plan = await invoke("prepare", settings);
			await invoke(plan.id + "/run", {});
			const response = await handleApiRequest(
				new Request("http://localhost/api/generation/" + plan.id + "/import", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ sourceId: source.id, artifactId: "second" }),
				}),
				() => {},
			);
			expect(response.status).toBeGreaterThanOrEqual(400);
			const images = () =>
				db.select().from(medias).where(eq(medias.mediaSourceId, source.id));
			expect(await images()).toHaveLength(0);
			const winner = retry
				? await invoke(plan.id + "/import", {
						sourceId: other.id,
						artifactId: "second",
					})
				: null;
			vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline")));
			await recoverMediaPublications();
			await recoverMediaPublications();
			expect(
				await db
					.select()
					.from(mediaPublications)
					.where(eq(mediaPublications.sourceId, source.id)),
			).toHaveLength(0);
			if (winner) {
				expect(await images()).toHaveLength(0);
				expect(
					(await readdir(dir)).filter((file) => file.endsWith(".png")),
				).toHaveLength(0);
				expect(await invoke("media/" + winner.mediaId)).toMatchObject({
					id: plan.id,
					sourceId: other.id,
					output: { artifactId: "second" },
				});
				return;
			}
			const rows = await images();
			expect(rows).toHaveLength(1);
			expect(await invoke("media/" + rows[0].id)).toMatchObject({
				id: plan.id,
				sourceId: source.id,
				output: { artifactId: "second", positive: "b", seed: "124", row: 2 },
			});
		} finally {
			spy.mockRestore();
			await db.delete(mediaSources).where(eq(mediaSources.id, other.id));
			await db.delete(mediaSources).where(eq(mediaSources.id, source.id));
			await rm(dir, { recursive: true, force: true });
		}
	},
);
