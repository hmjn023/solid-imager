import { db } from "@solid-imager/backend/db";
import { services } from "@solid-imager/backend/service-registry";
import { characters, medias, mediaSources } from "@solid-imager/db/schema";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { handleApiRequest } from "~/infrastructure/api/http-handler";
import { initServices } from "~/infrastructure/bootstrap";

async function request(path: string, method = "GET", data?: object) {
	return handleApiRequest(
		new Request("http://localhost/api/" + path, {
			method,
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				host: "localhost",
			},
			body: data ? JSON.stringify(data) : undefined,
		}),
		() => {},
	);
}

const outfit = {
	kind: "outfit",
	name: "Blue coat",
	positivePrompt: "blue coat",
	negativePrompt: "hat",
	loras: [{ name: "coat.safetensors", strength: 0.8, clipStrength: 0.6 }],
	models: ["Anima"],
	references: [],
};

it("keeps stable IDs, independent outfit copies and dangling references without deleting media", async () => {
	const [source] = await db
		.insert(mediaSources)
		.values({
			name: "presets",
			type: "local",
			connectionInfo: { path: "/tmp" },
		})
		.returning();
	const [media] = await db
		.insert(medias)
		.values({
			mediaSourceId: source.id,
			mediaType: "image",
			fileName: "test.png",
			filePath: "test.png",
			width: 10,
			height: 10,
		})
		.returning();
	const [character] = await db
		.insert(characters)
		.values({ name: "Test" })
		.returning();
	const ref = { sourceId: source.id, mediaId: media.id };
	const data = {
		...outfit,
		characterId: character.id,
		thumbnail: ref,
		references: [ref],
	};
	const response = await request("generation-presets", "POST", data);
	expect(response.status).toBe(200);
	const original = await response.json();
	expect(original).toMatchObject({
		...data,
		missingCharacter: false,
		missingReferences: [],
	});
	const path = "generation-presets/" + original.id;
	const copy = await (
		await request(path + "/duplicate", "POST", { name: data.name })
	).json();
	expect(copy.id).not.toBe(original.id);
	expect(copy).toMatchObject(data);
	const search = await request(
		"generation-presets?kind=outfit&name=COAT&characterId=" + character.id,
	);
	expect(await search.json()).toHaveLength(2);
	expect(await (await request("generation-presets?kind=style")).json()).toEqual(
		[],
	);
	expect((await request(path, "DELETE")).status).toBe(200);
	expect((await request(path)).status).toBe(404);
	expect((await request(path, "PUT", { data })).status).toBe(404);
	expect(
		(await request(path + "/duplicate", "POST", { name: data.name })).status,
	).toBe(404);
	expect((await request(path, "DELETE")).status).toBe(404);
	expect(
		await db.select().from(medias).where(eq(medias.id, media.id)),
	).toHaveLength(1);
	await db
		.update(medias)
		.set({ status: "deleted" })
		.where(eq(medias.id, media.id));
	expect(
		await (await request("generation-presets/" + copy.id)).json(),
	).toMatchObject({ missingReferences: [ref], missingCharacter: false });
	await db.delete(mediaSources).where(eq(mediaSources.id, source.id));
	await db.delete(characters).where(eq(characters.id, character.id));
	expect(
		await (await request("generation-presets/" + copy.id)).json(),
	).toMatchObject({
		...data,
		missingReferences: [ref],
		missingCharacter: true,
	});
});

async function rpc(method: string, params: object) {
	const response = await request("mcp", "POST", {
		jsonrpc: "2.0",
		id: 1,
		method,
		params,
	});
	const text = await response.text();
	expect(response.status, text).toBe(200);
	return JSON.parse(
		text
			.split("\n")
			.find((line) => line.startsWith("data:"))
			?.slice(5) ?? text,
	);
}
it("publishes each generation operation separately over Streamable HTTP", async () => {
	initServices();
	const config = services.getConfigService();
	const current = config.getConfig();
	const names = ["list", "get", "create", "update", "duplicate", "delete"].map(
		(action) => "generationPresets_" + action,
	);
	const mock = vi.spyOn(config, "getConfig");
	const enable = (http: string[]) =>
		mock.mockReturnValue({ ...current, mcp: { ...current.mcp, http } });
	const call = (action: string, args: object) =>
		rpc("tools/call", { name: "generationPresets_" + action, arguments: args });
	try {
		enable(names);
		expect(
			(await rpc("tools/list", {})).result.tools
				.map((tool: { name: string }) => tool.name)
				.sort(),
		).toEqual([...names].sort());
		const ref = { sourceId: crypto.randomUUID(), mediaId: crypto.randomUUID() };
		const created = await call("create", {
			...outfit,
			name: "MCP coat",
			references: [ref],
		});
		const { id } = created.result.structuredContent;
		const copy = await call("duplicate", { id, name: "MCP coat" });
		const copyId = copy.result.structuredContent.id;
		expect(copyId).not.toBe(id);
		const found = await call("list", { kind: "outfit", name: "MCP coat" });
		expect(JSON.stringify(found.result)).toContain(id);
		expect(JSON.stringify(found.result)).toContain(copyId);
		expect(
			(await call("delete", { id: copyId })).result.structuredContent,
		).toEqual({ success: true });
		expect((await call("get", { id })).result.structuredContent).toMatchObject({
			id,
			loras: outfit.loras,
			references: [ref],
			missingReferences: [ref],
		});
		const edited = { ...outfit, positivePrompt: "new coat" };
		await call("update", { id, data: edited });
		expect((await call("get", { id })).result.structuredContent).toMatchObject(
			edited,
		);
		enable(["generationPresets_get"]);
		const denied = await call("delete", { id });
		expect(denied.error ?? denied.result?.isError).toBeTruthy();
		expect((await call("get", { id })).result.structuredContent.id).toBe(id);
	} finally {
		mock.mockRestore();
	}
});
