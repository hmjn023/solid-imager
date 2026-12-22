import { statisticsSelectionSchema } from "@solid-imager/core/statistics";
import { t } from "@solid-imager/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/solid-router";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { StatisticsScreen } from "../screens/statistics-screen";
import { renderComponent } from "./render-component";

test.for([320, 1280])(
	"ranking selection and return at %ipx",
	async (width, { onTestFinished }) => {
		await page.viewport(width, 720);
		const ip = {
			id: "01950000-0000-7000-8000-000000000010",
			name: "Orbit",
			count: 42,
		};
		const character = { ...ip, name: "Aria", count: 16 };
		const root = createRootRoute();
		const stats = createRoute({
			getParentRoute: () => root,
			path: "/statistics",
			validateSearch: statisticsSelectionSchema,
			component: () => {
				const search = stats.useSearch();
				const navigate = stats.useNavigate();
				return (
					<div class="h-dvh">
						<StatisticsScreen
							selection={search()}
							change={(next) => void navigate({ search: next })}
							load={async (request) => ({
								ips: [ip],
								characters: [character],
								trend: [
									{ bucket: "2026-01-01", count: 30, cumulative: 30 },
									{ bucket: "2026-02-01", count: 0, cumulative: 30 },
									{ bucket: "2026-03-01", count: 12, cumulative: 42 },
								],
								models: [],
								mediaTypes: [
									{ type: "image", count: request.characterId ? 16 : 42 },
								],
								media: request.ipId
									? [
											{
												id: ip.id,
												mediaSourceId: ip.id,
												fileName: request.page ? "next.png" : "first.png",
											},
										]
									: [],
								hasMore: Boolean(
									request.ipId && !request.page && !request.characterId,
								),
							})}
						/>
					</div>
				);
			},
		});
		const history = createMemoryHistory({ initialEntries: ["/statistics"] });
		const router = createRouter({
			routeTree: root.addChildren([stats]),
			history,
		});
		const client = new QueryClient();
		onTestFinished(
			renderComponent(() => (
				<QueryClientProvider client={client}>
					<RouterProvider router={router} />
				</QueryClientProvider>
			)),
		);
		const row = page.getByRole("button", { name: /Orbit/ });
		const second = page.getByRole("button", { name: /Aria/ });
		const results = page.getByRole("heading", {
			name: t("statisticsScreen.matchingMedia"),
		});
		await expect
			.element(page.getByText(t("charts.monthlyAverage")))
			.toBeVisible();
		await expect
			.element(
				page.getByText(t("charts.valueItems", { value0: "14" }), {
					exact: true,
				}),
			)
			.toBeVisible();
		await page
			.getByRole("button", { name: t("charts.cumulative"), exact: true })
			.click();
		await expect
			.element(
				page.getByRole("img", { name: t("charts.cumulativeMediaInLibrary") }),
			)
			.toBeVisible();
		await expect
			.element(page.getByText(t("charts.monthlyAverage")))
			.not.toBeInTheDocument();
		await row.click();
		await expect.element(results).toHaveFocus();
		await expect.element(row).toHaveAttribute("aria-pressed", "true");
		expect(history.location.search).toContain(ip.id);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
		await expect
			.element(page.getByRole("link", { name: /first\.png/ }))
			.toHaveAttribute("href", `/sources/${ip.id}/${ip.id}`);
		await page
			.getByRole("button", { name: t("actions.next"), exact: true })
			.click();
		await expect
			.element(page.getByRole("link", { name: /next\.png/ }))
			.toBeVisible();
		await expect.element(results).toHaveFocus();
		await second.click();
		await expect.element(results).toHaveFocus();
		await expect
			.element(page.getByRole("link", { name: /first\.png/ }))
			.toBeVisible();
		await page
			.getByRole("button", { name: t("statisticsScreen.backToCharacters") })
			.click();
		await expect.element(second).toHaveFocus();
		await expect.element(row).toHaveAttribute("aria-pressed", "true");
		await page
			.getByRole("button", { name: t("statisticsScreen.backToIPs") })
			.click();
		await expect.element(row).toHaveFocus();
		await expect.element(results).not.toBeInTheDocument();
		await row.click();
		await expect.element(results).toHaveFocus();
		history.back();
		await expect.element(row).toHaveFocus();
	},
);
