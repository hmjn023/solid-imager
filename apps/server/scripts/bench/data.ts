import { mkdir, utimes } from "node:fs/promises";
import { join } from "node:path";
import { relations, type DrizzleExecutor } from "@solid-imager/db";
import {
	mediaGenerationInfo,
	mediaSources,
	medias,
	mediaTags,
	tags,
} from "@solid-imager/db/schema";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { createPglite } from "../../src/infrastructure/db/pglite";

export function dataset(size: number, seed: number, sources = 2) {
	const id = (n: number) =>
		seed.toString(16).padStart(8, "0") +
		"-0000-4000-8000-" +
		n.toString(16).padStart(12, "0");
	const sourceIds = Array.from({ length: sources }, (_, i) => id(i));
	const labels = ["forest", "portrait"].map((name, i) => ({
		name,
		id: id(i + 10),
	}));
	const rows = Array.from({ length: size }, (_, i) => {
		const date = new Date(Date.UTC(2025, 0, 1) - i * 1000);
		const fileName = "bench-" + String(i).padStart(6, "0") + ".png";
		const variant = (i + seed) % 16;
		return {
			id: id(100 + i),
			mediaSourceId: sourceIds[i % sources],
			fileName,
			filePath: fileName,
			mediaType: "image" as const,
			width: 640 + 32 * variant,
			height: 576 + 16 * variant,
			fileSize: 1024,
			createdAt: date,
			modifiedAt: date,
			indexedAt: date,
			status: "active" as const,
			names: labels.filter((_, j) => (i + seed) % (j ? 17 : 3) === 0),
		};
	});
	return { rows, sourceIds, labels };
}
export type Dataset = ReturnType<typeof dataset>;

async function images(dir: string, data: Dataset) {
	for (const source of data.sourceIds) {
		await mkdir(join(dir, "media", source), { recursive: true });
		await mkdir(join(dir, "thumbnails", source, "256"), { recursive: true });
	}
	const variants = new Map<number, Promise<Buffer[]>>();
	const pending = data.rows.values();
	await Promise.all(
		Array.from({ length: 6 }, async () => {
			for (const row of pending) {
				const { width, height, mediaSourceId, id, fileName } = row;
				let buffers = variants.get(width);
				if (!buffers) {
					const svg = Buffer.from(
						`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#${(width * 13067).toString(16)}"/><circle cx="320" cy="300" r="${width / 5}" fill="white"/></svg>`,
					);
					buffers = Promise.all([
						sharp(svg).png().toBuffer(),
						...[512, 256].map((n) => sharp(svg).resize(n).webp().toBuffer()),
					]);
					variants.set(width, buffers);
				}
				const [original, large, small] = await buffers;
				row.fileSize = original.length;
				await Bun.write(join(dir, "media", mediaSourceId, fileName), original);
				await utimes(
					join(dir, "media", mediaSourceId, fileName),
					row.createdAt,
					row.modifiedAt,
				);
				await Bun.write(
					join(dir, "thumbnails", mediaSourceId, id + ".webp"),
					large,
				);
				await Bun.write(
					join(dir, "thumbnails", mediaSourceId, "256", id + ".webp"),
					small,
				);
			}
		}),
	);
}

export async function seedDatabase(
	db: DrizzleExecutor,
	dir: string,
	data: Dataset,
	files: "none" | "web",
) {
	if (files === "web") await images(dir, data);
	await db.insert(mediaSources).values(
		data.sourceIds.map((id) => ({
			id,
			name: "Bench " + id,
			type: "local" as const,
			connectionInfo: { path: join(dir, "media", id) },
		})),
	);
	await db.insert(tags).values(data.labels);
	for (let i = 0; i < data.rows.length; i += 500) {
		const rows = data.rows.slice(i, i + 500);
		await db.insert(medias).values(rows.map(({ names, ...row }) => row));
		await db.insert(mediaGenerationInfo).values(
			rows.map((row) => ({
				mediaId: row.id,
				metadata: { fixture: "bench" },
			})),
		);
		const links = rows.flatMap((row) =>
			row.names.map((label) => ({ mediaId: row.id, tagId: label.id })),
		);
		if (links.length) await db.insert(mediaTags).values(links);
	}
	await db.execute(sql`ANALYZE`);
}

export async function withDatabase(
	dir: string,
	data: Dataset,
	files: Parameters<typeof seedDatabase>[3],
	run?: (db: DrizzleExecutor) => Promise<void>,
) {
	const client = createPglite(join(dir, "pglite"));
	try {
		const db = drizzle({ client, relations });
		await migrate(db, {
			migrationsFolder: join(import.meta.dir, "../../drizzle"),
		});
		await seedDatabase(db, dir, data, files);
		if (run) await run(db);
	} finally {
		await client.close();
	}
}
