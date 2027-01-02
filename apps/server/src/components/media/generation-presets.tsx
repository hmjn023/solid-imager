import type { Character } from "@solid-imager/core/characters";
import { EntityChoice } from "@solid-imager/ui/entity-choice";
import { EntityPicker } from "@solid-imager/ui/entity-picker";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "@solid-imager/ui/checkbox";
import { EntityEditorDialog } from "@solid-imager/ui/entity-editor-dialog";
import { CollectionViewSwitch } from "@solid-imager/ui/collection-view-switch";
import { Plus } from "@solid-imager/ui/icons";
import { useIsMobile } from "@solid-imager/ui/sidebar";
import { UI_STORAGE_KEYS } from "@solid-imager/ui/session";
import { GenerationPresetItem } from "./generation-preset-item";
import {
	createMemo,
	createUniqueId,
	createSignal,
	For,
	Show,
	onSettled,
	untrack,
} from "solid-js";
import { Button } from "@solid-imager/ui/button";
import { Input } from "@solid-imager/ui/input";
import { t } from "@solid-imager/i18n";
import { deepEqual } from "@solid-imager/core/utils";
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
export function GenerationPresets(props: { image?: Ref }) {
	const [items, setItems] = createSignal<GenerationPreset[]>([]);
	const [characters, setCharacters] = createSignal<Character[]>([]);
	const mobile = useIsMobile();
	const [view, setView] = createSignal<"grid" | "list">("grid");
	let collection: HTMLDivElement | undefined;
	function showFirstResult() {
		const scroll = collection?.closest("[data-management-scroll]");
		if (scroll?.scrollTop) scroll.scrollTop = 0;
	}
	function switchView(next: string | null) {
		if (next !== "list" && next !== "grid") return;
		setView(next);
		showFirstResult();
		try {
			localStorage.setItem(UI_STORAGE_KEYS.generationPresetViewMode, next);
		} catch {
			// The view can still be changed if browser storage is unavailable.
		}
	}
	const [filter, setFilter] = createSignal("");
	const [search, setSearch] = createSignal("");
	const [character, setCharacter] = createSignal("");
	const [editing, setEditing] = createSignal<{
		id?: string;
		data: GenerationPresetData;
	}>();
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal("");

	const characterNames = createMemo(
		() => new Map(characters().map((c) => [c.id, c.name])),
	);
	const characterName = (p: GenerationPreset) =>
		p.characterId && characterNames().get(p.characterId);
	const filtered = createMemo(() => {
		const terms = search().trim().toLowerCase().split(/\s+/).filter(Boolean);
		return items().filter((p) => {
			if (filter() && p.kind !== filter()) return false;
			if (character() && p.characterId !== character()) return false;
			if (!terms.length) return true;
			const content = [
				p.name,
				characterName(p),
				p.positivePrompt,
				p.negativePrompt,
				...p.models,
				...p.loras.map((l) => l.name),
			]
				.join(" ")
				.toLowerCase();
			return terms.every((term) => content.includes(term));
		});
	});
	function clearFilters() {
		showFirstResult();
		setFilter("");
		setCharacter("");
		setSearch("");
	}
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
				characterId: media
					? kind === "character"
						? media.characters[0]?.id
						: undefined
					: character() || undefined,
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
		try {
			if (
				localStorage.getItem(UI_STORAGE_KEYS.generationPresetViewMode) ===
				"list"
			)
				setView("list");
		} catch {
			// Keep the grid default when browser storage is blocked.
		}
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
		<div
			ref={(node) => {
				collection = node;
			}}
			class="@container/presets min-w-0 text-sm"
		>
			<div class="flex flex-wrap items-center gap-2 pb-3 @lg/presets:gap-3">
				<div class="mr-auto flex flex-col gap-x-3 @lg/presets:flex-row @lg/presets:items-center">
					<h2 class="font-semibold text-base">{t("generation.presets")}</h2>
					<output class="text-xs tabular-nums text-muted-foreground">
						{busy()
							? t("status.loading")
							: t("generation.resultCount", {
									count: String(filtered().length),
									total: String(items().length),
								})}
					</output>
				</div>
				<CollectionViewSwitch value={view()} onChange={switchView} />
				<Button
					disabled={busy()}
					onClick={() =>
						start(kinds.find((k) => k === filter()) ?? "character")
					}
				>
					<Plus />{" "}
					<span class="@max-[21rem]/presets:sr-only">
						{t("generation.new")}
					</span>
				</Button>
			</div>
			<Show when={!editing()}>{warning()}</Show>
			<fieldset disabled={busy()} class="min-w-0">
				<search class="top-0 z-10 mb-3 grid min-w-0 gap-2 border-b bg-background pt-1 pb-3 @min-[18rem]/presets:sticky">
					<div class="grid min-w-0 grid-cols-2 gap-1 @2xs/presets:grid-cols-3 @xl/presets:flex @xl/presets:flex-wrap">
						{(["", ...kinds] as const).map((kind) => (
							<Button
								size="sm"
								class="min-w-0 whitespace-normal"
								variant={filter() === kind ? "secondary" : "ghost"}
								aria-pressed={filter() === kind}
								onClick={() => {
									setFilter(kind);
									showFirstResult();
								}}
							>
								<span class="text-balance">
									{kind ? kindLabel(kind) : t("generation.all")}
								</span>
							</Button>
						))}
					</div>
					<div class="flex min-w-0 flex-wrap items-center gap-2">
						<label class="min-w-0 flex-1">
							<span class="sr-only">{t("actions.search")}</span>
							<Input
								type="search"
								placeholder={t(
									mobile() ? "actions.search" : "generation.searchHint",
								)}
								aria-description={t("generation.searchHint")}
								value={search()}
								onInput={(e) => {
									setSearch(e.currentTarget.value);
									showFirstResult();
								}}
							/>
						</label>
						<div class="w-1/2 min-w-0 @max-2xs/presets:w-full @lg/presets:w-2/5">
							<EntityPicker
								hideLabel
								label={t("labels.character")}
								items={characters()}
								value={character()}
								placeholder={t(
									mobile() ? "labels.character" : "generation.allCharacters",
								)}
								onChange={(id) => {
									setCharacter(id);
									showFirstResult();
								}}
							/>
						</div>
						<Show when={filter() || character() || search()}>
							<Button
								variant="outline"
								size="sm"
								class="max-w-full @max-xl/presets:w-full"
								onClick={clearFilters}
							>
								{t("generation.clearFilters")}
							</Button>
						</Show>
					</div>
				</search>
				<Show when={!busy() && !error() && !filtered().length}>
					<p class="rounded-lg border border-dashed p-6 text-center text-muted-foreground">
						{items().length
							? t("generation.empty")
							: t("generation.firstPreset")}
					</p>
				</Show>
				<div
					data-preset-view={view()}
					class={
						view() === "grid"
							? "grid min-w-0 grid-cols-1 gap-3 @2xs/presets:grid-cols-2 @xl/presets:grid-cols-3 @3xl/presets:grid-cols-4 @5xl/presets:grid-cols-5 @7xl/presets:grid-cols-6"
							: "min-w-0 divide-y rounded-lg border empty:hidden"
					}
				>
					<For each={filtered()}>
						{(p) => (
							<GenerationPresetItem
								preset={p}
								grid={view() === "grid"}
								character={characterName(p)}
								onEdit={() => setEditing({ id: p.id, data: p })}
								onCopy={() =>
									void run(() =>
										api.duplicate({
											id: p.id,
											name: t("generation.copyName", { name: p.name }),
										}),
									)
								}
								onDelete={() => {
									if (window.confirm(t("generation.confirm", { name: p.name })))
										void run(() => api.delete({ id: p.id }));
								}}
							/>
						)}
					</For>
				</div>
			</fieldset>
			<Show when={editing()} keyed>
				{(draft) => (
					<PresetEditor
						title={
							draft.id
								? t("generation.editPreset")
								: t("generation.registerPreset")
						}
						data={draft.data}
						characters={characters()}
						image={props.image}
						onClose={() => setEditing(undefined)}
						busy={busy()}
						error={error()}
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
		</div>
	);
}
function PresetEditor(props: {
	title: string;
	error: string;
	data: GenerationPresetData;
	characters: Character[];
	image?: Ref;
	onClose: () => void;
	busy: boolean;
	save: (data: GenerationPresetData) => void;
}) {
	// The keyed draft owns these initial values until the editor is closed.
	const formId = createUniqueId();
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
	let form: HTMLFormElement | undefined;
	let initial: GenerationPresetData | undefined;
	onSettled(() => {
		if (form) initial = readForm(form);
	});
	function save() {
		if (!form || props.busy) return;
		const values = readForm(form);
		if (values) props.save(values);
	}
	function readForm(form: HTMLFormElement): GenerationPresetData | undefined {
		const values = new FormData(form);
		const text = (value: FormDataEntryValue | null) =>
			typeof value === "string" ? value.trim() : "";
		const read = (key: string) => text(values.get(key));
		const kind = kinds.find((k) => k === read("kind"));
		if (!kind) return;
		return {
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
		};
	}
	return (
		<EntityEditorDialog
			open
			size="picker"
			title={props.title}
			description={t("generation.description")}
			discardTitle={t("dialogs.discardUnsavedChanges")}
			discardDescription={t("dialogs.theChangesInThisFormHaveNotBeenSaved")}
			dirty={!!form && !!initial && !deepEqual(initial, readForm(form))}
			busy={props.busy}
			error={props.error}
			formId={formId}
			submitLabel={props.busy ? t("status.saving") : t("actions.save")}
			onSubmit={save}
			onClose={props.onClose}
		>
			{() => (
				<form
					id={formId}
					class="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain border-t text-sm md:grid md:grid-cols-9 md:grid-rows-1"
					ref={(el) => {
						form = el;
					}}
					onSubmit={(e) => {
						e.preventDefault();
						save();
					}}
				>
					<div class="flex min-w-0 shrink-0 flex-col border-b p-4 md:col-span-4 md:min-h-0 md:border-r md:border-b-0 md:p-5">
						<EntityChoice
							panel
							label={t("labels.character")}
							items={props.characters}
							placeholder={t("relationsEditor.characterSearchHint")}
							value={character() ?? ""}
							onChange={setCharacter}
							disabled={props.busy}
						/>
					</div>
					<fieldset
						disabled={props.busy}
						class="grid min-w-0 shrink-0 content-start gap-4 p-4 md:col-span-5 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:p-5 [&_label]:min-w-0 [&_input]:font-normal"
					>
						<div class="grid min-w-0 gap-3 sm:grid-cols-3">
							<label class="grid gap-1.5 font-medium sm:col-span-2">
								{t("generation.name")}
								<Input name="name" required defaultValue={data.name} />
							</label>
							<label class="grid gap-1.5 font-medium">
								{t("generation.kind")}
								<select class={field + " h-11 sm:h-9"} name="kind">
									<For each={kinds}>
										{(kind) => (
											<option value={kind} defaultSelected={kind === data.kind}>
												{kindLabel(kind)}
											</option>
										)}
									</For>
								</select>
							</label>
						</div>

						<For each={images}>
							{(image, index) => (
								<fieldset class="flex min-w-0 items-center gap-3 rounded-md border p-2">
									<legend class="sr-only">
										{t("generation.imageNumber", {
											number: String(index() + 1),
										})}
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
						<label class="grid gap-1.5 font-medium">
							{t("generation.positive")}
							<textarea
								class={field + " resize-y font-normal"}
								rows={5}
								name="positive"
								defaultValue={data.positivePrompt}
							/>
						</label>
						<label class="grid gap-1.5 font-medium">
							{t("generation.negative")}
							<textarea
								class={field + " resize-y font-normal"}
								name="negative"
								rows={3}
								defaultValue={data.negativePrompt}
							/>
						</label>
						<label class="grid gap-1.5 font-medium">
							{t("generation.models")}
							<Input name="models" defaultValue={data.models.join(", ")} />
						</label>
						<For each={loras()}>
							{(lora) => (
								<div class="flex flex-wrap items-end gap-2">
									<label class="min-w-32 flex-1">
										{t("generation.lora")}
										<Input required name="lora" defaultValue={lora.name} />
									</label>
									<label class="w-24">
										{t("generation.strength")}
										<Input
											required
											type="number"
											step="any"
											name="strength"
											defaultValue={lora.strength}
										/>
									</label>
									<label class="w-24">
										{t("generation.clip")}
										<Input
											type="number"
											step="any"
											name="clip"
											defaultValue={lora.clipStrength}
										/>
									</label>
									<Button
										type="button"
										variant="ghost"
										onClick={() => {
											setLoras((list) => list.filter((v) => v !== lora));
										}}
									>
										{t("generation.removeLora")}
									</Button>
								</div>
							)}
						</For>
						<Button
							type="button"
							variant="outline"
							onClick={() => {
								setLoras((list) => [...list, { name: "", strength: 1 }]);
							}}
						>
							{t("generation.addLora")}
						</Button>
					</fieldset>
				</form>
			)}
		</EntityEditorDialog>
	);
}
