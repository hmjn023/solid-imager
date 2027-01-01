import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "@solid-imager/ui/checkbox";
import { Sheet, SheetContent, SheetTitle } from "@solid-imager/ui/sheet";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@solid-imager/ui/dropdown-menu";
import { createSignal, For, Show, onSettled, untrack } from "solid-js";
import { Button } from "@solid-imager/ui/button";
import { Input } from "@solid-imager/ui/input";
import { t } from "@solid-imager/i18n";
import type { MediaDetails } from "@solid-imager/core/media";
import {
	kinds,
	kindLabel,
	Preview,
	field,
	type Kind,
	type Ref,
} from "./generation-fields";
import type {
	GenerationPreset,
	GenerationPresetData,
} from "@solid-imager/core/generation-presets";
import { orpc } from "~/infrastructure/api-clients/orpc-client";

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

export function GenerationPresets(props: { image?: Ref }) {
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
	function start(kind: Kind, media?: MediaDetails) {
		const prompt = (polarity: string) =>
			media?.tags
				.filter((tag) => tag.type === polarity)
				.map((tag) => tag.name)
				.join(", ") ?? "";
		setEditing({
			data: {
				kind,
				name: media?.fileName ?? "",
				thumbnail: media ? props.image : undefined,
				references: media && props.image ? [props.image] : [],
				characterId:
					kind === "character" ? media?.characters[0]?.id : undefined,
				positivePrompt: prompt("positive"),
				negativePrompt: prompt("negative"),
				models: media?.generationInfo?.modelName
					? [media.generationInfo.modelName]
					: [],
				loras: [],
			},
		});
	}
	onSettled(() => {
		void (async () => {
			setBusy(true);
			try {
				const [list, people, media] = await Promise.all([
					api.list({}),
					orpc.characters.list(),
					props.image ? orpc.media.getDetails(props.image) : undefined,
				]);
				setItems(list);
				setCharacters(people);

				if (props.image) start("character", media);
			} catch (e) {
				setError(e instanceof Error ? e.message : t("generation.failed"));
			} finally {
				setBusy(false);
			}
		})();
	});
	const warning = () => (
		<Show when={error()}>
			<p class="break-words text-destructive" role="alert">
				{error()}
			</p>
		</Show>
	);
	return (
		<div class="grid min-w-0 gap-4 text-sm">
			<div class="flex items-center justify-between gap-2">
				<h2 class="font-semibold text-base">{t("generation.presets")}</h2>
				<Button
					disabled={busy()}
					onClick={() =>
						start(kinds.find((k) => k === filter()) ?? "character")
					}
				>
					+ {t("generation.new")}
				</Button>
			</div>
			<Show when={!editing()}>{warning()}</Show>
			<fieldset disabled={busy()} class="grid min-w-0 gap-4">
				<div class="grid grid-cols-2 gap-1 @[19rem]/manager:grid-cols-3 sm:flex sm:flex-wrap">
					{(["", ...kinds] as const).map((kind) => (
						<Button
							size="sm"
							class="min-w-0 whitespace-normal"
							variant={filter() === kind ? "secondary" : "ghost"}
							aria-pressed={filter() === kind}
							onClick={() => setFilter(kind)}
						>
							<span class="text-balance">
								{kind ? kindLabel(kind) : t("generation.all")}
							</span>
						</Button>
					))}
				</div>
				<div class="grid gap-3 sm:grid-cols-2">
					<label>
						{t("actions.search")}
						<Input
							type="search"
							value={search()}
							onInput={(e) => setSearch(e.currentTarget.value)}
						/>
					</label>
					<CharacterPicker
						characters={characters()}
						value={character()}
						onChange={setCharacter}
					/>
				</div>
				<Show when={!busy() && !filtered().length}>
					<p class="rounded-lg border border-dashed p-6 text-center text-muted-foreground">
						{t("generation.empty")}
					</p>
				</Show>
				<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 @5xl/manager:grid-cols-4">
					<For each={filtered()}>
						{(p) => (
							<article class="min-w-0 rounded-lg border bg-card">
								<button
									type="button"
									class="block w-full rounded-t-lg focus-visible:ring-2 focus-visible:ring-ring"
									aria-label={p.name}
									onClick={() => setEditing({ id: p.id, data: p })}
								>
									<Show
										when={p.thumbnail}
										fallback={
											<span class="flex aspect-4/3 items-center justify-center bg-muted text-muted-foreground">
												{kindLabel(p.kind)}
											</span>
										}
									>
										<Preview image={p.thumbnail} large />
									</Show>
								</button>
								<div class="flex items-center gap-1 p-2">
									<div class="min-w-0 flex-1">
										<p class="truncate font-medium" title={p.name}>
											{p.name}
										</p>
										<p class="text-muted-foreground text-xs">
											{kindLabel(p.kind)}
										</p>
									</div>
									<DropdownMenu placement="bottom-end">
										<DropdownMenuTrigger
											class="size-11 shrink-0 sm:size-9"
											aria-label={t("generation.presetMenu", { name: p.name })}
										>
											⋯
										</DropdownMenuTrigger>
										<DropdownMenuContent>
											<DropdownMenuItem
												onSelect={() => setEditing({ id: p.id, data: p })}
											>
												{t("actions.edit")}
											</DropdownMenuItem>
											<DropdownMenuItem
												onSelect={() =>
													void run(() =>
														api.duplicate({
															id: p.id,
															name: t("generation.copyName", { name: p.name }),
														}),
													)
												}
											>
												{t("generation.copy")}
											</DropdownMenuItem>
											<DropdownMenuItem
												variant="destructive"
												onSelect={() => {
													if (window.confirm(t("generation.confirm")))
														void run(() => api.delete({ id: p.id }));
												}}
											>
												{t("actions.delete")}
											</DropdownMenuItem>
										</DropdownMenuContent>
									</DropdownMenu>
								</div>
								<Show when={p.missingCharacter || p.missingReferences.length}>
									<p class="p-2 text-destructive">{t("generation.missing")}</p>
								</Show>
							</article>
						)}
					</For>
				</div>
			</fieldset>
			<Show when={editing()} keyed>
				{(draft) => (
					<Sheet
						open
						onOpenChange={(open) => {
							if (!open && !busy()) setEditing(undefined);
						}}
					>
						<SheetContent
							side="right"
							class="flex w-full flex-col overflow-hidden sm:max-w-lg"
						>
							<SheetTitle>
								{draft.id
									? t("generation.editPreset")
									: t("generation.registerPreset")}
							</SheetTitle>
							{warning()}
							<fieldset class="min-h-0 min-w-0 flex-1" disabled={busy()}>
								<PresetForm
									data={draft.data}
									characters={characters()}
									image={props.image}
									cancel={() => setEditing(undefined)}
									save={(data) =>
										void run(() =>
											draft.id
												? api.update({ id: draft.id, data })
												: api.create(data),
										)
									}
								/>
							</fieldset>
						</SheetContent>
					</Sheet>
				)}
			</Show>
		</div>
	);
}
function PresetForm(props: {
	data: GenerationPresetData;
	characters: Character[];
	image?: Ref;
	cancel: () => void;
	save: (data: GenerationPresetData) => void;
}) {
	// The keyed draft owns these initial values until the sheet is closed.
	const { data, image } = untrack(() => ({
		data: props.data,
		image: props.image,
	}));
	const [character, setCharacter] = createSignal(data.characterId);
	const [refs, setRefs] = createSignal(data.references);
	// Keep deselected images available until this edit is saved or discarded.
	const images = Array.from(
		new Map(
			[
				...(image ? [image] : []),
				...(data.thumbnail ? [data.thumbnail] : []),
				...data.references,
			].map((image) => [image.mediaId, image]),
		).values(),
	);
	const [thumbnail, setThumbnail] = createSignal(data.thumbnail);
	const [loras, setLoras] = createSignal(data.loras);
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
			class="flex h-full flex-col"
			onSubmit={(e) => {
				e.preventDefault();
				submit(e.currentTarget);
			}}
		>
			<div class="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-1 py-2">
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
				<For each={images}>
					{(image, index) => (
						<fieldset class="flex min-w-0 items-center gap-3 rounded-md border p-2">
							<legend class="sr-only">
								{t("generation.imageNumber", { number: String(index() + 1) })}
							</legend>
							<Preview image={image} />
							<div class="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
								<Checkbox
									class="flex min-h-11 items-center sm:min-h-9"
									checked={thumbnail()?.mediaId === image.mediaId}
									onChange={(checked) =>
										setThumbnail(checked ? image : undefined)
									}
								>
									<CheckboxControl />
									<CheckboxLabel class="ms-2">
										{t("generation.cover")}
									</CheckboxLabel>
								</Checkbox>
								<Checkbox
									class="flex min-h-11 items-center sm:min-h-9"
									checked={refs().some((r) => r.mediaId === image.mediaId)}
									onChange={(checked) =>
										setRefs((list) =>
											checked
												? [...list, image]
												: list.filter((r) => r.mediaId !== image.mediaId),
										)
									}
								>
									<CheckboxControl />
									<CheckboxLabel class="ms-2">
										{t("generation.reference")}
									</CheckboxLabel>
								</Checkbox>
							</div>
						</fieldset>
					)}
				</For>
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
								onClick={() =>
									setLoras((list) => list.filter((v) => v !== lora))
								}
							>
								{t("actions.clear")}
							</Button>
						</div>
					)}
				</For>
				<Button
					type="button"
					variant="outline"
					onClick={() =>
						setLoras((list) => [...list, { name: "", strength: 1 }])
					}
				>
					{t("generation.addLora")}
				</Button>
			</div>
			<div class="flex justify-end gap-2 border-t pt-4">
				<Button type="button" variant="outline" onClick={props.cancel}>
					{t("actions.cancel")}
				</Button>
				<Button type="submit">{t("actions.save")}</Button>
			</div>
		</form>
	);
}
