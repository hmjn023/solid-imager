import type { SimilarRegionsInput } from "@solid-imager/core/tagging";
import { t } from "@solid-imager/i18n";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/solid-router";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { MediaRuntimeValue } from "../media/media-runtime-context";
import { SimilarRegionsDialog } from "../media/similar-regions-dialog";
import { renderComponent } from "./render-component";

const SOURCE_A = "01950000-0000-7000-8000-000000000010";
const SOURCE_B = "01950000-0000-7000-8000-000000000020";
const ANCHOR_MEDIA = "01950000-0000-7000-8000-000000000001";
const ANCHOR_REGION = "01950000-0000-7000-8000-000000000002";
const MATCH_MEDIA_FULL = "01950000-0000-7000-8000-000000000003";
const MATCH_MEDIA_CROP = "01950000-0000-7000-8000-000000000004";
const MATCH_REGION = "01950000-0000-7000-8000-000000000005";

const MATCH_VIDEO_FULL = "01950000-0000-7000-8000-000000000006";

const TINY_IMG = `data:image/svg+xml;utf8,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#eef6f4"/></svg>',
)}`;
const THUMB_IMG = `data:image/svg+xml;utf8,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#1d4ed8"/></svg>',
)}`;

test("supports mutual media/region matches and model/scope switching in SimilarRegionsDialog", async ({
	onTestFinished,
}) => {
	await page.viewport(1280, 800);
	const calls: SimilarRegionsInput[] = [];
	const similarRegions = vi.fn(async (input: SimilarRegionsInput) => {
		calls.push(input);
		if (input.model === "embeddinggemma2") {
			return {
				status: "unavailable" as const,
				scope: input.scope ?? "all",
				model: "embeddinggemma2" as const,
				policy: null,
				matches: [],
			};
		}
		return {
			status: "ready" as const,
			scope: input.scope ?? "all",
			model: input.model ?? ("ccip" as const),
			policy: null,
			matches: [
				{
					mediaId: MATCH_MEDIA_CROP,
					id: MATCH_REGION,
					revision: 1,
					mediaSourceId: SOURCE_B,
					kind: "manual" as const,
					box: { x: 0.1, y: 0.1, width: 0.5, height: 0.8 },
					label: "Matched character",
					cosineDistance: 0.1234,
				},
				{
					mediaId: MATCH_MEDIA_FULL,
					id: MATCH_MEDIA_FULL,
					revision: 1,
					mediaSourceId: SOURCE_A,
					mediaType: "image" as const,
					kind: "full" as const,
					box: null,
					label: "full-image.png",
					cosineDistance: 0.2345,
				},
				{
					mediaId: MATCH_VIDEO_FULL,
					id: MATCH_VIDEO_FULL,
					revision: 1,
					mediaSourceId: SOURCE_A,
					mediaType: "video" as const,
					kind: "full" as const,
					box: null,
					label: "clip.mp4",
					cosineDistance: 0.3456,
				},
			],
		};
	});

	const runtime = {
		contentUrl: () => TINY_IMG,
		thumbnailUrl: () => THUMB_IMG,
		client: {
			ai: {
				similarRegions,
			},
		},
	} as unknown as MediaRuntimeValue;

	const rootRoute = createRootRoute({
		component: () => (
			<SimilarRegionsDialog
				runtime={runtime}
				anchor={{ mediaId: ANCHOR_MEDIA, id: ANCHOR_REGION, revision: 1 }}
				onClose={vi.fn()}
			/>
		),
	});
	const detailRoute = createRoute({
		getParentRoute: () => rootRoute,
		path: "/sources/$mediaSourceId/$mediaId",
		component: () => <div />,
	});
	const router = createRouter({
		routeTree: rootRoute.addChildren([detailRoute]),
		history: createMemoryHistory({ initialEntries: ["/"] }),
	});
	const cleanup = renderComponent(() => <RouterProvider router={router} />);
	onTestFinished(cleanup);

	await expect.poll(() => calls.length).toBe(1);
	expect(calls[0]).toEqual({
		mediaId: ANCHOR_MEDIA,
		id: ANCHOR_REGION,
		revision: 1,
		topK: 24,
		model: "ccip",
		scope: "all",
		allSources: true,
	});

	const dialog = page.getByRole("dialog");
	const cropLink = dialog.getByRole("link", { name: /Matched character/ });
	const fullLink = dialog.getByRole("link", { name: /full-image\.png/ });
	const videoLink = dialog.getByRole("link", { name: /clip\.mp4/ });
	await expect.element(cropLink).toBeVisible();
	await expect.element(fullLink).toBeVisible();
	await expect.element(videoLink).toBeVisible();
	expect(cropLink.element().querySelector(".region-box")).not.toBeNull();
	expect(cropLink.element().getAttribute("href")).toContain(
		`#region-${MATCH_REGION}`,
	);
	expect(fullLink.element().getAttribute("href")).not.toContain("#region-");
	expect(fullLink.element().querySelector(".region-box")).toBeNull();
	expect(fullLink.element().querySelector("img")?.getAttribute("src")).toBe(
		TINY_IMG,
	);
	expect(videoLink.element().querySelector("img")?.getAttribute("src")).toBe(
		THUMB_IMG,
	);

	await userEvent.click(
		dialog.getByRole("combobox", {
			name: t("embeddingSearchControls.similaritySearchModel"),
		}),
	);
	await userEvent.click(
		page.getByRole("option", {
			name: t("embeddingSearchControls.embeddingGemma2Visual"),
		}),
	);

	await expect.poll(() => calls.at(-1)?.model).toBe("embeddinggemma2");
	await expect
		.element(dialog.getByText(t("regions.similarGemmaUnavailable")))
		.toBeVisible();

	await userEvent.click(
		dialog.getByRole("combobox", {
			name: t("embeddingSearchControls.similarityScope"),
		}),
	);
	await userEvent.click(
		page.getByRole("option", {
			name: t("embeddingSearchControls.similarityScopeMedia"),
		}),
	);
	await expect.poll(() => calls.at(-1)?.scope).toBe("media");

	await userEvent.click(
		dialog.getByRole("checkbox", {
			name: t("regions.similarAllSources"),
		}),
	);
	await expect.poll(() => calls.at(-1)?.allSources).toBe(false);
});
