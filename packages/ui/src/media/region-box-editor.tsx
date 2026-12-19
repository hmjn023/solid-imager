import { t } from "@solid-imager/i18n";
import type { MediaRegion } from "@solid-imager/core/tagging";
import { createSignal, For, onCleanup, untrack } from "solid-js";
import { Input } from "../primitives/input";
import { Button } from "../primitives/button";
import { minimumRegionSize, fitRegionBox } from "./region-box-size";
type Box = MediaRegion["box"];
export function boxStyle(box: Box) {
	return `${box.y * 100}% ${(1 - box.x - box.width) * 100}% ${(1 - box.y - box.height) * 100}% ${box.x * 100}%`;
}
export function RegionBoxEditor(props: {
	src: string;
	initial: Box;
	onSave: (box: Box) => void;
	onCancel: () => void;
	onDirty?: (dirty: boolean) => void;
}) {
	const initialBox = untrack(() => ({ ...props.initial }));
	const [box, setBox] = createSignal(initialBox);
	const reportDirty = untrack(() => props.onDirty);
	const isBoxDirty = (candidate: Box) =>
		candidate.x !== initialBox.x ||
		candidate.y !== initialBox.y ||
		candidate.width !== initialBox.width ||
		candidate.height !== initialBox.height;
	onCleanup(() => reportDirty?.(false));
	let frame!: HTMLDivElement;
	const [minimum, setMinimum] =
		createSignal<ReturnType<typeof minimumRegionSize>>();
	function update(b: Box) {
		const size = minimum();
		if (!size) return box();
		const next = fitRegionBox(b, size);
		setBox(next);
		reportDirty?.(isBoxDirty(next));
		return next;
	}
	function handle(resize: boolean) {
		let start = untrack(box),
			x = 0,
			y = 0;
		function move(b: Box, dx: number, dy: number) {
			update(
				resize
					? {
							...b,
							width: Math.min(1 - b.x, b.width + dx),
							height: Math.min(1 - b.y, b.height + dy),
						}
					: { ...b, x: b.x + dx, y: b.y + dy },
			);
		}
		return (
			<Button
				type="button"
				variant="secondary"
				aria-label={resize ? t("regions.resize") : t("regions.move")}
				class={
					resize
						? "absolute -right-2 -bottom-2 size-6 p-0 touch-none cursor-nwse-resize select-none after:absolute after:-inset-2"
						: "absolute inset-0 h-full w-full bg-transparent p-0 shadow-none touch-none cursor-move select-none hover:bg-primary/10"
				}
				onPointerDown={(e) => {
					if (e.button !== 0 || !e.isPrimary) return;
					start = box();
					x = e.clientX;
					y = e.clientY;
					e.currentTarget.setPointerCapture(e.pointerId);
				}}
				onPointerMove={(e) => {
					if (e.currentTarget.hasPointerCapture(e.pointerId))
						move(
							start,
							(e.clientX - x) / frame.clientWidth,
							(e.clientY - y) / frame.clientHeight,
						);
				}}
				onKeyDown={(e) => {
					if (!e.key.startsWith("Arrow")) return;
					e.preventDefault();
					move(
						box(),
						Number(e.key === "ArrowRight") * 0.01 -
							Number(e.key === "ArrowLeft") * 0.01,
						Number(e.key === "ArrowDown") * 0.01 -
							Number(e.key === "ArrowUp") * 0.01,
					);
				}}
			>
				{resize && "↘"}
			</Button>
		);
	}
	return (
		<div class="space-y-3">
			<div
				ref={(el) => {
					frame = el;
				}}
				class="relative mx-auto w-fit max-w-full"
			>
				<img
					src={props.src}
					onLoad={({ currentTarget }) => {
						const { naturalWidth, naturalHeight } = currentTarget;
						if (!naturalWidth || !naturalHeight) return;
						setMinimum(minimumRegionSize(naturalWidth, naturalHeight));
						update(box());
					}}
					onError={() => setMinimum(undefined)}
					class="block region-image max-w-full"
					alt=""
					draggable={false}
				/>
				<div
					class="region-box absolute border-2 border-primary bg-primary/10"
					style={{ "--region-box": boxStyle(box()) }}
				>
					{handle(false)}
					{handle(true)}
				</div>
			</div>
			<div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
				<For each={["x", "y", "width", "height"] as const}>
					{(key) => {
						const [draft, setDraft] = createSignal<string>();
						return (
							<label class="text-sm">
								{t(`regions.${key}`)}
								<Input
									type="number"
									min={
										key === "width" || key === "height"
											? Number(((minimum()?.[key] ?? 0) * 100).toFixed(2))
											: 0
									}
									max={100}
									step={0.01}
									disabled={!minimum()}
									value={
										draft() ?? String(Number((box()[key] * 100).toFixed(2)))
									}
									onInput={(e) => setDraft(e.currentTarget.value)}
									onBlur={() => setDraft(undefined)}
									onChange={(e) => {
										const input = e.currentTarget;
										const next = Number.isFinite(input.valueAsNumber)
											? update({ ...box(), [key]: input.valueAsNumber / 100 })
											: box();
										input.value = String(Number((next[key] * 100).toFixed(2)));
										setDraft(undefined);
									}}
								/>
							</label>
						);
					}}
				</For>
			</div>
			<div class="flex gap-2">
				<Button disabled={!minimum()} onClick={() => props.onSave(box())}>
					{t("actions.save")}
				</Button>
				<Button variant="outline" onClick={props.onCancel}>
					{t("actions.cancel")}
				</Button>
			</div>
		</div>
	);
}
