import { StaticThumbnailImage } from "../media/thumbnail-image";
import { WebKitGridScrollContext } from "../media/media-grid-item";
import { renderComponent } from "./render-component";
import { expect, test, vi } from "vitest";
import { bindGridWheel } from "../media/scroll-burst";

test("WebKit grid combines wheel steps, preserves native gestures and cancels on unmount", async ({
	onTestFinished,
}) => {
	const grid = document.createElement("div");
	grid.dataset.mediaScroll = "test";
	grid.style.cssText = "height: 100px; overflow-y: auto;";
	const content = document.createElement("div");
	content.style.height = "3000px";
	grid.append(content);
	document.body.append(grid);
	const dispose = bindGridWheel(grid);
	onTestFinished(() => {
		dispose();
		grid.remove();
	});
	const dispatch = (options: WheelEventInit = {}, step = -120) => {
		const event = new WheelEvent("wheel", {
			cancelable: true,
			bubbles: true,
			deltaY: 89,
			...options,
		});
		Object.defineProperty(event, "wheelDeltaY", { value: step });
		content.dispatchEvent(event);
		return event.defaultPrevented;
	};
	const nextFrame = () =>
		new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
	expect(dispatch({ ctrlKey: true })).toBe(false);
	expect(dispatch({ shiftKey: true })).toBe(false);
	expect(dispatch({ deltaX: 10 })).toBe(false);
	expect(dispatch({}, -15)).toBe(false);
	expect(dispatch()).toBe(true);
	expect(dispatch()).toBe(true);
	expect(dispatch({ deltaY: -89 }, 120)).toBe(true);
	expect(grid.scrollTop).toBe(0);
	await nextFrame();
	expect(grid.scrollTop).toBe(89);
	dispatch();
	dispose();
	await nextFrame();
	expect(grid.scrollTop).toBe(89);
	expect(dispatch()).toBe(false);
});

test("a pending thumbnail retry releases its grid slot once", async ({
	onTestFinished,
}) => {
	const settled = vi.fn();
	const build = vi.fn(() => ({
		url: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
	}));
	const source = {
		url: "data:image/png,invalid",
		retry: { build, delayMs: 100, maxAttempts: 1 },
	};
	onTestFinished(
		renderComponent(() => (
			<WebKitGridScrollContext value={true}>
				<StaticThumbnailImage
					alt=""
					source={source}
					cancelOnUnmount
					onSettled={settled}
				/>
			</WebKitGridScrollContext>
		)),
	);
	await expect.poll(() => document.querySelector("img")?.naturalWidth).toBe(1);
	expect(build).toHaveBeenCalledTimes(1);
	expect(settled).toHaveBeenCalledTimes(1);
	expect(settled.mock.invocationCallOrder[0]).toBeLessThan(
		build.mock.invocationCallOrder[0],
	);
});
