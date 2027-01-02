import Folder from "@lucide/solid/icons/folder";
import Layers from "@lucide/solid/icons/layers";
import Users from "@lucide/solid/icons/users";
import ListFilter from "@lucide/solid/icons/list-filter";
import { sameEntityName } from "../entities/entity-options";
import { getErrorMessage } from "@solid-imager/core/utils";
import { t } from "@solid-imager/i18n";
import {
	createEffect,
	createUniqueId,
	createMemo,
	createSignal,
	For,
	Show,
} from "solid-js";
import { Button } from "../primitives/button";
import { EntityChecklist } from "../entities/entity-checklist";
import { DialogTrigger } from "../primitives/dialog";
import { EntityEditorDialog } from "../entities/entity-editor-dialog";
import {
	EntityAssignment,
	SelectedRelationItems,
} from "./selected-relation-items";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../primitives/tabs";

const RELATION_GROUPS = ["projects", "ips", "characters"] as const;
const GROUP_ICONS = { projects: Folder, ips: Layers, characters: Users };
type RelationGroup = (typeof RELATION_GROUPS)[number];
type NamedItem = { id: string; name: string };
type Item = NamedItem & { ips?: NamedItem[] };
type Group = {
	title: string;
	items: Item[];
	available: Item[];
	add: (id: string) => void | Promise<void>;
	remove: (id: string) => void | Promise<void>;
	create: (name: string) => Promise<{ id: string }>;
};
type Draft = { ids: string[]; names: string[]; query: string };
type Props = {
	groups: Record<RelationGroup, Group>;
	onUpdate?: () => void;
	onDirtyChange?: (dirty: boolean) => void;
	disabled?: boolean;
};

function groupDraft(group: Group): Draft {
	return { ids: group.items.map((item) => item.id), names: [], query: "" };
}

function RelationGroupPanel(props: {
	group: Group;
	createdItems: Item[];
	draft: Draft;
	characters: boolean;
	selectedIps: string[];
	saving: boolean;
	onQuery: (query: string) => void;
	onToggle: (id: string, checked: boolean) => void;
	onStageName: (name: string) => void;
	onRemoveName: (name: string) => void;
	searchRef: (input: HTMLInputElement) => void;
}) {
	// Track membership separately from the fields of individual store rows.
	const available = createMemo(() => [
		...props.group.items,
		...props.group.available,
		...props.createdItems,
	]);
	const byId = createMemo(
		() => new Map(available().map((item) => [item.id, item])),
	);
	const items = createMemo(() => Array.from(byId().values()));
	const selectedIds = createMemo(() => new Set(props.draft.ids));
	const selected = createMemo(() =>
		props.draft.ids.flatMap((id) => byId().get(id) ?? []),
	);
	const searchName = () => props.draft.query.trim();

	const canStageName = () =>
		searchName() &&
		!items().some((item) => sameEntityName(item.name, searchName())) &&
		!props.draft.names.some((name) => sameEntityName(name, searchName()));

	const [filterIps, setFilterIps] = createSignal(false);
	const narrowed = () =>
		props.characters && filterIps() && props.selectedIps.length > 0;
	const ipIds = createMemo(() => new Set(props.selectedIps));
	return (
		<EntityAssignment
			selection={
				<SelectedRelationItems
					items={selected()}
					staged={{ names: props.draft.names, onRemove: props.onRemoveName }}
					disabled={props.saving}
					onRemove={(id) => props.onToggle(id, false)}
				/>
			}
		>
			<EntityChecklist
				items={items()}
				include={(item) =>
					!narrowed() || !!item.ips?.some((ip) => ipIds().has(ip.id))
				}
				toolbar={
					<Show when={props.characters}>
						<Button
							type="button"
							variant={narrowed() ? "secondary" : "outline"}
							size="sm"
							class="min-h-11 sm:min-h-10 aria-pressed:bg-accent aria-pressed:text-accent-foreground"
							aria-pressed={narrowed()}
							disabled={props.saving || !props.selectedIps.length}
							onClick={() => setFilterIps(!narrowed())}
						>
							<ListFilter size={16} aria-hidden="true" />
							{t("relationsEditor.selectedIpsOnly")}
						</Button>
					</Show>
				}
				label={t("relationsEditor.searchValue", {
					value0: props.group.title,
				})}
				placeholder={t(
					props.characters
						? "relationsEditor.characterSearchHint"
						: "relationsEditor.nameSearchHint",
				)}
				query={props.draft.query}
				onQuery={props.onQuery}
				searchRef={props.searchRef}
				disabled={props.saving}
				createLabel={
					!narrowed() && canStageName()
						? t("relationsEditor.createValue", { value0: searchName() })
						: undefined
				}
				onCreate={() => props.onStageName(searchName())}
				checked={(item) => selectedIds().has(item.id)}
				toggle={(item, checked) => props.onToggle(item.id, checked)}
				empty={t(
					searchName() || narrowed()
						? "relationsEditor.noMatches"
						: "relationsEditor.noCandidates",
				)}
			/>

			<Show when={props.characters}>
				<p class="text-xs text-muted-foreground in-data-[editor-viewport]:sr-only">
					{t("relationsEditor.characterIpHint")}
				</p>
			</Show>
		</EntityAssignment>
	);
}

