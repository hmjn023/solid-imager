import { createSignal, For, Show } from "solid-js";
import { Button } from "@solid-imager/ui/button";
import { Input } from "@solid-imager/ui/input";
import {
	Dialog,
	DialogTrigger,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogDescription,
} from "@solid-imager/ui/dialog";
import { t } from "@solid-imager/i18n";
import type { MediaDetails } from "@solid-imager/core/media";
import { mediaThumbnailPath } from "@solid-imager/core/http";
import type {
	GenerationPreset,
	GenerationPresetData,
} from "@solid-imager/core/generation-presets";
import { orpc } from "~/infrastructure/api-clients/orpc-client";

export const kinds = [
	"character",
	"outfit",
	"style",
	"background",
	"composition",
] as const;
type Kind = GenerationPresetData["kind"];
type Ref = GenerationPresetData["references"][number];
export const kindLabel = (kind: Kind) =>
	kind === "character" ? t("labels.character") : t(`generation.${kind}`);
export const field =
	"w-full rounded-md border border-input bg-card px-3 py-2 text-sm";
export function Preview(props: { image?: Ref }) {
	return (
		<Show when={props.image}>
			{(image) => (
				<img
					alt=""
					class="size-14 rounded-md object-cover"
					src={mediaThumbnailPath(image().sourceId, image().mediaId, {
						size: 256,
					})}
				/>
			)}
		</Show>
	);
}
const api = orpc.generationPresets;
type Character = { name: string; id: string };
function CharacterPicker(props: {
	characters: Character[];
	value?: string;
	onChange: (id: string) => void;
}) {
	return (
		<label>
			{t("labels.character")}
			<select
				class={field}
				value={props.value ?? ""}
				onChange={(e) => props.onChange(e.currentTarget.value)}
			>
				<option value="">{t("generation.none")}</option>
				<For each={props.characters}>
					{(c) => <option value={c.id}>{c.name}</option>}
				</For>
			</select>
		</label>
	);
}

