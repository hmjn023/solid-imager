import { isRecord } from "@solid-imager/core/utils";
import { createDesktopHttp } from "@solid-imager/backend/api/desktop-http";
import { startMediaServer } from "./media-server";
import { startConnectionProbe, writeProbeImage } from "./fixtures";
import { defaultAppConfig } from "@solid-imager/core/config";
import { runWebView, VIEW_URL } from "./window";
import { PGlite } from "@electric-sql/pglite";
import { createBackend } from "@solid-imager/backend";
import { migratePglite } from "@solid-imager/backend/migrate";
import { db as database } from "@solid-imager/backend/db";
import { existsSync } from "node:fs";
import sharp from "sharp";
import { strict as assert } from "node:assert";
import { createConnections } from "./connections";
import { join } from "node:path";
import { mkdir, readdir } from "node:fs/promises";

export async function runDesktop(directory: string, verify: boolean) {
	await mkdir(directory, { recursive: true });
	const data = join(directory, "postgres");
	const lock = join(data, ".solid-imager-lock");
	Object.assign(process.env, {
		DB_HOST: "pglite",
		HF_HOME: join(directory, "models"),
		ORT_DYLIB_PATH: join(
			import.meta.dir,
			"_libs/onnxruntime/libonnxruntime.so.1.29.0",
		),
		SOLID_IMAGER_DESKTOP_BATCHES: "1",
		PGLITE_DATA_DIR: data,
		CONFIG_PATH: join(directory, "config.json"),
		SOLID_IMAGER_JOB_TRANSFER_DIR: join(directory, "transfers"),
	});
	assert(
		existsSync(process.env.ORT_DYLIB_PATH ?? ""),
		"Bundled ONNX Runtime missing",
	);
	if (verify && process.env.SOLID_IMAGER_VERIFY_AI === "1")
		process.env.SOLID_IMAGER_VERIFY_RUNTIME = process.env.ORT_DYLIB_PATH;
	const config = join(directory, "config.json");
	if (!existsSync(config))
		await Bun.write(
			config,
			JSON.stringify({
				...defaultAppConfig,
				storage: {
					...defaultAppConfig.storage,
					thumbnailDir: join(directory, "thumbnails"),
				},
			}),
		);
	await migratePglite(data, join(import.meta.dir, "../drizzle"));
	const backend = createBackend();
	let probe: Awaited<ReturnType<typeof startConnectionProbe>> | undefined;
	let media: ReturnType<typeof startMediaServer> | undefined;
	try {
		await backend.start();
		assert(existsSync(lock));
		const connections = createConnections(
			directory,
			verify ? join(directory, "tauri-settings.json") : undefined,
		);
		media = startMediaServer(
			backend.client.media,
			createDesktopHttp(),
			connections.forward,
		);
		if (!verify) {
			await runWebView(backend.client, media.base, connections.connection);
			return;
		}
		const db = database.$client;
		assert(db instanceof PGlite);
		await db.exec(`
			CREATE SCHEMA IF NOT EXISTS probe;
			CREATE TABLE IF NOT EXISTS probe.images (
				id integer PRIMARY KEY,
				label text NOT NULL,
				embedding vector(3) NOT NULL
			);
		`);
		const { rows } = await db.query(`
			SELECT label, embedding <-> '[1,2,4]'::vector AS distance,
				similarity(label, 'solid') AS score
			FROM probe.images WHERE id = 1
		`);
		const library = join(directory, "library");
		if (!rows.length) probe = await startConnectionProbe(directory);
		if (!rows.length) await writeProbeImage(library, "lagoon");
		const report = await runWebView(
			backend.client,
			media.base,
			connections.connection,
			library,
			Boolean(probe),
		);
		assert(report);
		if (probe) {
			for (const hit of ["A/projects", "B/projects", "offline"])
				assert(probe.hits.has(hit), hit);
			console.log("PASS remote A → B → offline → local");
		}
		const settings: unknown = JSON.parse(
			await connections.connection({ action: "load" }),
		);
		assert(
			isRecord(settings) &&
				settings.activeServerId === null &&
				Array.isArray(settings.servers),
		);
		assert.equal(settings.servers.length, 3);
		assert.deepEqual(
			(await readdir(library)).filter((file) => file.endsWith(".png")).sort(),
			["lagoon.png", "sunset.png"],
		);
		for (const index of [1, 2]) {
			const files = await readdir(library + "-transfer-" + index, {
				recursive: true,
			});
			assert(!files.some((file) => file.endsWith(".png")));
			if (index === 1) assert(files.includes("album"));
		}

		assert.equal(report.url, VIEW_URL);
		assert.equal(report.sources, 1);
		assert.equal(report.phase, rows.length === 0 ? "write" : "read");
		const saved = await backend.client.projects.get({ id: report.projectId });
		assert.equal(saved.name, "Electrobun probe");
		const file = join(directory, "thumbnail.webp");
		if (rows.length === 0) {
			const png = await sharp({
				create: { width: 128, height: 96, channels: 3, background: "#08766a" },
			})
				.png()
				.toBuffer();
			await sharp(png).resize(32).webp({ lossless: true }).toFile(file);
			await db.query("INSERT INTO probe.images VALUES (1, $1, '[1,2,3]')", [
				"solid",
			]);
		} else {
			assert.deepEqual(rows, [{ label: "solid", distance: 1, score: 1 }]);
		}
		const { data, info } = await sharp(file)
			.raw()
			.toBuffer({ resolveWithObject: true });
		assert.equal(info.width, 32);
		assert.equal(info.height, 24);
		assert.deepEqual([...data.subarray(0, 3)], [8, 118, 106]);
		return {
			...report,
			bun: Bun.version,
			sharp: sharp.versions.sharp,
			vips: sharp.versions.vips,
			postgres: (await db.query("SHOW server_version")).rows[0],
			rows,
		};
	} finally {
		try {
			await probe?.stop();
			await media?.close();
		} finally {
			await backend.close();
		}
		assert(!existsSync(lock));
	}
}