export function RelationsEditor(props: Props) {
	const [open, setOpen] = createSignal(false);
	const [saving, setSaving] = createSignal(false);
	const [saveError, setSaveError] = createSignal<string | null>(null);
	const [active, setActive] = createSignal<RelationGroup>("ips");
	const readDraft = () => ({
		projects: groupDraft(props.groups.projects),
		ips: groupDraft(props.groups.ips),
		characters: groupDraft(props.groups.characters),
	});
	const emptyDraft: Record<RelationGroup, Draft> = {
		projects: { ids: [], names: [], query: "" },
		ips: { ids: [], names: [], query: "" },
		characters: { ids: [], names: [], query: "" },
	};
	const [baseline, setBaseline] = createSignal(emptyDraft);
	const [drafts, setDrafts] = createSignal(emptyDraft);
	const [createdItems, setCreatedItems] = createSignal<
		Record<RelationGroup, Item[]>
	>({
		projects: [],
		ips: [],
		characters: [],
	});
	let initialSearch: HTMLInputElement | undefined;
	const updateDraft = (key: RelationGroup, update: (draft: Draft) => Draft) =>
		setDrafts((previous) => ({ ...previous, [key]: update(previous[key]) }));
	const changesId = createUniqueId();
	const changes = createMemo(() => {
		let added = 0;
		let removed = 0;
		for (const key of RELATION_GROUPS) {
			const before = new Set(baseline()[key].ids);
			const after = new Set(drafts()[key].ids);
			added += drafts()[key].names.length;
			for (const id of after) if (!before.has(id)) added++;
			for (const id of before) if (!after.has(id)) removed++;
		}
		return { added, removed };
	});
	const dirty = () => changes().added + changes().removed > 0;
	createEffect(
		() => ({
			onDirtyChange: props.onDirtyChange,
			dirty: open() && (dirty() || saving()),
		}),
		({ onDirtyChange, dirty }) => {
			onDirtyChange?.(dirty);
		},
	);
	const begin = () => {
		const initial = readDraft();
		setBaseline(initial);
		setDrafts(initial);
		setCreatedItems({ projects: [], ips: [], characters: [] });
		setSaveError(null);
		setActive("ips");
		setOpen(true);
	};
	const toggle = (key: RelationGroup, id: string, checked: boolean) => {
		if (saving()) return;
		setDrafts((previous) => {
			const group = previous[key];
			const ids = checked
				? [...new Set([...group.ids, id])]
				: group.ids.filter((value) => value !== id);
			const next = { ...previous, [key]: { ...group, ids } };
			if (key === "characters" && checked) {
				const ips =
					props.groups.characters.available.find((item) => item.id === id)
						?.ips ?? [];
				next.ips = {
					...next.ips,
					ids: [...new Set([...next.ips.ids, ...ips.map((ip) => ip.id)])],
				};
			}
			return next;
		});
	};
	const save = async () => {
		if (saving() || !dirty()) return;
		setSaveError(null);
		setSaving(true);
		let anySucceeded = false;
		const commitBaselineId = (
			key: RelationGroup,
			update: (ids: string[]) => string[],
		) => {
			setBaseline((previous) => ({
				...previous,
				[key]: { ...previous[key], ids: update(previous[key].ids) },
			}));
		};
		try {
			for (const key of RELATION_GROUPS) {
				const group = props.groups[key];
				const baselineIds = baseline()[key].ids;
				const draft = drafts()[key];
				const toRemove = baselineIds.filter((id) => !draft.ids.includes(id));
				const toAdd = draft.ids.filter((id) => !baselineIds.includes(id));
				const namesToCreate = [...draft.names];
				for (const id of toRemove) {
					await group.remove(id);
					anySucceeded = true;
					commitBaselineId(key, (ids) => ids.filter((value) => value !== id));
				}
				for (const id of toAdd) {
					await group.add(id);
					anySucceeded = true;
					commitBaselineId(key, (ids) => [...new Set([...ids, id])]);
				}
				for (const name of namesToCreate) {
					const item = await group.create(name);
					anySucceeded = true;
					setCreatedItems((previous) => ({
						...previous,
						[key]: [...previous[key], { id: item.id, name }],
					}));
					setDrafts((previous) => ({
						...previous,
						[key]: {
							...previous[key],
							ids: [...new Set([...previous[key].ids, item.id])],
							names: previous[key].names.filter((value) => value !== name),
						},
					}));
					await group.add(item.id);
					commitBaselineId(key, (ids) => [...new Set([...ids, item.id])]);
				}
			}
			props.onUpdate?.();
			setOpen(false);
		} catch (error) {
			if (anySucceeded) {
				props.onUpdate?.();
			}
			setSaveError(
				t("relationsEditor.partialSaveRetryHint", {
					value0: String(getErrorMessage(error)),
				}),
			);
		} finally {
			setSaving(false);
		}
	};
	return (
		<EntityEditorDialog
			open={open()}
			onClose={() => setOpen(false)}
			title={t("relationsEditor.editRelations")}
			description={t("relationsEditor.editHelp")}
			discardDescription={t(
				"relationsEditor.yourRelationChangesHaveNotBeenSaved",
			)}
			error={saveError()}
			hint={
				dirty()
					? {
							id: changesId,
							text: t("relationsEditor.changes", {
								added: String(changes().added),
								removed: String(changes().removed),
							}),
						}
					: undefined
			}
			submitLabel={saving() ? t("status.saving") : t("actions.saveChanges")}
			trigger={
				<DialogTrigger
					as={Button}
					size="sm"
					variant="outline"
					disabled={props.disabled}
				>
					{t("actions.edit")}
				</DialogTrigger>
			}
			onOpen={begin}
			dirty={dirty()}
			disabled={!dirty()}
			busy={saving()}
			onSubmit={() => void save()}
			onOpenAutoFocus={(event) => {
				if (
					initialSearch?.isConnected &&
					!window.matchMedia("(pointer: coarse)").matches
				) {
					event.preventDefault();
					initialSearch.focus({ preventScroll: true });
				}
			}}
		>
			{() => (
				<Tabs
					variant="underline"
					class="flex min-h-0 flex-1 flex-col"
					value={active()}
					onChange={setActive}
				>
					<div class="shrink-0">
						<TabsList
							aria-label={t("mediaSidebar.relations")}
							class="grid w-full grid-cols-3 gap-1 px-2 sm:px-5"
						>
							<For each={RELATION_GROUPS}>
								{(key) => {
									const Icon = GROUP_ICONS[key];
									return (
										<TabsTrigger
											value={key}
											class="min-h-11 min-w-0 flex-col gap-1 whitespace-normal px-0.5 text-xs sm:flex-row sm:gap-2 sm:text-sm"
										>
											<Icon class="hidden size-4 sm:block" aria-hidden="true" />
											{props.groups[key].title}
											<span class="rounded-full bg-muted px-2 text-xs tabular-nums in-data-[selected]:bg-accent">
												{drafts()[key].ids.length + drafts()[key].names.length}
											</span>
										</TabsTrigger>
									);
								}}
							</For>
						</TabsList>
					</div>
					<For each={RELATION_GROUPS}>
						{(key) => (
							<TabsContent
								value={key}
								class="mt-0 min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain [&:not([hidden])]:flex"
							>
								<RelationGroupPanel
									group={props.groups[key]}
									createdItems={createdItems()[key]}
									draft={drafts()[key]}
									characters={key === "characters"}
									selectedIps={drafts().ips.ids}
									saving={saving()}
									onQuery={(query) =>
										updateDraft(key, (draft) => ({ ...draft, query }))
									}
									onToggle={(id, checked) => toggle(key, id, checked)}
									onStageName={(name) =>
										updateDraft(key, (draft) => ({
											...draft,
											names: [...draft.names, name],
											query: "",
										}))
									}
									onRemoveName={(name) =>
										updateDraft(key, (draft) => ({
											...draft,
											names: draft.names.filter((value) => value !== name),
										}))
									}
									searchRef={(input) => {
										if (key === "ips") initialSearch = input;
									}}
								/>
							</TabsContent>
						)}
					</For>
				</Tabs>
			)}
		</EntityEditorDialog>
	);
}
