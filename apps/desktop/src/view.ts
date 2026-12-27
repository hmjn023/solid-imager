import { createViewFetch } from "./media-access";
import { mediaContentPath } from "@solid-imager/core/http";
import type { JobEvent, SourceEvent } from "@solid-imager/core/events";
import type {
	DesktopBridge,
	DesktopQueries,
} from "@solid-imager/core/contract";
import { Electroview } from "electrobun/view";
import { ORPCError } from "@orpc/client";
import {
	createImportEvents,
	createDesktopClient,
	type ProbeReport,
} from "./ipc";
import { createJobEvents } from "./job-events";

const importEvents = createImportEvents();
const jobEvents = createJobEvents();
const listeners = new Set<(event: SourceEvent) => void>();
const rpc = Electroview.defineRPC({
	maxRequestTime: 10000,
	handlers: {
		messages: {
			jobEvent: jobEvents.publish,
			importEvent: (event) => importEvents.publish(event),
			sourceEvent(event) {
				for (const listener of listeners) listener(event);
			},
		},
	},
});
new Electroview({ rpc });
const { request, send } = rpc.proxy;

const client = createDesktopClient(
	(input) =>
		["imports", "downloads", "tags", "characters", "ai", "thumbnails"].includes(
			input.path[0],
		) ||
		(input.path[0] === "media" &&
			[
				"searchSemantic",
				"searchSimilar",
				"sync",
				"move",
				"copy",
				"delete",
				"bulkDelete",
				"bulkMove",
				"bulkCopyToSource",
				"bulkMoveToSource",
			].includes(input.path[1])) ||
		(input.path[0] === "jobs" &&
			["cancel", "retry", "retryProcessing", "delete"].includes(
				input.path[1],
			)) ||
		(input.path[0] === "sources" &&
			["sync", "delete", "update"].includes(input.path[1]))
			? request.api(input, { maxRequestTime: Infinity })
			: request.api(input),
	jobEvents,
	importEvents,
);

async function waitFor<T>(
	read: () => T | undefined,
	stage: string,
	timeout = 12000,
) {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		const result = read();
		if (result !== undefined) return result;
		await new Promise((resolve) => setTimeout(resolve, 60));
	}
	throw new Error("Timed out waiting for " + stage);
}

async function verifyModels(queries: DesktopQueries, first: boolean) {
	await queries.openModels();
	const models = await request.models({ action: "list" });
	if (
		models.length !== 3 ||
		(first && models.some((item) => item.status !== "missing"))
	)
		throw new Error("Expected isolated model cache");
	const button = (action: string) =>
		waitFor(
			() =>
				document.querySelector<HTMLButtonElement>(
					'[data-model="ccip"] [data-model-action="' + action + '"]',
				) ?? undefined,
			action,
		);
	if (first) {
		(await button("download")).click();
		await waitFor(
			() => {
				const state = document
					.querySelector('[data-model="ccip"]')
					?.getAttribute("data-state");
				if (state === "failed") throw new Error("CCIP download failed");
				return state === "ready" ? true : undefined;
			},
			"CCIP download",
			300000,
		);
	} else if (
		!models.some((item) => item.id === "ccip" && item.status === "ready")
	)
		throw new Error("Model lost on restart");
	await button("remove");
}

