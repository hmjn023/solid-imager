import { configureVideoTools } from "@solid-imager/backend/utils/ffmpeg";
import { verifyVideoTools } from "./verify-video";
import { isRecord } from "@solid-imager/core/utils";
import { createDesktopHttp } from "@solid-imager/backend/api/desktop-http";
import { startMediaServer } from "./media-server";
import { startConnectionProbe, writeProbeImage } from "./fixtures";
import { defaultAppConfig } from "@solid-imager/core/config";
import { runWebView, VIEW_URL } from "./window";
import { PGlite } from "@electric-sql/pglite";
import { FileWatcherManager } from "@solid-imager/backend/jobs/file-watcher-manager";
import { FileWatcherService } from "@solid-imager/backend/jobs/file-watcher-service";
import { createModels } from "./models";
import { hasPendingModelWork } from "@solid-imager/backend/jobs/model-usage";
import { createBackend } from "@solid-imager/backend";
import { migratePglite } from "@solid-imager/backend/migrate";
import { db as database } from "@solid-imager/backend/db";
import { existsSync } from "node:fs";
import sharp from "sharp";
import { strict as assert } from "node:assert";
import { createConnections } from "./connections";
import { join } from "node:path";
import { mkdir, readdir, rename } from "node:fs/promises";

export async function runDesktop(directory: string, verify: boolean) {
	await mkdir(directory, { recursive: true });
	const video = join(import.meta.dir, "_libs/video");
	configureVideoTools(join(video, "ffmpeg"), join(video, "ffprobe"));
	if (verify) await verifyVideoTools(directory);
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
	if (verify && !existsSync(join(directory, "library")))
		await verifyModelGuard(directory);
	else if (verify) await verifyShutdownDuringSync();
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
			await runWebView(backend.client, media.access, connections.connection);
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
			media.access,
			connections.connection,
			library,
			Boolean(probe),
		);
		assert(report);
		if (probe) {
			for (const hit of [
				"A/projects",
				"A/reconnected",
				"B/projects",
				"offline",
			])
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
			const [source] = await backend.client.sources.list();
			assert(source?.id);
			await FileWatcherService.stopMonitoring(source.id);
			const offline = library + "-offline";
			await rename(library, offline);
			try {
				const unavailable = await backend.client.sources.sync({
					ids: [source.id],
				});
				assert.equal(unavailable.results[0].success, false);
				assert(!FileWatcherManager.isWatching(source.id));
			} finally {
				await rename(offline, library);
			}
			const { results } = await backend.client.sources.sync({
				ids: [source.id],
			});
			assert(results[0].success && FileWatcherManager.isWatching(source.id));
			console.log(
				"PASS offline source failure and recovery via manual sync; local Pixiv login",
			);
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

// Keep the worker stopped so the fixture cannot be claimed during the check.
async function verifyModelGuard(directory: string) {
	const backend = createBackend({ backgroundWorker: false });
	try {
		await backend.start();
		const db = database.$client;
		assert(db instanceof PGlite);
		const manager = createModels(
			join(directory, "guard-fixture"),
			hasPendingModelWork,
		);
		const id = crypto.randomUUID();
		await db.query(
			"INSERT INTO active_runs (id,type) VALUES ($1,'extract_ccip_vector')",
			[id],
		);
		try {
			for (const status of ["pending", "in_progress"]) {
				await db.query("UPDATE active_runs SET status=$1 WHERE id=$2", [
					status,
					id,
				]);
				await assert.rejects(
					manager.models({ action: "remove", id: "ccip" }),
					/Model in use/,
				);
			}
		} finally {
			await db.query("DELETE FROM active_runs WHERE id=$1", [id]);
		}
		assert.equal(await hasPendingModelWork(), false);
		console.log(
			"PASS model removal guard for pending and running individual jobs",
		);
	} finally {
		await backend.close();
	}
}

// Run before maintenance so that the manual RPC owns this watcher startup.
async function verifyShutdownDuringSync() {
	const backend = createBackend({ backgroundWorker: false });
	try {
		await backend.start();
		const [source] = await backend.client.sources.list();
		assert(source?.id);
		const generation = FileWatcherManager.beginStart(source.id);
		const sync = backend.client.sources.sync({ ids: [source.id] });
		// Let the local router enter startMonitoring, but do not wait for filesystem IO.
		for (
			let i = 0;
			i < 200 && FileWatcherManager.isCurrentStart(source.id, generation);
			i++
		)
			await Promise.resolve();
		assert(
			!FileWatcherManager.isCurrentStart(source.id, generation),
			"Manual sync did not start",
		);
		const [result] = await Promise.all([sync, backend.close()]);
		assert.equal(result.results[0].success, false);
		assert(!FileWatcherManager.isWatching(source.id));
		console.log("PASS shutdown during manual sync");
	} finally {
		await backend.close();
	}
}
