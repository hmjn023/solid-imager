import { EntityCollectionItem } from "@solid-imager/ui/entity-collection-item";
import { dynamic } from "@solidjs/web";
import type { GenerationPreset } from "@solid-imager/core/generation-presets";
import { t } from "@solid-imager/i18n";
import {
	Image,
	Layers,
	Palette,
	Scan,
	Shirt,
	UserRound,
} from "@solid-imager/ui/icons";
import { DropdownMenuItem } from "@solid-imager/ui/dropdown-menu";
import { createUniqueId, Show } from "solid-js";
import { kindLabel, Preview } from "./generation-fields";

const icons = {
	character: UserRound,
	outfit: Shirt,
	style: Palette,
	background: Image,
	composition: Scan,
};

export function GenerationPresetItem(props: {
	preset: GenerationPreset;
	character?: string;
	grid: boolean;
	onEdit: () => void;
	onCopy: () => void;
	onDelete: () => void;
}) {
	const p = () => props.preset;
	const id = createUniqueId();
	const missing = () =>
		p().missingCharacter || p().missingReferences.length > 0;
	const Icon = dynamic(() => icons[p().kind]);
	const models = () => p().models.join(", ");
	const loras = () =>
		p()
			.loras.map((l) => l.name)
			.join(", ");
	const description = () => p().positivePrompt || p().negativePrompt;
	const KindBadge = () => (
		<span
			id={`${id}-kind`}
			class="shrink-0 rounded-sm bg-secondary px-1.5 py-0.5 text-xs text-secondary-foreground"
		>
			{kindLabel(p().kind)}
		</span>
	);
	return (
		<EntityCollectionItem
			name={p().name}
			grid={props.grid}
			describedBy={`${id}-kind ${id}-details${missing() ? ` ${id}-missing` : ""}`}
			onEdit={props.onEdit}
			menuLabel={t("generation.presetMenu", { name: p().name })}
			menu={
				<>
					<DropdownMenuItem onSelect={props.onEdit}>
						{t("actions.edit")}
					</DropdownMenuItem>
					<DropdownMenuItem onSelect={props.onCopy}>
						{t("generation.copy")}
					</DropdownMenuItem>
					<DropdownMenuItem variant="destructive" onSelect={props.onDelete}>
						{t("actions.delete")}
					</DropdownMenuItem>
				</>
			}
		>
			<Show
				when={p().thumbnail}
				fallback={
					<span
						class={
							props.grid
								? "grid aspect-4/3 w-full place-items-center rounded-t-lg bg-muted text-muted-foreground"
								: "grid size-14 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"
						}
					>
						<Icon size={props.grid ? 36 : 22} aria-hidden="true" />
					</span>
				}
			>
				<Preview image={p().thumbnail} large={props.grid} />
			</Show>
			<span
				class={
					props.grid
						? "grid w-full min-w-0 gap-1 p-2.5"
						: "grid min-w-0 flex-1 gap-1"
				}
			>
				<span class="flex min-w-0 items-start gap-2">
					<Show when={!props.grid}>
						<KindBadge />
					</Show>
					<span
						class={
							props.grid
								? "line-clamp-2 text-balance font-semibold wrap-anywhere"
								: "font-semibold wrap-anywhere"
						}
						title={p().name}
					>
						{p().name}
					</span>
				</span>
				<Show
					when={props.grid}
					fallback={
						<>
							<span
								id={`${id}-details`}
								class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground empty:hidden"
							>
								<Show when={props.character}>
									<span class="inline-flex min-w-0 items-center gap-1 wrap-anywhere">
										<UserRound size={13} />
										{props.character}
									</span>
								</Show>
								<Show when={models()}>
									<span class="inline-flex min-w-0 items-center gap-1 wrap-anywhere">
										<Layers size={13} />
										{models()}
									</span>
								</Show>
								<Show when={loras()}>
									<span class="min-w-0 wrap-anywhere">
										{t("generation.loras")} {loras()}
									</span>
								</Show>
							</span>
							<Show when={description()}>
								<span
									class="truncate text-xs text-muted-foreground"
									title={description()}
								>
									{description()}
								</span>
							</Show>
						</>
					}
				>
					<span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
						<KindBadge />
						<span
							id={`${id}-details`}
							class="truncate text-xs text-muted-foreground empty:hidden"
						>
							{props.character || models() || loras()}
						</span>
					</span>
				</Show>
				<Show when={missing()}>
					<span id={`${id}-missing`} class="text-xs text-destructive">
						{t("generation.missing")}
					</span>
				</Show>
			</span>
		</EntityCollectionItem>
	);
}