async function verifyInference(
	sourceId: string,
	model: "ccip" | "pixai" | "gemma",
) {
	const scope = { mediaSourceId: sourceId, force: true };
	const { jobId } =
		model === "ccip"
			? await client.ai.startBatchCcipExtraction(scope)
			: model === "pixai"
				? await client.ai.startBatchTagging(scope)
				: await client.ai.startBatchEmbeddingExtraction(scope);
	const until = Date.now() + 120000;
	while (Date.now() < until) {
		const job = await client.jobs.get({ id: jobId });
		if (job.status === "completed" && job.progress?.processed === 2) return;
		if (job.status === "failed") throw new Error(model + " inference failed");
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
	throw new Error(model + " inference timeout");
}

async function verifyJobs(queries: DesktopQueries, sourceId: string) {
	const scope = { mediaSourceId: sourceId, force: true };
	const scans = await Promise.all([
		client.ai.scanBatchCcipTargets(scope),
		client.ai.scanBatchTaggingTargets(scope),
		client.ai.scanBatchEmbeddingTargets(scope),
	]);
	if (scans.some((item) => item.count !== 2))
		throw new Error("AI target counts " + JSON.stringify(scans));
	await queries.openJobs();
	const events: JobEvent[] = [];
	const abort = new AbortController();
	const stream = await client.jobs.events(undefined, { signal: abort.signal });
	const consume = (async () => {
		for await (const event of stream) events.push(event);
	})();
	try {
		await request.disconnectProbe();
		const run = await client.thumbnails.generate({
			sourceId,
			size: 256,
			missingOnly: false,
		});
		const id = run.jobId;
		if (!id || run.count !== 2) throw new Error("thumbnail batch");
		const row = await waitFor(
			() =>
				document.querySelector<HTMLButtonElement>(
					'button[data-job-id="' + id + '"]',
				) ?? undefined,
			"live jobs list",
		);
		row.click();
		const action = (jobId: string, kind: "cancel" | "retry") =>
			waitFor(
				() =>
					document.querySelector<HTMLButtonElement>(
						'aside[data-job-id="' +
							jobId +
							'"] button[data-job-action="' +
							kind +
							'"]:not(:disabled)',
					) ?? undefined,
				kind + " action",
			);
		const retry = await action(id, "retry");
		const failed = await client.jobs.get({ id });
		if (failed.status !== "failed" || failed.progress?.failed !== 2)
			throw new Error("missing files should fail");
		await request.restoreProbe();
		retry.click();
		await waitFor(
			() =>
				document.querySelector(
					'aside[data-job-id="' + id + '"][data-job-status="completed"]',
				) ?? undefined,
			"thumbnail inspector",
		);
		const [job, targets] = await Promise.all([
			client.jobs.get({ id }),
			client.jobs.targets({ id, offset: 0, limit: 25 }),
		]);
		if (
			targets.total !== 2 ||
			targets.items.some((item) => item.status !== "completed") ||
			!events.some((e) => e.event === "job-retried" && e.data.jobId === id) ||
			job.progress?.processed !== 2 ||
			!events.some((e) => e.event === "job-progress" && e.data.jobId === id) ||
			!events.some((e) => e.event === "job-completed" && e.data.jobId === id)
		)
			throw new Error(
				"thumbnail events " + JSON.stringify({ job, targets, events }),
			);
		let cancelledCount = 0;
		if (await request.verifyAi()) {
			const { jobId } = await client.ai.startBatchCcipExtraction(scope);
			await queries.openJobs(jobId);
			(await action(jobId, "cancel")).click();
			await waitFor(
				() =>
					document.querySelector(
						'aside[data-job-id="' + jobId + '"][data-job-status="cancelled"]',
					) ?? undefined,
				"CCIP cancellation",
			);
			const cancelled = await client.jobs.get({ id: jobId });
			if (!cancelled.progress?.cancelled)
				throw new Error("CCIP cancellation count");
			cancelledCount = cancelled.progress.cancelled;
			(await action(jobId, "retry")).click();
			await waitFor(
				() =>
					document.querySelector(
						'aside[data-job-id="' + jobId + '"][data-job-status="completed"]',
					) ?? undefined,
				"AI inspector",
				60000,
			);
			const remaining = await client.ai.scanBatchCcipTargets({
				...scope,
				force: false,
			});
			if (
				remaining.count !== 0 ||
				!events.some(
					(e) => e.event === "job-cancelled" && e.data.jobId === jobId,
				) ||
				!events.some(
					(e) => e.event === "job-retried" && e.data.jobId === jobId,
				) ||
				!events.some(
					(e) => e.event === "job-progress" && e.data.jobId === jobId,
				)
			)
				throw new Error("CCIP results");
		}
		return {
			failedThumbnails: failed.progress.failed,
			completedThumbnails: job.progress.processed,
			cancelledCcip: cancelledCount,
		};
	} finally {
		abort.abort();
		await consume;
	}
}

async function library(queries: DesktopQueries, first: boolean) {
	await queries.openSearch("");
	const tiles = () =>
		Array.from(document.querySelectorAll<HTMLElement>("[data-media-id]"));
	if (first) {
		if ((await solidImagerDesktop.addLocalFolder()) !== "added")
			throw new Error("Source registration");
		await waitFor(
			() =>
				tiles().length === 1 && tiles()[0].querySelector("img")?.naturalWidth
					? true
					: undefined,
			"initial scan and thumbnail",
		);
		await request.addProbeImage();
	}
	await waitFor(
		() =>
			tiles().length === 2 &&
			tiles().every((tile) => tile.querySelector("img")?.naturalWidth)
				? true
				: undefined,
		"watcher and thumbnails",
	);
	let jobs: ProbeReport["jobs"];
	if (first) {
		const [source] = await client.sources.list();
		if (!source?.id) throw new Error("probe source");
		jobs = await verifyJobs(queries, source.id);
	}
	await queries.openSearch("lagoon");
	const tile = await waitFor(
		() =>
			tiles().length === 1 &&
			tiles()[0].querySelector("img")?.alt.includes("lagoon")
				? tiles()[0]
				: undefined,
		"search",
	);
	const thumbnail = await waitFor(() => {
		const img = tile.querySelector("img");
		return img?.naturalWidth ? img : undefined;
	}, "thumbnail");
	// srcset adjusts the DOM naturalWidth for pixel density. Decode the selected file directly.
	const file = new Image();
	file.src = thumbnail.currentSrc;
	await file.decode();
	const thumbnailWidth = file.naturalWidth;
	const mediaId = tile.dataset.mediaId;
	if (!mediaId || ![256, 512].includes(thumbnailWidth))
		throw new Error("thumbnail size");
	tile.click();
	const image = await waitFor(
		() =>
			Array.from(document.images).find(
				(img) =>
					img.naturalWidth === 960 &&
					img.naturalHeight === 640 &&
					img.src.startsWith("blob:"),
			),
		"viewer",
	);
	if (!location.hash.includes(mediaId)) throw new Error("viewer route");
	const canvas = document.createElement("canvas");
	const context = canvas.getContext("2d");
	if (!context) throw new Error("canvas");
	context.drawImage(image, 0, 0);
	const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
	if (r !== 8 || g !== 118 || b !== 106) throw new Error("viewer pixels");
	return { jobs, mediaId, thumbnailWidth, imageWidth: image.naturalWidth };
}

async function verifySingleExtraction(mediaSourceId: string, mediaId: string) {
	const target = { mediaSourceId, mediaId, force: true };
	const ccip = await client.ai.startCcipExtraction(target);
	if (!ccip.success) throw new Error("CCIP request failed");
	const { jobId } = await client.ai.startEmbeddingExtraction(target);
	const until = Date.now() + 120000;
	while (Date.now() < until) {
		const [status, job] = await Promise.all([
			client.ai.ccipVectorStatus({ mediaSourceId, mediaId }),
			client.jobs.get({ id: jobId }),
		]);
		if (status.status === "ready" && job.status === "completed") return;
		if (status.status === "failed" || job.status === "failed")
			throw new Error("Single image extraction failed");
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
	throw new Error("Single image extraction timeout");
}

async function verifyVectorSearch(
	queries: DesktopQueries,
	mediaSourceId: string,
	lagoonId: string,
) {
	const options = { mediaSourceId, topK: 2, limit: 2, offset: 0 };
	async function grid(
		query: Parameters<DesktopQueries["openSearch"]>[0],
		ids: string[],
	) {
		await queries.openSearch(query);
		await waitFor(
			() => {
				if (
					CSS.supports("selector(:active-view-transition)") &&
					document.documentElement.matches(":active-view-transition")
				)
					return undefined;
				const tiles = Array.from(
					document.querySelectorAll<HTMLElement>("[data-media-id]"),
				);
				return tiles.length === ids.length &&
					tiles.every(
						(tile, index) =>
							tile.dataset.mediaId === ids[index] &&
							tile.querySelector("img")?.naturalWidth,
					)
					? true
					: undefined;
			},
			"vector grid " + JSON.stringify(query),
			60000,
		);
	}
	async function similar(
		anchorMediaId: string,
		model: "ccip" | "embeddinggemma2",
	) {
		const page = await client.media.searchSimilar({
			...options,
			model,
			anchorMediaId,
		});
		const id = page.media[0]?.id;
		const score = page.scores[0];
		if (
			page.total !== 1 ||
			page.media.length !== 1 ||
			!id ||
			id === anchorMediaId ||
			page.scores.length !== 1 ||
			score.mediaId !== id ||
			!Number.isFinite(score.cosineDistance)
		)
			throw new Error("Invalid " + model + " match");
		await grid(
			{ similarityAnchorMediaId: anchorMediaId, similarityModel: model },
			[id],
		);
		return score;
	}
	const ccip = await similar(lagoonId, "ccip");
	const gemma = await similar(ccip.mediaId, "embeddinggemma2");
	if (gemma.mediaId !== lagoonId) throw new Error("Unexpected reverse match");
	async function semantic(text: string, ids: string[]) {
		const page = await client.media.searchSemantic({ ...options, text });
		const distances = page.scores.map((item) => item.cosineDistance);
		if (
			page.total !== 2 ||
			page.media.length !== 2 ||
			distances.length !== 2 ||
			!distances.every(Number.isFinite) ||
			distances[0] >= distances[1] ||
			ids.some(
				(id, index) =>
					page.media[index]?.id !== id || page.scores[index]?.mediaId !== id,
			)
		)
			throw new Error(
				"Unexpected semantic ranking " +
					JSON.stringify({ text, scores: page.scores }),
			);
		await grid({ semanticQuery: text }, ids);
		return distances;
	}
	const sunset = await semantic("オレンジ色の夕焼け", [ccip.mediaId, lagoonId]);
	const lagoon = await semantic("緑色の空と山", [lagoonId, ccip.mediaId]);
	return {
		ccip: ccip.cosineDistance,
		gemma: gemma.cosineDistance,
		sunset,
		lagoon,
	};
}

async function verifyEdits(
	queries: DesktopQueries,
	mediaId: string,
	first: boolean,
) {
	const [source] = await client.sources.list();
	if (!source?.id || source.name !== "library")
		throw new Error("Missing edit source");
	const ref = { sourceId: source.id, mediaId };
	const read = () => client.media.getDetails(ref);
	const caption = "Electrobun lagoon";
	const tag = "lagoon_probe";
	const name = "current favorites";
	const control = (selector: string) =>
		waitFor(
			() => document.querySelector<HTMLElement>(selector) ?? undefined,
			selector,
		);
	const fill = (element: HTMLElement, value: string) => {
		if (!(
			element instanceof HTMLTextAreaElement ||
			element instanceof HTMLInputElement
		))
			throw new Error("Expected field");
		element.value = value;
		element.dispatchEvent(new Event("input", { bubbles: true }));
	};
	if (first) {
		(await control("[data-media-description] button:not(:disabled)")).click();
		fill(await control("[data-media-description] textarea"), caption);
		await new Promise((resolve) => requestAnimationFrame(resolve));
		(await control("[data-description-save]")).click();
		await waitFor(
			() =>
				document
					.querySelector("[data-media-description]")
					?.textContent?.includes(caption)
					? true
					: undefined,
			"description saved",
		);
		(await control("[data-media-favorite]:not(:disabled)")).click();
		await control('[data-media-favorite][aria-pressed="true"]:not(:disabled)');
		window.dispatchEvent(
			new KeyboardEvent("keydown", { key: "4", bubbles: true }),
		);
		for (let i = 0; i < 60 && (await read()).activity.rating !== 4; i++)
			await new Promise((resolve) => setTimeout(resolve, 80));
		(await control("[data-edit-tags]:not(:disabled)")).click();
		const entry = await control("[data-tag-editor] input:not([type=hidden])");
		entry.focus();
		fill(entry, tag);
		const saveTags = await control("[data-save-tags]:not(:disabled)");
		saveTags.click();
		await waitFor(() => (!saveTags.isConnected ? true : undefined), "tag save");
	}
	const details = await read();
	if (
		details.description !== caption ||
		details.activity.rating !== 4 ||
		!details.activity.favorite ||
		!details.tags.some((item) => item.name === tag)
	)
		throw new Error(
			"Metadata mismatch " +
				JSON.stringify([details.description, details.activity, details.tags]),
		);
	if (first) {
		await queries.openSearch("lagoon");
		(await control("[data-search-filters]")).click();
		(await control("[data-save-preset]")).click();
		const field = await control("#preset-save-name");
		fill(field, name);
		await new Promise((resolve) => requestAnimationFrame(resolve));
		field.closest("form")?.requestSubmit();
		await waitFor(
			() => (document.getElementById("preset-save-name") ? undefined : true),
			"save preset",
		);
	}
	const saved = await client.presets.getByName({ name });
	if (
		!saved ||
		!(await client.presets.list()).some((item) => item.id === saved.id)
	)
		throw new Error("Preset not found");
	const preset = await client.presets.get({ id: saved.id });
	if (!JSON.stringify(preset.value).includes("lagoon"))
		throw new Error("Preset lost search condition");
	if (!first) {
		if (preset.order !== "asc")
			throw new Error("Preset update lost on restart");
		await client.presets.delete({ id: saved.id });
		if (await client.presets.getByName({ name }))
			throw new Error("Preset still present");
		return;
	}
	await client.presets.update({ id: preset.id, data: { order: "asc" } });
	await verifyTransfers(source.id, mediaId, queries);
}

async function mediaAction(id: string, action: "move" | "copy" | "delete") {
	const find = (selector: string) =>
		waitFor(
			() => document.querySelector<HTMLElement>(selector) ?? undefined,
			action + " " + selector,
		);
	const tile = await find('[data-media-id="' + id + '"]');
	const event = {
		button: 2,
		bubbles: true,
		cancelable: true,
		clientX: 370,
		clientY: 230,
	};
	tile.dispatchEvent(new PointerEvent("pointerdown", event));
	tile.dispatchEvent(new MouseEvent("contextmenu", event));
	(await find('[data-media-action="' + action + '"]')).click();
	if (action === "delete") {
		const confirm = await find("[data-confirm-media-delete]");
		confirm.click();
		await waitFor(
			() => (!confirm.isConnected ? true : undefined),
			"confirm deletion",
		);
		return;
	}
	const trigger = await find(
		'[role="dialog"] [role="combobox"]:not(:disabled)',
	);
	trigger.click();
	const destination = "library-transfer-" + (action === "copy" ? 1 : 2);
	const option = await waitFor(
		() =>
			Array.from(
				document.querySelectorAll<HTMLElement>('[role="option"]'),
			).find((option) => option.textContent?.trim() === destination),
		destination,
	);
	option.click();
	const submit = await find(
		'[role="dialog"] button[type="submit"]:not(:disabled)',
	);
	submit.click();
	await waitFor(
		() => (!submit.isConnected ? true : undefined),
		action + " complete",
	);
}

async function verifyTransfers(
	sourceId: string,
	mediaId: string,
	queries: DesktopQueries,
) {
	const api = queries.client;
	const register = async (index: number) => {
		const before = await client.sources.list();
		if ((await solidImagerDesktop.addLocalFolder()) !== "added")
			throw new Error("Transfer source registration");
		const added = (await client.sources.list()).find(
			(item) => !before.some((prev) => prev.id === item.id),
		);
		if (!added?.id || added.name !== "library-transfer-" + index)
			throw new Error("Transfer source not found");
		return added.id;
	};
	const copies = await register(1);
	const moves = await register(2);
	const rows = async (id: string) =>
		(
			await client.media.search({
				sourceId: id,
				params: { offset: 0, limit: 24, order: "desc" },
			})
		).media;
	await mediaAction(mediaId, "copy");
	const [copy] = await rows(copies);
	if (!copy || copy.id === mediaId || (await rows(sourceId)).length !== 2)
		throw new Error("Copy mismatch");
	await mediaAction(copy.id, "move");
	const [moved] = await rows(moves);
	if (!moved || moved.id === mediaId || (await rows(copies)).length)
		throw new Error("Move mismatch");
	await mediaAction(moved.id, "delete");
	if ((await rows(moves)).length) throw new Error("Delete mismatch");
	const ids = (await rows(sourceId)).map((item) => item.id);
	const copied = await client.media.bulkCopyToSource({
		mediaSourceId: sourceId,
		mediaIds: ids,
		targetSourceId: copies,
	});
	if (!copied.success || copied.items.length !== 2)
		throw new Error("Bulk copy failed");
	const group = {
		mediaSourceId: copies,
		mediaIds: (await rows(copies)).map((item) => item.id),
	};
	const nested = await client.media.bulkMove({
		...group,
		destinationPath: "album",
	});
	if (
		!nested.success ||
		!(await rows(copies)).every((item) => item.filePath.startsWith("album/"))
	)
		throw new Error("Folder move failed");
	const relocated = await client.media.bulkMoveToSource({
		...group,
		targetSourceId: moves,
	});
	if (!relocated.success || (await rows(copies)).length)
		throw new Error("Bulk transfer failed");
	const targets = await rows(moves);
	if (targets.length !== 2 || targets.some((item) => ids.includes(item.id)))
		throw new Error("Expected two moved files");
	await client.media.bulkDelete({
		mediaSourceId: moves,
		mediaIds: targets.map((item) => item.id),
	});
	if ((await rows(moves)).length || (await rows(sourceId)).length !== 2)
		throw new Error("Bulk delete failed");
	const image = await queries.fetchUploadBlob(
		(await solidImagerDesktop.mediaBase) + mediaContentPath(sourceId, mediaId),
	);
	const uploaded = await api.media.upload({
		sourceId: copies,
		file: new File([image], "probe.png", { type: image.type }),
	});
	if (!uploaded.success) throw new Error("File upload");
	const [item] = await rows(copies);
	if (!item || item.id === mediaId || item.filePath !== "probe.png")
		throw new Error("Upload mismatch");
	await api.media.delete({ sourceId: copies, mediaId: item.id });
	for (const id of [copies, moves]) await client.sources.delete({ id });
}

async function verifyImports(api: DesktopQueries["client"]) {
	const controller = new AbortController();
	const events = await api.imports.events(undefined, {
		signal: controller.signal,
	});
	const received = events.next();
	const timeout = setTimeout(() => controller.abort(), 10000);
	try {
		const pending = await api.imports.bulkAdd({
			items: [{ targetUrl: "https://example.org/desktop-probe.png" }],
		});
		const entry = pending.createdRequests?.[0];
		const event = await received;
		if (
			!entry ||
			event.done ||
			event.value.event !== "import-request:created" ||
			(await api.imports.countPending()).count !== 1
		)
			throw new Error("Import notification");
		const click = async (selector: string) => {
			const button = await waitFor(
				() =>
					document.querySelector<HTMLButtonElement>(
						selector + ":not(:disabled)",
					) ?? undefined,
				selector,
			);
			button.click();
		};
		await click('button[data-import-count="1"]');
		for (const action of ["delete", "confirm"])
			await click('button[data-import-action="' + action + '"]');
		await waitFor(
			() =>
				document.querySelector('button[data-import-count="0"]') ?? undefined,
			"empty inbox",
		);
		document
			.querySelector<HTMLButtonElement>('[role="dialog"] > button')
			?.click();
		if ((await api.imports.countPending()).count !== 0)
			throw new Error("Pending import cancellation");
	} finally {
		clearTimeout(timeout);
		controller.abort();
	}
}

async function verifyTransferJob(api: DesktopQueries["client"], id: string) {
	for (let n = 0; n < 150; n++) {
		const job = await api.jobs.get({ id });
		if (job.status === "completed") return;
		if (job.status === "failed") throw new Error(job.type + " failed");
		await new Promise((resolve) => setTimeout(resolve, 120));
	}
	throw new Error("Transfer timeout");
}

async function verifyLocalWorkflows(
	queries: DesktopQueries,
	mediaId: string,
	first: boolean,
) {
	const api = queries.client;
	const [source] = await api.sources.list();
	if (!source?.id || source.name !== "library")
		throw new Error("Unexpected fixture source");
	const sourceId = source.id;
	const settings = await api.config.get();
	if (first) {
		await api.config.update({
			downloads: { ...settings.downloads, requestIntervalMs: 1234 },
		});
		const ip = await api.ips.create({ name: "Probe IP" });
		const character = await api.characters.create({
			name: "Probe character",
			ipIds: [ip.id],
		});
		await api.ips.addToMedia({ mediaId, ipId: ip.id });
		await api.characters.addToMedia({ mediaId, characterId: character.id });
		await api.authors.create({ name: "Probe author" });
		await api.directories.create({ sourceId, path: "", name: "probe-empty" });
		await api.directories.rename({
			sourceId,
			oldPath: "probe-empty",
			newPath: "probe-renamed",
		});
		await api.directories.delete({ sourceId, path: "probe-renamed" });
		await api.tags.dictionaryStatus();
		await verifyImports(api);
		await api.media.findDuplicates({ mediaSourceId: sourceId });
		await api.media.statistics({ timeZone: "UTC" });
		await api.ai.regionTargets({ kind: "character", query: "Probe" });
		await api.viewer.logoutPixiv();
		const job = await api.sources.enqueueExport({
			id: sourceId,
			mode: "ndjson",
			includeImages: false,
		});
		await verifyTransferJob(api, job.id);
		const file = await api.jobs.downloadArtifact({ id: job.id });
		const text = await new Response(file).text();
		if (!text.includes("lagoon")) throw new Error("Export content");
		const restore = await api.sources.enqueueImport({
			id: sourceId,
			mode: "ndjson",
			file: new File([text], "probe.ndjson", { type: "application/x-ndjson" }),
		});
		await verifyTransferJob(api, restore.id);
		await queries.openModels();
		await waitFor(
			() => document.querySelector("[data-model]") ?? undefined,
			"local settings",
		);
	} else if (settings.downloads.requestIntervalMs !== 1234)
		throw new Error("Settings persistence");
	if (
		!(await api.ips.listForMedia({ mediaId })).some(
			(item) => item.name === "Probe IP",
		) ||
		!(await api.characters.listForMedia({ mediaId })).some(
			(item) => item.name === "Probe character",
		) ||
		!(await api.authors.list()).some((item) => item.name === "Probe author")
	)
		throw new Error("Manager persistence");
}

async function verifyLocalPixivDialog() {
	location.hash = "/pixiv";
	const click = async (selector: string) => {
		const element = await waitFor(
			() => document.querySelector<HTMLElement>(selector) ?? undefined,
			selector,
		);
		element.click();
	};
	await click('[data-viewer-menu="https://www.pixiv.net"]');
	await click('[data-pixiv-account]:not([aria-disabled="true"])');
	await waitFor(
		() =>
			document.querySelector('#pixiv-code[data-method="cookie"]') ?? undefined,
		"local Pixiv cookie login",
	);
	if (document.querySelector("[data-pixiv-switch-method]"))
		throw new Error("Local Pixiv extension offered");
}
async function run(queries: DesktopQueries): Promise<ProbeReport> {
	const [health, sources, projects] = await Promise.all([
		client.health(),
		queries.sources(),
		queries.projects(),
	]);
	if (health.service !== "solid-imager" || health.status !== "ok")
		throw new Error("health");
	const denied = await request.api({ path: ["config", "callWebTool"] });
	if (denied.ok || denied.code !== "FORBIDDEN") throw new Error("allowlist");
	try {
		await client.projects.create({ name: "" });
		throw new Error("validation");
	} catch (error) {
		if (!(error instanceof ORPCError && error.code === "BAD_REQUEST"))
			throw error;
	}
	const name = "Electrobun probe";
	const previous = projects.find((project) => project.name === name);
	const project = previous ?? (await client.projects.create({ name }));
	if (!previous) await queries.refreshProjects();
	const refreshed = await queries.projects();
	if (
		!refreshed.some(
			(item) => item.id === project.id && item.createdAt instanceof Date,
		)
	)
		throw new Error("Query cache");
	const saved = await client.projects.get({ id: project.id });
	if (
		saved.id !== project.id ||
		saved.name !== name ||
		!(saved.createdAt instanceof Date)
	)
		throw new Error("projects.get");
	// The existing manager screen must render the project through its useQuery observer.
	const root = document.getElementById("app");
	if (!root) throw new Error("SPA root");
	if (!root.innerText.includes(name)) {
		await new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => {
				observer.disconnect();
				reject(new Error("Manager did not render the project"));
			}, 10000);
			const observer = new MutationObserver(() => {
				if (!root.innerText.includes(name)) return;
				clearTimeout(timer);
				observer.disconnect();
				resolve();
			});
			observer.observe(root, {
				childList: true,
				subtree: true,
				characterData: true,
			});
		});
	}
	const url = location.href;
	const ai = await request.verifyAi();
	if (ai) await verifyModels(queries, !previous);
	const result = await library(queries, sources.length === 0);
	await verifyEdits(queries, result.mediaId, !previous);
	await verifyLocalWorkflows(queries, result.mediaId, !previous);
	let search: ProbeReport["search"];
	if (ai && (await request.verifySearch())) {
		const [source] = await client.sources.list();
		if (!source?.id) throw new Error("Missing vector source");
		if (!previous) {
			if (await request.verifyAllModels())
				await verifyInference(source.id, "pixai");
			await verifyInference(source.id, "gemma");
		}
		search = await verifyVectorSearch(queries, source.id, result.mediaId);
	}
	if (ai && previous) {
		const [source] = await client.sources.list();
		if (!source?.id) throw new Error("Missing inference source");
		if (search) await verifySingleExtraction(source.id, result.mediaId);
		else await verifyInference(source.id, "ccip");
		await queries.openModels();
		for (const action of ["remove", "confirm"]) {
			(
				await waitFor(
					() =>
						document.querySelector<HTMLButtonElement>(
							'[data-model="ccip"] [data-model-action="' + action + '"]',
						) ?? undefined,
					action,
				)
			).click();
		}
		await waitFor(
			() =>
				document.querySelector('[data-model="ccip"][data-state="missing"]') ??
				undefined,
			"model removal",
		);
	}
	if (previous) await verifyLocalPixivDialog();
	return {
		edits: true,
		workflows: true,
		url,
		search,
		...result,
		phase: previous ? "read" : "write",
		projectId: saved.id,
		sources: (await client.sources.list()).length,
	};
}

