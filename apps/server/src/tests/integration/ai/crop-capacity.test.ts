import { readFile } from "node:fs/promises";
import { mediaRegions, mediaSources, medias } from "@solid-imager/db/schema";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { db } from "@solid-imager/backend/db";

it("counts empty images, rejects stale and inactive crops, and estimates selected CCIP payload", async () => {
	const sourceId = crypto.randomUUID();
	const modifiedAt = new Date("2026-01-01T00:00:00Z");
	await db.insert(mediaSources).values({
		id: sourceId,
		name: sourceId,
		type: "local",
		connectionInfo: { path: "/unused" },
	});
	const ids = Array.from({ length: 4 }, () => crypto.randomUUID());
	await db.insert(medias).values(
		ids.map((id) => ({
			id,
			mediaSourceId: sourceId,
			filePath: id,
			fileName: id,
			mediaType: "image" as const,
			width: 256,
			height: 256,
			modifiedAt,
		})),
	);
	const base = {
		kind: "person" as const,
		state: "registered" as const,
		sourceModifiedAt: modifiedAt,
		x: 0,
		y: 0,
		width: 0.4,
		height: 0.5,
		score: 0.9,
	};
	await db.insert(mediaRegions).values([
		{ ...base, mediaId: ids[0], state: "excluded" },
		{ ...base, mediaId: ids[0], state: "candidate" },
		{ ...base, mediaId: ids[0], sourceModifiedAt: new Date(0) },
		{
			mediaId: ids[0],
			kind: "full",
			state: "registered",
			sourceModifiedAt: modifiedAt,
		},
		{ ...base, mediaId: ids[1], kind: "manual", score: null },
		{ ...base, mediaId: ids[2] },
		{ ...base, mediaId: ids[2], x: 0.5 },
		{ ...base, mediaId: ids[3] },
		{ ...base, mediaId: ids[3], score: 0.3 },
		{ ...base, mediaId: ids[3], width: 0.01 },
	]);
	const query = await readFile(
		new URL("../../../../scripts/crop-capacity.sql", import.meta.url),
		"utf8",
	);
	const rows = await db
		.select({
			crops: sql`crops`.mapWith(Number),
			selected: sql`selected`.mapWith(Number),
			bytes: sql`selected_payload_bytes`.mapWith(Number),
		})
		.from(sql`(${sql.raw(query)}) AS stats`)
		.where(sql`source_id=${sourceId}`)
		.orderBy(sql`crops`);
	expect(rows).toEqual([
		{ crops: 0, selected: 0, bytes: 0 },
		{ crops: 1, selected: 1, bytes: 3072 },
		{ crops: 2, selected: 2, bytes: 6144 },
		{ crops: 3, selected: 0, bytes: 0 },
	]);
});
