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

import { afterEach, expect, it, vi } from "vitest";
import { handleApiRequest } from "~/infrastructure/api/http-handler";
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
	seed: "18446744073709551615",
	references: [],
	useReferences: false,
	useLoras: true,
	presets: [preset],
};

function record(id: string, artifactId: string) {
	const second = artifactId === "second";
	return {
		id,
		promptId: "external",
		snapshot: {
			settings,
			revision: "v1",
			model: "anima",
			positive: "sky",
			negative: "",
			references: [],
			loras: [],
			changes: [],
		},
		output: {
			artifactId,
			node: "100",
			row: second ? 2 : 1,
			batch: 0,
			positive: second ? "b" : "a",
			negative: null,
			seed: second ? "124" : "123",
		},
	};
}
const base = "http://localhost/api/generation/";
function upload(id: string, sourceId: string, artifactId: string) {
	const form = new FormData();
	form.set("sourceId", sourceId);
	form.set("record", JSON.stringify(record(id, artifactId)));
	form.set(
		"file",
		new File(
			[
				Buffer.from(
					"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
					"base64",
				),
			],
			"image.png",
			{ type: "image/png" },
		),
	);
	return handleApiRequest(
		new Request(base + "import", { method: "POST", body: form }),
		() => {},
	);
}
async function invoke(
	path: string,
	body?: { sourceId: string; artifactId: string },
) {
	const res = body
		? await upload(path, body.sourceId, body.artifactId)
		: await handleApiRequest(new Request(base + path), () => {});
	const data = await res.json();
	expect(res.status, JSON.stringify(data)).toBe(200);
	return data;
}
afterEach(() => vi.unstubAllGlobals());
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
		const externalId = crypto.randomUUID();
		await db
			.update(generationPresets)
			.set({ name: "changed" })
			.where(eq(generationPresets.id, id));
		const get = (artifactId: string) =>
			invoke(externalId, { sourceId: source.id, artifactId });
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
		const history = await invoke("media/" + first.mediaId);
		expect(history.snapshot.settings.presets[0]).toEqual(preset);
		expect(history.snapshot.settings.seed).toBe(settings.seed);
		expect(history).not.toHaveProperty("planId");
	} finally {
		await db.delete(mediaSources).where(eq(mediaSources.id, source.id));
		await rm(dir, { recursive: true, force: true });
	}
});

it("publishes only one file for competing destination sources", async () => {
	initServices();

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
		const externalId = crypto.randomUUID();
		const results = await Promise.all(
			sources.map((source) =>
				invoke(externalId, { sourceId: source.id, artifactId: "out" }),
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
		const put = (id: string) =>
			handleApiRequest(
				new Request(base + "media/" + copy.media.id, {
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(record(id, "new")),
				}),
				() => {},
			);
		const runId = crypto.randomUUID();
		expect((await put(runId)).status).toBe(200);
		expect((await put(runId)).status).toBe(200);
		expect((await put(crypto.randomUUID())).status).toBe(409);
		expect((await invoke("media/" + copy.media.id)).id).toBe(runId);
		const moved = await MediaService.moveMedia(original, targetId);
		expect(await invoke("media/" + original)).toBeNull();
		expect(await invoke("media/" + moved.media.id)).toMatchObject({
			id: externalId,
			sourceId: targetId,
			output: results[0].output,
		});
		expect(
			(await invoke(externalId, { sourceId, artifactId: "out" })).mediaId,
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
			const externalId = crypto.randomUUID();
			const response = await upload(externalId, source.id, "second");
			expect(response.status).toBeGreaterThanOrEqual(400);
			const images = () =>
				db.select().from(medias).where(eq(medias.mediaSourceId, source.id));
			expect(await images()).toHaveLength(0);
			const winner = retry
				? await invoke(externalId, {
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
					id: externalId,
					sourceId: other.id,
					output: { artifactId: "second" },
				});
				return;
			}
			const rows = await images();
			expect(rows).toHaveLength(1);
			expect(await invoke("media/" + rows[0].id)).toMatchObject({
				id: externalId,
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
