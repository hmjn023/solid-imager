import { Show } from "solid-js";
import { mediaThumbnailPath } from "@solid-imager/core/http";
import { t } from "@solid-imager/i18n";
import type { GenerationPresetData } from "@solid-imager/core/generation-presets";
export const kinds = [
	"character",
	"outfit",
	"style",
	"background",
	"composition",
] as const;
export type Kind = GenerationPresetData["kind"];
export type Ref = GenerationPresetData["references"][number];
export const kindLabel = (kind: Kind) =>
	kind === "character" ? t("labels.character") : t(`generation.${kind}`);
export const field =
	"w-full rounded-md border border-input bg-card px-3 py-2 text-sm";
export function Preview(props: { image?: Ref; large?: boolean }) {
	return (
		<Show when={props.image}>
			{(image) => (
				<img
					alt=""
					class={
						props.large
							? "aspect-4/3 w-full rounded-t-lg object-cover"
							: "size-14 rounded-md object-cover"
					}
					src={mediaThumbnailPath(image().sourceId, image().mediaId, {
						size: 256,
					})}
				/>
			)}
		</Show>
	);
}
