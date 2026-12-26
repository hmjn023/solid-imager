import { regionSearchSchema } from "@solid-imager/core/tagging";
import { searchRegions } from "@solid-imager/db";
import { mediaRegions, medias, mediaSources } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import { beforeAll } from "vitest";
import { db } from "~/infrastructure/db";

const ids = Array.from({ length: 25 }, () => crypto.randomUUID()).sort();
const modifiedAt = new Date(0);
beforeAll(async () => {
	const [source] = await db
		.insert(mediaSources)
		.values({
			type: "local",
			name: "gallery",
			connectionInfo: { path: "/unused" },
		})
		.returning();
	await db.insert(medias).values(
		ids.map((id) => ({
			id,
			mediaSourceId: source.id,
			fileName: id,
			filePath: id,
			mediaType: "image" as const,
			width: 10,
			height: 10,
			modifiedAt,
		})),
	);
	await db.insert(mediaRegions).values(
		ids.flatMap((mediaId, i) =>
			Array.from({ length: i === 0 ? 51 : 1 }, (_, j) => ({
				mediaId,
				kind: "manual" as const,
				state: "registered" as const,
				x: 0,
				y: 0,
				width: 1,
				height: 1,
				sourceModifiedAt: modifiedAt,
				sourceRevision: i === 0 && j < 25 ? "stale" : "current",
			})),
		),
	);
});
const law = "region-gallery-pagination";
oracleProperty({
	id: law,
	law: {
		statement:
			"Skip stale regions and group by parent before applying offsets and limits.",
		authority: "#966",
		limits:
			"PGlite with synthetic revisions and one parent spanning multiple SQL batches.",
	},
	owns: ["../../packages/db/src/repositories/regions.ts"],
	histories: {
		arbitrary: fc.record({
			groupByMedia: fc.boolean(),
			offset: fc.integer({ min: 0, max: 50 }),
			limit: fc.integer({ min: 1, max: 25 }),
		}),
		runs: 8,
		fixedSeeds: [966],
		fixed: [
			{
				name: "look ahead",
				history: { groupByMedia: true, offset: 0, limit: 25 },
			},
			{
				name: "last parent",
				history: { groupByMedia: true, offset: 24, limit: 24 },
			},
			{
				name: "per region",
				history: { groupByMedia: false, offset: 24, limit: 24 },
			},
		],
	},
	model: ({ groupByMedia, offset, limit }) =>
		(groupByMedia
			? ids
			: [...Array.from({ length: 25 }, () => ids[0]), ...ids]
		).slice(offset, offset + limit),
	driver: async (history, observe) => {
		const rows = await searchRegions(
			db,
			regionSearchSchema.assert({
				...history,
				targets: [],
				sameRegion: true,
				rating: 0,
				favorite: false,
			}),
			async () => "current",
		);
		observe(
			"page",
			rows.map((row) => row.mediaId),
		);
	},
	check: (_history, trace, expected) =>
		differs("page", law, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "repeat first parent on second page",
			law,
			history: { fixed: "last parent" },
			corrupt: (t) => t.map((e) => ({ ...e, value: [ids[0]] })),
		},
	],
});
