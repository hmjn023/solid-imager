import type { MediaRegion } from "@solid-imager/core/tagging";
import { t } from "@solid-imager/i18n";
import {
	createContext,
	createSignal,
	For,
	type ParentProps,
	Show,
	useContext,
} from "solid-js";
import { Button } from "../primitives/button";
import { boxStyle } from "./region-box-editor";

type Selection = {
	rows: () => MediaRegion[];
	active: () => string;
	busy: () => boolean;
	select: (row?: MediaRegion) => void;
};
function createOverlay() {
	const [selection, setSelection] = createSignal<Selection>();
	const [visible, setVisible] = createSignal(false);
	return {
		selection,
		visible,
		setVisible,
		connect(value: Selection) {
			setSelection(value);
			return () => {
				setSelection((current) => (current === value ? undefined : current));
			};
		},
	};
}
const Context = createContext<ReturnType<typeof createOverlay> | null>(null);
export function RegionOverlayProvider(props: ParentProps) {
	return <Context value={createOverlay()}>{props.children}</Context>;
}
export function useRegionOverlay() {
	return useContext(Context);
}

export function RegionOverlay(props: { enlarged?: boolean }) {
	const overlay = useRegionOverlay();
	if (!overlay) return null;
	const selection = overlay.selection;
	const rows = () => selection()?.rows() ?? [];
	const ratio = () => {
		const row = rows()[0];
		return row?.sourceWidth && row.sourceHeight
			? row.sourceWidth / row.sourceHeight
			: 0;
	};
	return (
		<Show when={ratio()}>
			<Show when={!props.enlarged}>
				<Button
					type="button"
					variant="outline"
					size="sm"
					class="absolute right-2 top-2 z-10 gap-2 bg-background/95 aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-primary"
					aria-pressed={overlay.visible()}
					onClick={() => overlay.setVisible((v) => !v)}
				>
					{t("regions.outlines")}{" "}
					<span aria-hidden="true" class="tabular-nums">
						{rows().length}
					</span>
				</Button>
			</Show>
			<Show when={overlay.visible()}>
				<div
					aria-hidden={props.enlarged ? "true" : undefined}
					class={
						props.enlarged
							? "pointer-events-none absolute inset-0 grid place-items-center @container-size media-viewer-transform motion-safe:transition-transform"
							: "pointer-events-none absolute inset-0 grid place-items-center @container-size"
					}
				>
					<div
						class="region-image-bounds relative"
						style={{ "--region-aspect": ratio() }}
					>
						<For each={rows()}>
							{(row, index) => {
								const active = () => selection()?.active() === row.id;
								const label = () =>
									t("regions.region", { number: String(index() + 1) });
								return (
									<div
										data-viewer-region={row.id}
										class={
											active()
												? "region-box absolute border-2 border-primary bg-primary/10 ring-1 ring-foreground/60"
												: "region-box absolute border-2 border-white/80 ring-1 ring-black/60"
										}
										style={{ "--region-box": boxStyle(row.box) }}
									>
										<Show when={!props.enlarged}>
											<button
												type="button"
												disabled={selection()?.busy()}
												aria-label={
													row.label
														? t("regions.namedOutline", {
																region: label(),
																name: row.label,
															})
														: label()
												}
												aria-pressed={active() ? "true" : "false"}
												onClick={() =>
													selection()?.select(active() ? undefined : row)
												}
												class="group/outline pointer-events-auto absolute inset-0 flex min-h-6 min-w-6 cursor-pointer items-start justify-start hover:bg-primary/10 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:pointer-events-none"
											>
												<span class="pointer-events-auto grid min-h-8 min-w-8 place-items-center rounded-sm bg-background px-1 text-sm font-semibold shadow-sm ring-1 ring-foreground/40 group-aria-pressed/outline:bg-primary group-aria-pressed/outline:text-primary-foreground">
													{index() + 1}
												</span>
											</button>
										</Show>
									</div>
								);
							}}
						</For>
					</div>
				</div>
			</Show>
		</Show>
	);
}
