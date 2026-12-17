import { createSignal, flush } from "solid-js";
import { expect, test, vi } from "vitest";
import { ThumbnailImage, type ThumbnailSource } from "../media/thumbnail-image";
import { renderComponent } from "./render-component";

const pixel =
	"data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
const broken = "data:image/png,invalid";

test.for([undefined, broken, broken + "2"])(
	"settles once on terminal static failure with fallback %s",
	async (fallbackUrl, { onTestFinished }) => {
		const settled = vi.fn();
		onTestFinished(
			renderComponent(() => (
				<ThumbnailImage
					alt=""
					source={{ url: broken, fallbackUrl }}
					onSettled={settled}
				/>
			)),
		);
		await expect.poll(() => settled.mock.calls.length).toBe(1);
		expect(document.querySelector("img")).toBeNull();
	},
);

test("waits for the fallback and ignores late events from the primary image", async ({
	onTestFinished,
}) => {
	const settled = vi.fn();
	const source = { url: broken, fallbackUrl: pixel };
	onTestFinished(
		renderComponent(() => (
			<ThumbnailImage alt="" source={source} onSettled={settled} />
		)),
	);
	const primary = document.querySelector("img");
	if (!primary) throw new Error("Missing primary image");
	primary.dispatchEvent(new Event("error"));
	flush();
	primary.dispatchEvent(new Event("load"));
	expect(settled).not.toHaveBeenCalled();
	await expect.poll(() => settled.mock.calls.length).toBe(1);
	expect(document.querySelector("img")?.src).toBe(pixel);
});

for (const reader of ["getUrl", "getSrcSet"] as const) {
	for (const mode of ["throw", "reject"]) {
		test(`settles once when ${reader} fails by ${mode}`, async ({
			onTestFinished,
		}) => {
			const settled = vi.fn();
			const source = {
				getUrl: () => pixel,
				[reader]: () => {
					if (mode === "throw") throw new Error("failed");
					return Promise.reject(new Error("failed"));
				},
			};
			onTestFinished(
				renderComponent(() => (
					<ThumbnailImage alt="" source={source} onSettled={settled} />
				)),
			);
			await expect.poll(() => settled.mock.calls.length).toBe(1);
			if (reader === "getSrcSet")
				await expect
					.poll(() => document.querySelector("img")?.naturalWidth)
					.toBe(1);
			expect(settled).toHaveBeenCalledTimes(1);
		});
	}
}

test("ignores rejected readers and detached images from older generations", async ({
	onTestFinished,
}) => {
	const settled = vi.fn();
	const pending = Promise.withResolvers<string>();
	const next = Promise.withResolvers<string>();
	const [source, setSource] = createSignal<ThumbnailSource>({
		getUrl: () => pixel,
		getSrcSet: () => pending.promise,
	});
	onTestFinished(
		renderComponent(() => (
			<ThumbnailImage alt="" source={source()} onSettled={settled} />
		)),
	);
	flush();
	const old = document.querySelector("img");
	if (!old) throw new Error("Missing original image");
	setSource({ getUrl: () => next.promise });
	flush();
	pending.reject(new Error("obsolete"));
	old.dispatchEvent(new Event("load"));
	await Promise.resolve();
	expect(settled).not.toHaveBeenCalled();
	next.reject(new Error("current"));
	await expect.poll(() => settled.mock.calls.length).toBe(1);
});

test("a subscription reload invalidates the previous image before the DOM updates", async ({
	onTestFinished,
}) => {
	const settled = vi.fn();
	const onError = vi.fn();
	const pending = Promise.withResolvers<string>();
	let reload: (() => void) | undefined;
	const source: ThumbnailSource = {
		getUrl: () => (reload ? pending.promise : pixel),
		onError,
		subscribe(callback) {
			reload = callback;
			return () => {
				reload = undefined;
			};
		},
	};
	onTestFinished(
		renderComponent(() => (
			<ThumbnailImage alt="" source={source} onSettled={settled} />
		)),
	);
	flush();
	const old = document.querySelector("img");
	if (!old || !reload) throw new Error("Missing initial load");
	reload();
	old.dispatchEvent(new Event("error"));
	expect(onError).not.toHaveBeenCalled();
	expect(settled).not.toHaveBeenCalled();
	pending.reject(new Error("current"));
	await expect.poll(() => settled.mock.calls.length).toBe(1);
	expect(onError).toHaveBeenCalledTimes(1);
});
