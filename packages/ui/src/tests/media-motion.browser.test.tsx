import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
	Link,
} from "@tanstack/solid-router";
import { createSignal } from "solid-js";
import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { ActivityControlsSection } from "../media/media-activity-controls";
import {
	mediaViewTransition,
	createPresentedResults,
	thumbnailTransitionName,
} from "../media/media-transition";
import { StaticThumbnailImage } from "../media/thumbnail-image";
import { renderComponent } from "./render-component";
import { t } from "@solid-imager/i18n";

const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

const pixel =
	"data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
test("shares only the requested image on navigation and history back", async ({
	onTestFinished,
}) => {
	const root = createRootRoute();
	const list = createRoute({
		getParentRoute: () => root,
		path: "/search",
		component: () => (
			<div data-media-results>
				<div
					data-motion-image="other"
					style={{ "--thumbnail-transition": thumbnailTransitionName("other") }}
				>
					<img alt="" src={pixel} />
				</div>
				<div
					data-motion-image="one"
					style={{ "--thumbnail-transition": thumbnailTransitionName("one") }}
				>
					<Link to="/sources/example/one">
						<StaticThumbnailImage
							alt="one"
							class="size-12"
							source={{ url: pixel }}
						/>
					</Link>
				</div>
			</div>
		),
	});
	const detail = createRoute({
		getParentRoute: () => root,
		path: "/sources/example/one",
		component: () => (
			<div data-media-viewer class="size-64">
				<img src={pixel} alt="detail" />
			</div>
		),
	});
	const history = createMemoryHistory({ initialEntries: ["/search"] });
	const router = createRouter({
		routeTree: root.addChildren([list, detail]),
		history,
		defaultViewTransition: mediaViewTransition(),
	});
	onTestFinished(renderComponent(() => <RouterProvider router={router} />));
	const link = page.getByRole("link", { name: "one" });
	await expect.element(link).toBeVisible();
	await expect
		.poll(() =>
			document.querySelector("img[data-revealed]")?.getAttribute("alt"),
		)
		.toBe("one");
	const thumbnail = link.element().querySelector("img");
	if (!thumbnail) throw new Error("Missing thumbnail");
	expect(getComputedStyle(thumbnail).animationName).toBe(
		reduced ? "none" : "thumbnail-reveal",
	);
	const groups: string[] = [];
	const record = (event: AnimationEvent) => {
		if (event.pseudoElement === "::view-transition-group(media-preview)")
			groups.push(event.animationName);
	};
	document.addEventListener("animationstart", record);
	onTestFinished(() => document.removeEventListener("animationstart", record));
	await link.click();
	await expect.element(page.getByAltText("detail")).toBeVisible();
	await expect.poll(() => groups.length).toBe(reduced ? 0 : 1);
	history.back();
	await expect.element(link).toBeVisible();
	await expect.poll(() => groups.length).toBe(reduced ? 0 : 2);
});

test.skipIf(reduced)(
	"going back before the opening snapshot is ready handles the skipped zoom",
	async ({ onTestFinished }) => {
		const motion = mediaViewTransition();
		if (!motion) throw new Error("Missing view transition support");
		onTestFinished(
			renderComponent(() => (
				<div data-media-viewer>
					<img src={pixel} alt="preview" />
				</div>
			)),
		);
		onTestFinished(() => {
			document.documentElement.style.removeProperty("--media-one");
		});
		const opening = document.startViewTransition({
			types: ["media-zoom"],
			update: () => {},
		});
		await opening.updateCallbackDone;
		const types = motion.types({
			fromLocation: { pathname: "/sources/example/one" },
			toLocation: { pathname: "/search" },
		});
		if (!types) throw new Error("Expected return transition");
		const back = document.startViewTransition({ types, update: () => {} });
		await Promise.all([opening.finished, back.finished]);
		expect(document.activeViewTransition).toBeNull();
	},
);

test("favorite feedback follows an added favorite", async ({
	onTestFinished,
}) => {
	const [favorite, setFavorite] = createSignal(false);
	onTestFinished(
		renderComponent(() => (
			<ActivityControlsSection
				favorite={favorite()}
				rating={0}
				onFavoriteChange={setFavorite}
				onRatingChange={() => {}}
			/>
		)),
	);
	const button = page.getByRole("button", {
		name: t("mediaActivityControls.favorite"),
		exact: true,
	});
	const heart = button.element().querySelector("svg");
	if (!heart) throw new Error("Missing heart");
	const animate = vi.spyOn(Element.prototype, "animate");
	onTestFinished(() => animate.mockRestore());
	await button.click();
	await expect.element(button).toHaveAttribute("aria-pressed", "true");
	expect(animate.mock.contexts.includes(heart)).toBe(!reduced);
	expect(heart?.getAttribute("fill")).toBe("currentColor");
});

test("crossfades a new result set but not pagination", async ({
	onTestFinished,
}) => {
	const [source, setSource] = createSignal({ key: "a", data: 1 });
	const groups: string[] = [];
	const record = (event: AnimationEvent) => {
		if (event.pseudoElement === "::view-transition-group(media-results)")
			groups.push(event.animationName);
	};
	document.addEventListener("animationstart", record);
	onTestFinished(() => document.removeEventListener("animationstart", record));
	onTestFinished(
		renderComponent(() => {
			const displayed = createPresentedResults(source);
			return <div data-media-results>{displayed()?.data}</div>;
		}),
	);
	setSource({ key: "a", data: 2 });
	await expect.element(page.getByText("2")).toBeVisible();
	expect(groups).toHaveLength(0);
	setSource({ key: "b", data: 3 });
	await expect.element(page.getByText("3")).toBeVisible();
	await expect.poll(() => groups.length).toBe(reduced ? 0 : 1);
});

test("sidebar labels collapse with the grid and restore on expansion", async ({
	onTestFinished,
}) => {
	await page.viewport(1100, 720);
	const [expanded, setExpanded] = createSignal(true);
	onTestFinished(
		renderComponent(() => (
			<div
				data-testid="workspace"
				class={
					expanded()
						? "workspace-columns grid grid-cols-app-sidebar"
						: "workspace-columns grid grid-cols-app-sidebar-collapsed"
				}
			>
				<aside
					data-workspace-sidebar
					data-state={expanded() ? "expanded" : "collapsed"}
				>
					<span class="workspace-nav-label">Library</span>
				</aside>
				<main />
			</div>
		)),
	);
	const shell = page.getByTestId("workspace").element();
	expect(getComputedStyle(shell).transitionProperty).toBe(
		reduced ? "all" : "grid-template-columns",
	);
	const label = page.getByText("Library");
	await expect.element(label).toBeVisible();
	setExpanded(false);
	await expect.element(label).not.toBeVisible();
	await expect
		.poll(() => getComputedStyle(shell).gridTemplateColumns)
		.toMatch(/^64px /);
	setExpanded(true);
	await expect.element(label).toBeVisible();
	await expect
		.poll(() => getComputedStyle(shell).gridTemplateColumns)
		.toMatch(/^216px /);
});