export function GenerationPresets(props: { media: MediaDetails }) {
	const [items, setItems] = createSignal<GenerationPreset[]>([]);
	const [characters, setCharacters] = createSignal<Character[]>([]);
	const [filter, setFilter] = createSignal("");
	const [search, setSearch] = createSignal("");
	const [character, setCharacter] = createSignal("");
	const [editing, setEditing] = createSignal<{
		id?: string;
		data: GenerationPresetData;
	}>();
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal("");
	const image = () => ({
		sourceId: props.media.mediaSourceId,
		mediaId: props.media.id,
	});
	const filtered = () =>
		items().filter(
			(p) =>
				(!filter() || filter() === p.kind) &&
				(!character() || character() === p.characterId) &&
				p.name.toLowerCase().includes(search().toLowerCase()),
		);
	async function run(action: () => Promise<unknown>) {
		if (busy()) return;
		setBusy(true);
		setError("");
		try {
			await action();
			setEditing(undefined);
			setItems(await api.list({}));
		} catch (e) {
			setError(e instanceof Error ? e.message : t("generation.failed"));
		} finally {
			setBusy(false);
		}
	}
	function start(kind: Kind) {
		const prompt = (polarity: string) =>
			props.media.tags
				.filter((tag) => tag.type === polarity)
				.map((tag) => tag.name)
				.join(", ");
		setEditing({
			data: {
				kind,
				name: props.media.fileName,
				thumbnail: image(),
				references: [image()],
				characterId:
					kind === "character" ? props.media.characters[0]?.id : undefined,
				positivePrompt: prompt("positive"),
				negativePrompt: prompt("negative"),
				models: props.media.generationInfo?.modelName
					? [props.media.generationInfo.modelName]
					: [],
				loras: [],
			},
		});
	}
	return (
		<Dialog
			onOpenChange={(open) => {
				if (open)
					void run(async () => setCharacters(await orpc.characters.list()));
			}}
		>
			<DialogTrigger as={Button} variant="outline" size="sm">
				{t("generation.presets")}
			</DialogTrigger>
			<DialogContent
				class="max-h-dvh overflow-y-auto sm:max-w-2xl"
				closeDisabled={busy()}
			>
				<DialogHeader>
					<DialogTitle>{t("generation.presets")}</DialogTitle>
					<DialogDescription>{t("generation.description")}</DialogDescription>
				</DialogHeader>
				<Show when={error()}>
					<p role="alert" class="text-destructive">
						{error()}
					</p>
				</Show>
				<fieldset disabled={busy()} class="min-w-0 space-y-3 text-sm">
					<Show
						when={editing()}
						keyed
						fallback={
							<>
								<div class="flex flex-wrap gap-2">
									<Button onClick={() => start("character")}>
										{t("generation.registerCharacter")}
									</Button>
									<Button variant="outline" onClick={() => start("outfit")}>
										{t("generation.registerOutfit")}
									</Button>
								</div>
								<div class="grid items-end gap-2 sm:grid-cols-3">
									<label>
										{t("actions.search")}
										<Input
											value={search()}
											onInput={(e) => setSearch(e.currentTarget.value)}
										/>
									</label>
									<label>
										{t("generation.kind")}
										<select
											class={field}
											value={filter()}
											onChange={(e) => setFilter(e.currentTarget.value)}
										>
											<option value="">{t("generation.all")}</option>
											<For each={kinds}>
												{(kind) => (
													<option value={kind}>{kindLabel(kind)}</option>
												)}
											</For>
										</select>
									</label>
									<CharacterPicker
										characters={characters()}
										value={character()}
										onChange={setCharacter}
									/>
								</div>
								<For
									each={filtered()}
									fallback={
										<p class="text-muted-foreground">{t("generation.empty")}</p>
									}
								>
									{(p) => (
										<div class="flex flex-wrap items-center gap-2 border-t pt-3">
											<Preview image={p.thumbnail} />
											<div class="min-w-0 flex-1">
												<p class="break-words font-medium">{p.name}</p>
												<p class="text-muted-foreground">{kindLabel(p.kind)}</p>
												<Show
													when={
														p.missingCharacter || p.missingReferences.length
													}
												>
													<p class="text-destructive">
														{t("generation.missing")}
													</p>
												</Show>
											</div>
											<Button
												size="sm"
												variant="outline"
												onClick={() => setEditing({ id: p.id, data: p })}
											>
												{t("actions.edit")}
											</Button>
											<Button
												size="sm"
												variant="secondary"
												onClick={() =>
													void run(() =>
														api.duplicate({
															id: p.id,
															name: t("generation.copyName", { name: p.name }),
														}),
													)
												}
											>
												{t("generation.copy")}
											</Button>
											<Button
												size="sm"
												variant="ghost"
												onClick={() => {
													if (window.confirm(t("generation.confirm")))
														void run(() => api.delete({ id: p.id }));
												}}
											>
												{t("actions.delete")}
											</Button>
										</div>
									)}
								</For>
							</>
						}
					>
						{(draft) => (
							<PresetForm
								data={draft.data}
								characters={characters()}
								image={image()}
								cancel={() => setEditing(undefined)}
								save={(data) =>
									void run(() =>
										draft.id
											? api.update({ id: draft.id, data })
											: api.create(data),
									)
								}
							/>
						)}
					</Show>
				</fieldset>
			</DialogContent>
		</Dialog>
	);
}

