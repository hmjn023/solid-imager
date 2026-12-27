import type { JobEvent, SourceEvent } from "@solid-imager/core/events";
import type {
	DesktopBridge,
	DesktopQueries,
} from "@solid-imager/core/contract";
import { Electroview } from "electrobun/view";
import { ORPCError } from "@orpc/client";
import { createDesktopClient, type ProbeReport } from "./ipc";
import { createJobEvents } from "./job-events";

const jobEvents = createJobEvents();
const listeners = new Set<(event: SourceEvent) => void>();
const rpc = Electroview.defineRPC({
	maxRequestTime: 10000,
	handlers: {
		messages: {
			jobEvent: jobEvents.publish,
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
		input.path[0] === "thumbnails" ||
		(input.path[0] === "media" &&
			["searchSemantic", "searchSimilar"].includes(input.path[1])) ||
		(input.path[0] === "ai" &&
			(/^(scan|start)Batch/.test(input.path[1]) ||
				["startCcipExtraction", "startEmbeddingExtraction"].includes(
					input.path[1],
				))) ||
		(input.path[0] === "jobs" &&
			["cancel", "retry", "retryProcessing", "delete"].includes(
				input.path[1],
			)) ||
		(input.path[0] === "sources" &&
			["sync", "delete", "update"].includes(input.path[1]))
			? request.api(input, { maxRequestTime: Infinity })
			: request.api(input),
	jobEvents,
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

async function run(queries: DesktopQueries): Promise<ProbeReport> {
	const [health, sources, projects] = await Promise.all([
		client.health(),
		queries.sources(),
		queries.projects(),
	]);
	if (health.service !== "solid-imager" || health.status !== "ok")
		throw new Error("health");
	const denied = await request.api({ path: ["config", "get"] });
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
	return {
		url,
		search,
		...result,
		phase: previous ? "read" : "write",
		projectId: saved.id,
		sources: (await client.sources.list()).length,
	};
}

const solidImagerDesktop: DesktopBridge = {
	models: (command) => request.models(command),
	addLocalFolder: () =>
		request.addLocalFolder(undefined, { maxRequestTime: Infinity }),
	subscribeSources(handler) {
		listeners.add(handler);
		return () => listeners.delete(handler);
	},
	mediaBase: request.mediaBase(),
	client,
	verify(queries) {
		void request
			.isProbe()
			.then(async (enabled) => {
				if (enabled) send.done(await run(queries));
			})
			.catch((error) => send.failed(String(error)));
	},
};
Object.assign(window, { solidImagerDesktop });
window.addEventListener("error", (event) => send.failed(event.message));
window.addEventListener("unhandledrejection", (event) =>
	send.failed(String(event.reason)),
);
