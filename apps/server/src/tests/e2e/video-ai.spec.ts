import "@solid-imager/core/ark-config";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { AppConfigSchema } from "@solid-imager/core/config";
import { jobStatusSchema } from "@solid-imager/core/jobs";
import {
	mediaSearchResponseSchema,
	relatedMediaResponseSchema,
} from "@solid-imager/core/media";
import {
	startCcipExtractionResponseSchema,
	mediaCcipResponseSchema,
	ccipVectorStatusSchema,
	taggingResponseSchema,
} from "@solid-imager/core/tagging";
import ffmpegPath from "ffmpeg-static";
import { type } from "arktype";
import { apiPathPattern, apiRequest } from "./support/api";
import {
	E2E_PRIMARY_FILE_NAME,
	getE2eRuntimeDir,
	getFixtureMediaPath,
} from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

const jobResultSchema = type({
	status: jobStatusSchema,
	type: "string",
	error: "string | null",
});

test("indexes real video thumbnails for tags, character similarity and semantic search", async ({
	baseURL,
	page,
	browserHealth,
	testInfo,
}) => {
	test.setTimeout(240_000);
	browserHealth.allowRequestFailure(apiPathPattern("jobs/events"));
	const callApi = async (
		endpoint: string,
		input: Record<string, unknown>,
		timeout = 30_000,
	): Promise<unknown> => {
		const response = await apiRequest(page.request, endpoint, input, "", {
			timeout,
		});
		expect(
			response.ok(),
			`${endpoint}: ${response.status()} ${response.ok() ? "" : await response.text()}`,
		).toBe(true);
		return await response.json();
	};
	const waitForJob = async (jobId: string, expectedType: string) => {
		await expect
			.poll(
				async () => {
					const job = jobResultSchema.assert(
						await callApi("jobs/get", { id: jobId }),
					);
					expect(job.type).toBe(expectedType);
					return job.status;
				},
				{ timeout: 120_000 },
			)
			.toMatch(/^(completed|failed|cancelled)$/);
		const job = jobResultSchema.assert(
			await callApi("jobs/get", { id: jobId }),
		);
		expect(job.status, job.error ?? `${expectedType} did not complete`).toBe(
			"completed",
		);
	};
	const config = AppConfigSchema.assert(await callApi("config/get", {}));
	const sourceId = randomUUID();
	const directory = path.join(getE2eRuntimeDir(), sourceId);
	const videoName = "video-ai-fixture.webm";
	let sourceCreated = false;
	try {
		const ai = { ...config.ai, provider: "cpu", device: "", baseUrl: "" };
		await callApi("config/update", { ai });
		await mkdir(directory);
		await copyFile(
			getFixtureMediaPath(E2E_PRIMARY_FILE_NAME),
			path.join(directory, E2E_PRIMARY_FILE_NAME),
		);
		if (!ffmpegPath)
			throw new Error("FFmpeg is required for the isolated video AI fixture");
		// Both media show the same image, so either can be the similarity anchor.
		execFileSync(ffmpegPath, [
			"-hide_banner",
			"-loglevel",
			"error",
			"-loop",
			"1",
			"-i",
			getFixtureMediaPath(E2E_PRIMARY_FILE_NAME),
			"-t",
			"2",
			"-r",
			"5",
			"-c:v",
			"libvpx-vp9",
			"-lossless",
			"1",
			"-an",
			path.join(directory, videoName),
		]);
		await callApi("sources/create", {
			id: sourceId,
			name: `Video AI test ${sourceId}`,
			description: null,
			type: "local",
			connectionInfo: { path: directory },
		});
		sourceCreated = true;
		await callApi("sources/sync", { ids: [sourceId] });
		let imageId = "";
		let videoId = "";
		await expect
			.poll(async () => {
				const result = mediaSearchResponseSchema.assert(
					await callApi("media/search", {
						sourceId,
						params: { limit: 20, offset: 0 },
					}),
				);
				imageId =
					result.media.find((item) => item.fileName === E2E_PRIMARY_FILE_NAME)
						?.id ?? "";
				videoId =
					result.media.find(
						(item) => item.fileName === videoName && item.mediaType === "video",
					)?.id ?? "";
				return Boolean(imageId && videoId);
			})
			.toBe(true);

		const tags = taggingResponseSchema.assert(
			await callApi(
				"ai/tag",
				{
					mediaSourceId: sourceId,
					mediaId: videoId,
				},
				120_000,
			),
		);
		const savedTags = type({ name: "string" })
			.array()
			.assert(
				await callApi("media/getTags", {
					sourceId,
					mediaId: videoId,
				}),
			);
		const inferredNames = Object.keys(tags.general);
		expect(inferredNames.length).toBeGreaterThan(0);
		expect(savedTags.map((tag) => tag.name)).toEqual(
			expect.arrayContaining(inferredNames),
		);
		const tagged = mediaSearchResponseSchema.assert(
			await callApi("media/search", {
				sourceId,
				params: {
					condition: {
						type: "group",
						operator: "and",
						children: [
							{
								type: "criterion",
								target: "tag",
								operator: "equals",
								value: inferredNames[0],
							},
						],
					},
					limit: 20,
					offset: 0,
				},
			}),
		);
		expect(tagged.media.map((item) => item.id)).toContain(videoId);
		await testInfo.attach("video-inferred-tags", {
			body: JSON.stringify(tags),
			contentType: "application/json",
		});

		for (const [endpoint, jobType] of [
			["ai/startCcipExtraction", "extract_ccip_vector"],
			["ai/startEmbeddingExtraction", "extract_embedding_vector"],
		] as const) {
			// The still image also appears in the search spec. Share only the
			// identical bytes. The video thumbnail gets its own real encoding.
			const encoder = process.env.E2E_EMBEDDING_URL;
			const share = encoder && jobType === "extract_embedding_vector";
			if (share) {
				if (!baseURL) throw new Error("Missing isolated server URL");
				await callApi("config/update", {
					ai: { ...ai, baseUrl: `${encoder}/${new URL(baseURL).port}` },
				});
			}
			// Queue both inputs while the same model is resident. Even if one
			// fails, finish observing its sibling before removing the source.
			const results = await Promise.allSettled(
				[imageId, videoId].map(async (mediaId) => {
					const response = await callApi(endpoint, {
						mediaSourceId: sourceId,
						mediaId,
						force: true,
					});
					if (jobType === "extract_ccip_vector") {
						expect(
							mediaCcipResponseSchema.assert(response).jobId,
						).toBeUndefined();
						await expect
							.poll(
								async () =>
									ccipVectorStatusSchema.assert(
										await callApi("ai/ccipVectorStatus", {
											mediaSourceId: sourceId,
											mediaId,
										}),
									).status,
								{ timeout: 120000 },
							)
							.toBe("ready");
						return;
					}
					const queued = startCcipExtractionResponseSchema.assert(response);
					await waitForJob(queued.jobId, jobType);
				}),
			);
			const failure = results.find((result) => result.status === "rejected");
			if (failure) throw failure.reason;
			if (share) await callApi("config/update", { ai });
		}
		for (const model of ["ccip", "embeddinggemma2"]) {
			for (const [anchorMediaId, candidateId] of [
				[imageId, videoId],
				[videoId, imageId],
			]) {
				const similar = mediaSearchResponseSchema.assert(
					await callApi("media/searchSimilar", {
						model,
						anchorMediaId,
						mediaSourceId: sourceId,
						topK: 10,
						limit: 10,
						offset: 0,
					}),
				);
				expect(similar.media.map((item) => item.id)).toContain(candidateId);
				expect(similar.media.map((item) => item.id)).not.toContain(
					anchorMediaId,
				);
			}
		}
		for (const [anchor, candidate] of [
			[imageId, videoId],
			[videoId, imageId],
		]) {
			const related = relatedMediaResponseSchema.assert(
				await callApi("media/getRelated", {
					sourceId,
					mediaId: anchor,
					limit: 12,
				}),
			);
			expect(related.items).toContainEqual(
				expect.objectContaining({
					media: expect.objectContaining({ id: candidate }),
					reasons: expect.arrayContaining(["similar"]),
				}),
			);
		}
		const semantic = mediaSearchResponseSchema.assert(
			await callApi(
				"media/searchSemantic",
				{
					text: "a purple circle with white mountains",
					mediaSourceId: sourceId,
					topK: 10,
					limit: 10,
					offset: 0,
				},
				120_000,
			),
		);
		expect(semantic.media.map((item) => item.id)).toEqual(
			expect.arrayContaining([imageId, videoId]),
		);

		await page.goto(`/sources/${sourceId}/${videoId}`);
		await waitForAppHydration(page);
		await expect(page.locator("media-controller video")).toHaveJSProperty(
			"controls",
			false,
		);
		await expect(
			page.getByText("AIは動画の代表サムネイルを解析します。"),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "類似検索", exact: true }),
		).toBeEnabled();
		await page.reload();
		await waitForAppHydration(page);
		await expect(page.locator("media-controller video")).toHaveJSProperty(
			"controls",
			false,
		);
		await page
			.getByRole("button", { name: "その他の操作", exact: true })
			.click();
		await expect(
			page.getByRole("menuitem", {
				name: "EmbeddingGemma 2のベクトルを抽出",
				exact: true,
			}),
		).toBeVisible();
		await page
			.getByRole("menuitem", {
				name: "類似検索（EmbeddingGemma 2）",
				exact: true,
			})
			.click();
		await expect(page).toHaveURL(/\/search/);
		await expect(
			page.getByRole("link", { name: new RegExp(E2E_PRIMARY_FILE_NAME) }),
		).toBeVisible();
		await expect(
			page.getByRole("link", { name: new RegExp(videoName) }),
		).toHaveCount(0);
	} finally {
		// An HTTP navigation lets the browser fixture observe the unload before
		// Chromium cancels the search page's optional background fetches.
		await page.goto("/about");
		try {
			if (sourceCreated) await callApi("sources/delete", { id: sourceId });
		} finally {
			await rm(directory, { recursive: true, force: true });
			await callApi("config/update", { ai: config.ai });
		}
	}
});