function PresetForm(props: {
	data: GenerationPresetData;
	characters: Character[];
	image: Ref;
	cancel: () => void;
	save: (data: GenerationPresetData) => void;
}) {
	const [character, setCharacter] = createSignal(props.data.characterId);
	const [refs, setRefs] = createSignal(props.data.references);
	const [thumbnail, setThumbnail] = createSignal(props.data.thumbnail);
	const [loras, setLoras] = createSignal(props.data.loras);
	function submit(form: HTMLFormElement) {
		const values = new FormData(form);
		const text = (value: FormDataEntryValue | null) =>
			typeof value === "string" ? value.trim() : "";
		const read = (key: string) => text(values.get(key));
		const kind = kinds.find((k) => k === read("kind"));
		if (!kind) return;
		props.save({
			kind,
			name: read("name"),
			characterId: character() || undefined,
			thumbnail: thumbnail(),
			references: refs(),
			positivePrompt: read("positive"),
			negativePrompt: read("negative"),
			models: read("models")
				.split(",")
				.map((v) => v.trim())
				.filter(Boolean),
			loras: values.getAll("lora").map((value, i) => ({
				name: text(value),
				strength: Number(values.getAll("strength")[i]),
				clipStrength: values.getAll("clip")[i]
					? Number(values.getAll("clip")[i])
					: undefined,
			})),
		});
	}
	return (
		<form
			class="grid gap-3"
			onSubmit={(e) => {
				e.preventDefault();
				submit(e.currentTarget);
			}}
		>
			<label>
				{t("generation.name")}
				<Input name="name" required value={props.data.name} />
			</label>
			<div class="grid gap-3 sm:grid-cols-2">
				<label>
					{t("generation.kind")}
					<select class={field} name="kind" value={props.data.kind}>
						<For each={kinds}>
							{(kind) => <option value={kind}>{kindLabel(kind)}</option>}
						</For>
					</select>
				</label>
				<CharacterPicker
					characters={props.characters}
					value={character()}
					onChange={setCharacter}
				/>
			</div>
			<label>
				{t("generation.positive")}
				<textarea
					class={field}
					name="positive"
					value={props.data.positivePrompt}
				/>
			</label>
			<label>
				{t("generation.negative")}
				<textarea
					class={field}
					name="negative"
					value={props.data.negativePrompt}
				/>
			</label>
			<label>
				{t("generation.models")}
				<Input name="models" value={props.data.models.join(", ")} />
			</label>
			<For each={loras()}>
				{(lora) => (
					<div class="flex flex-wrap items-end gap-2">
						<label class="min-w-32 flex-1">
							{t("generation.lora")}
							<Input required name="lora" value={lora.name} />
						</label>
						<label class="w-24">
							{t("generation.strength")}
							<Input
								required
								type="number"
								step="any"
								name="strength"
								value={lora.strength}
							/>
						</label>
						<label class="w-24">
							{t("generation.clip")}
							<Input
								type="number"
								step="any"
								name="clip"
								value={lora.clipStrength}
							/>
						</label>
						<Button
							type="button"
							variant="ghost"
							onClick={() => setLoras((list) => list.filter((v) => v !== lora))}
						>
							{t("actions.remove")}
						</Button>
					</div>
				)}
			</For>
			<Button
				type="button"
				variant="outline"
				onClick={() => setLoras((list) => [...list, { name: "", strength: 1 }])}
			>
				{t("generation.lora")} +
			</Button>
			<div class="flex flex-wrap items-center gap-2">
				<Preview image={thumbnail()} />
				<Button
					type="button"
					variant="outline"
					onClick={() => setThumbnail(props.image)}
				>
					{t("generation.thumbnail")}
				</Button>
				<Button
					type="button"
					variant="ghost"
					onClick={() => setThumbnail(undefined)}
				>
					{t("actions.remove")}
				</Button>
			</div>
			<p>{t("generation.reference")}</p>
			<div class="flex flex-wrap items-center gap-2">
				<For each={refs()}>
					{(ref) => (
						<div>
							<Preview image={ref} />
							<Button
								type="button"
								variant="ghost"
								onClick={() => setRefs((list) => list.filter((v) => v !== ref))}
							>
								{t("actions.remove")}
							</Button>
						</div>
					)}
				</For>
				<Button
					type="button"
					variant="outline"
					disabled={refs().some((r) => r.mediaId === props.image.mediaId)}
					onClick={() => setRefs((list) => [...list, props.image])}
				>
					{t("generation.useImage")}
				</Button>
			</div>
			<div class="flex justify-end gap-2">
				<Button type="button" variant="outline" onClick={props.cancel}>
					{t("actions.cancel")}
				</Button>
				<Button type="submit">{t("actions.save")}</Button>
			</div>
		</form>
	);
}