const mediaAccess = request.mediaBase();
const solidImagerDesktop: DesktopBridge = {
	connection: (command) => request.connection(command),
	openExternal: (url) => request.openExternal(url),
	models: (command) => request.models(command),
	addLocalFolder: () =>
		request.addLocalFolder(undefined, { maxRequestTime: Infinity }),
	subscribeSources(handler) {
		listeners.add(handler);
		return () => listeners.delete(handler);
	},
	mediaBase: mediaAccess.then(({ base }) => base),
	fetchMedia: createViewFetch(mediaAccess),
	client,
	verifyRemote(id, projects, remoteClient, base, sessionKeys) {
		void request
			.isProbe()
			.then(async (enabled) => {
				if (!enabled) return;
				for (const key of sessionKeys) {
					if (id === "A") sessionStorage.setItem(key, "probe-A");
					else if (sessionStorage.getItem(key) === "probe-A")
						throw new Error("Session leaked from A to " + id);
				}
				if (id !== "offline") {
					if (id === "A") {
						for (const busy of ["true", "false"])
							await waitFor(
								() =>
									document.querySelector(
										'[data-source-syncing="' + busy + '"]',
									) ?? undefined,
								"remote source after interruption " + busy,
							);
					}
					const rows = await projects();
					if (rows.length !== 1 || rows[0].name !== id)
						throw new Error("Remote project isolation: " + id);
					const mediaId = "00000000-0000-4000-8000-000000000001";
					const image = new Image();
					image.src = base + mediaContentPath(mediaId, mediaId);
					await image.decode();
					if (image.naturalWidth !== (id === "A" ? 11 : 22))
						throw new Error("Remote image isolation: " + id);
					const events = await remoteClient.jobs.events();
					try {
						const tick = await events.next();
						if (
							tick.done ||
							tick.value.event !== "job-cancelled" ||
							tick.value.data.jobId !== id
						)
							throw new Error("Remote job isolation: " + id);
					} finally {
						await events.return?.();
					}
				}
				const selector =
					id === "offline"
						? "[data-use-local]"
						: id === "A"
							? '[data-use-server="B"]'
							: '[data-use-server="offline"]';
				(
					await waitFor(
						() =>
							document.querySelector<HTMLButtonElement>(selector) ?? undefined,
						selector,
					)
				).click();
			})
			.catch((error) => send.failed(String(error)));
	},
	verify(queries) {
		void request
			.isProbe()
			.then(async (enabled) => {
				if (enabled) {
					if (location.hash === "#/servers") {
						location.hash = "/manager";
						await waitFor(
							() => (location.hash === "#/manager" ? true : undefined),
							"local library",
						);
					}
					send.done(await run(queries));
				}
			})
			.catch((error) => send.failed(String(error)));
	},
};
Object.assign(window, { solidImagerDesktop });
window.addEventListener("error", (event) => send.failed(event.message));
window.addEventListener("unhandledrejection", (event) =>
	send.failed(String(event.reason)),
);
