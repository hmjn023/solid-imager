import type { MediaDetails } from "@solid-imager/core/media";
import { t } from "@solid-imager/i18n";
import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { MediaActions } from "../media/media-actions";
import { renderComponent } from "./render-component";

test.for([
	{ mediaType: "image", analysis: false, separators: 0 },
	{ mediaType: "video", analysis: true, separators: 0 },
	{ mediaType: "image", analysis: true, separators: 1 },
])(
	"groups $mediaType menu items with analysis=$analysis",
	async ({ mediaType, analysis, separators }, { onTestFinished }) => {
		await page.viewport(390, 844);
		const media = {
			mediaType,
			id: "sample",
			mediaSourceId: "source",
		} as MediaDetails;
		onTestFinished(
			renderComponent(() => (
				<MediaActions
					media={media}
					getCcipVectorStatus={
						analysis ? async () => ({ status: "ready" }) : undefined
					}
					startCcipExtraction={analysis ? vi.fn() : undefined}
				/>
			)),
		);
		await page
			.getByRole("button", { name: t("mediaActions.moreActions") })
			.click();
		const menu = page.getByRole("menu");
		await expect.element(menu).toBeVisible();
		expect(menu.getByRole("separator").elements()).toHaveLength(separators);
		expect(menu.element().querySelector("[aria-live]")).toBeNull();
		const items = menu.getByRole("menuitem").elements();
		expect(items).toHaveLength(separators + 1);
		for (const item of items)
			expect(parseFloat(getComputedStyle(item).height)).toBeGreaterThanOrEqual(
				44,
			);
		if (analysis) {
			const item = menu.getByRole("menuitem", {
				name: t("mediaActions.reExtractCCIPVector"),
				exact: true,
			});
			const status = t("mediaActions.cCIPStatusValue", {
				value0: t("ccipStatus.ready"),
			});
			await expect.element(item).toHaveAccessibleDescription(status);
			await expect.element(item.getByText(status)).toBeVisible();
		}
	},
);
