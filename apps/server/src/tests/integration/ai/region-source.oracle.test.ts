import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeRegion, listRegions } from "@solid-imager/db";
import { medias, mediaSources } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import sharp from "sharp";
import { afterAll, beforeAll, expect } from "vitest";
import { db } from "@solid-imager/backend/db";
import { exportRegions } from "@solid-imager/backend/services/region-backup";
import {
	regionSource,
	verifySource,
} from "@solid-imager/backend/services/region-source";

let root: string;
const mediaId = crypto.randomUUID();
const fileName = "sample.png";
const stamp = new Date("2025-01-01T00:00:00Z");
async function replace(red: number) {
	const bytes = await sharp({
		create: {
			width: 8,
			height: 8,
			channels: 3,
			background: { r: red, g: 0, b: 0 },
		},
	})
		.png({ compressionLevel: 0 })
		.toBuffer();
	const path = join(root, fileName);
	await writeFile(path, bytes);
	await utimes(path, stamp, stamp);
	return bytes.length;
}
let size: number;
beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "region-digest-"));
	size = await replace(0);
	const [source] = await db
		.insert(mediaSources)
		.values({
			name: "digest",
			type: "local",
			connectionInfo: { path: root },
		})
		.returning();
	await db.insert(medias).values({
		id: mediaId,
		mediaSourceId: source.id,
		filePath: fileName,
		fileName,
		mediaType: "image",
		width: 8,
		height: 8,
	});
	await changeRegion(db, await regionSource(mediaId), {
		action: "add",
		mediaId,
		box: { x: 0, y: 0, width: 1, height: 1 },
		reason: "manual",
	});
});
afterAll(async () => {
	if (root) await rm(root, { recursive: true, force: true });
});

const law = "region-source-preserved-stat";
oracleProperty({
	id: law,
	law: {
		statement:
			"Modified pixels invalidate regions and archive identity even if the original timestamp, size and dimensions match.",
		authority: "#966",
		limits: "Real uncompressed PNG files, PGlite and one manual region.",
	},
	owns: ["packages/backend/src/services/region-source.ts"],
	histories: {
		arbitrary: fc.integer({ min: 0, max: 255 }),
		runs: 6,
		fixedSeeds: [966],
		fixed: [
			{ name: "same bytes", history: 0 },
			{ name: "different pixels", history: 255 },
		],
	},
	model: (red) => ({ stale: red !== 0, unavailable: red !== 0 }),
	driver: async (red, observe) => {
		await replace(0);
		const original = await regionSource(mediaId);
		expect(await replace(red)).toBe(size);
		if (red)
			await expect(verifySource(original)).rejects.toThrow("Image changed");
		else await verifySource(original);
		const [row] = await listRegions(db, await regionSource(mediaId));
		const archive = (await exportRegions([mediaId])).get(mediaId);
		observe("source", {
			stale: row.stale,
			unavailable: archive?.regions?.[0].originalDigest === null,
		});
	},
	check: (_history, trace, expected) =>
		differs("source", law, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "accept matching file metadata",
			law,
			history: { fixed: "different pixels" },
			corrupt: (trace) =>
				trace.map((event) => ({
					...event,
					value: { stale: false, unavailable: false },
				})),
		},
	],
});
