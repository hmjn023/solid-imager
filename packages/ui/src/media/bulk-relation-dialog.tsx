import type { EntityOption } from "../entities/entity-options";
import { t } from "@solid-imager/i18n";
import ListChecks from "@lucide/solid/icons/list-checks";
import ListX from "@lucide/solid/icons/list-x";

import { useQuery, useQueryClient } from "@tanstack/solid-query";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	Show,
	onCleanup,
} from "solid-js";
import { Button } from "../primitives/button";
import { EntityEditorDialog } from "../entities/entity-editor-dialog";
import { EntityChecklist } from "../entities/entity-checklist";
import {
	EntityAssignment,
	SelectedRelationItems,
} from "./selected-relation-items";
import { toast } from "../primitives/toast";
import {
	tagsQueryKeys,
	charactersQueryKeys,
	ipsQueryKeys,
	projectsQueryKeys,
	searchQueryKeys,
	sourceMediaQueryKeys,
	mediaDetailsQueryKeys,
} from "../query-options";
import { readQueryData } from "../shared/query-state";

import { useMediaRuntime } from "./media-runtime-context";
import {
	updateMediaRelations,
	linkedTargets,
	removalUpdates,
	type MediaSources,
	type LinkedTarget,
	type RelationSelection,
	type RelationTarget,
	type RelationUpdate,
} from "./bulk-relations";

const KINDS = ["characters", "ips", "projects", "tags"] as const;
const label = (kind: RelationTarget["kind"]) =>
	kind === "tags" ? t("pixivArtworkDetail.tags") : t(`labels.${kind}`);

type Choice = RelationTarget | LinkedTarget;
function TargetPicker(props: {
	sources: MediaSources;
	unlink: boolean;
	ids: string[];
	selected: Choice[];
	toggle: (target: Choice) => void;
}) {
	const { queries, client } = useMediaRuntime();
	const characters = useQuery(queries.allCharactersQueryOptions);
	const ips = useQuery(queries.allIpsQueryOptions);
	const projects = useQuery(queries.allProjectsQueryOptions);
	const [kind, setKind] = createSignal<RelationTarget["kind"]>("characters");
	const [filter, setFilter] = createSignal("");

	const tags = useQuery(() => ({
		...queries.tagsQueryOptions(),
		enabled: kind() === "tags" && !props.unlink,
	}));
	const linked = useQuery(() => {
		const category = kind();
		const ids = props.ids;
		return {
			queryKey: ["linked-media", category, ids],
			enabled: props.unlink,
			gcTime: 0,
			retry: false,
			refetchOnWindowFocus: false,
			queryFn: ({ signal }) =>
				linkedTargets(client, category, ids, signal, props.sources),
		};
	});
	const query = () =>
		props.unlink ? linked : { characters, ips, projects, tags }[kind()];
	const items = createMemo<(EntityOption | LinkedTarget)[]>(() => {
		const rows = props.unlink
			? readQueryData(linked)
			: kind() === "tags"
				? readQueryData(tags)
				: kind() === "characters"
					? readQueryData(characters)
					: kind() === "ips"
						? readQueryData(ips)
						: readQueryData(projects);
		return rows ?? [];
	});
	const canCreateTag = () =>
		kind() === "tags" &&
		!props.unlink &&
		tags.isSuccess &&
		filter().trim().length > 0 &&
		!items().some((item) => item.name === filter().trim()) &&
		!props.selected.some(
			(target) => target.kind === "tags" && target.name === filter().trim(),
		);
	const chipKey = (target: Choice) => target.kind + ":" + target.id;
	return (
		<>
			<div class="flex shrink-0 flex-wrap gap-1 px-3 sm:px-5">
				<For each={KINDS}>
					{(key) => (
						<Button
							size="sm"
							variant={kind() === key ? "secondary" : "ghost"}
							aria-pressed={kind() === key}
							onClick={() => {
								setKind(key);
								setFilter("");
							}}
						>
							{label(key)}
						</Button>
					)}
				</For>
			</div>
			<EntityAssignment
				selection={
					<SelectedRelationItems
						items={props.selected.map((target) => ({
							id: chipKey(target),
							name: target.name,
							category: label(target.kind),
							ips: target.ips,
						}))}
						onRemove={(key) => {
							const target = props.selected.find(
								(item) => chipKey(item) === key,
							);
							if (target) props.toggle(target);
						}}
					/>
				}
			>
				<EntityChecklist
					items={items()}
					label={t("relations.filter")}
					placeholder={
						kind() === "characters"
							? t("relationsEditor.characterSearchHint")
							: t("relationsEditor.nameSearchHint")
					}
					query={filter()}
					onQuery={setFilter}
					retry={query().isError ? () => void query().refetch() : undefined}
					createLabel={
						canCreateTag()
							? t("mediaTagEditor.createTag", { name: filter().trim() })
							: undefined
					}
					onCreate={() => {
						const name = filter().trim();
						props.toggle({ kind: "tags", id: "new:" + name, name });
						setFilter("");
					}}
					empty={
						query().isPending
							? t("status.loading")
							: t(props.unlink ? "relations.noLinks" : "relations.empty")
					}
					checked={(item) =>
						props.selected.some(
							(target) => target.kind === kind() && target.id === item.id,
						)
					}
					toggle={(item) =>
						props.toggle(
							"mediaIds" in item
								? item
								: {
										kind: kind(),
										id: item.id,
										name: item.name,
										ips: item.ips,
									},
						)
					}
					extra={(item) =>
						"mediaIds" in item
							? t("relations.linkedCount", {
									count: String(item.mediaIds.size),
								})
							: undefined
					}
				/>
			</EntityAssignment>
		</>
	);
}

function useRelationSave(
	plan: () => RelationUpdate[],
	sources: () => MediaSources,
	unlink: () => boolean,
	onSuccess: () => void,
	managerTarget?: () => RelationSelection,
) {
	const runtime = useMediaRuntime();
	const cache = useQueryClient();
	const controller = new AbortController();
	let affectedCount = 0;
	onCleanup(() => {
		controller.abort();
	});
	const [progress, setProgress] = createSignal<number>();
	const [failed, setFailed] = createSignal<RelationUpdate[]>([]);
	const busy = () => progress() !== undefined;
	const save = async () => {
		if (busy()) return;
		const planned = plan();
		let updates = failed().length ? failed() : planned;
		if (!updates.length) return;
		setProgress(0);
		const target = managerTarget?.();
		// Search filters use names and can also match regions. Only unlink direct ID matches.
		if (target?.unlink && !failed().length) {
			try {
				const linked = await linkedTargets(
					runtime.client,
					target.kind,
					planned.map((update) => update.mediaId),
					controller.signal,
					sources(),
				);
				if (controller.signal.aborted) return;
				const match = linked.find((item) => item.id === target.id);
				updates = updates.filter((update) =>
					match?.mediaIds.has(update.mediaId),
				);
				if (!updates.length) {
					setProgress(undefined);
					toast.error(t("relations.noLinks"));
					return;
				}
			} catch {
				setProgress(undefined);
				if (!controller.signal.aborted) toast.error(t("relations.loadFailed"));
				return;
			}
		}
		if (!failed().length) affectedCount = updates.length;
		const pending = await updateMediaRelations(
			runtime.client,
			updates,
			setProgress,
			unlink() ? "removeFromMedia" : "addToMedia",
			sources(),
		);
		setFailed(pending);
		setProgress(undefined);
		if (updates.some((update) => update.targets.some((t) => t.kind === "tags")))
			void cache.invalidateQueries({ queryKey: tagsQueryKeys.all() });
		for (const queryKey of [
			charactersQueryKeys.all(),
			ipsQueryKeys.all(),
			projectsQueryKeys.all(),
			mediaDetailsQueryKeys.all(),
			sourceMediaQueryKeys.all(),
		])
			void cache.invalidateQueries({ queryKey });
		// The manager flow leaves search on success. Refresh it on the next visit.
		void cache.invalidateQueries({
			queryKey: searchQueryKeys.all(),
			refetchType: target && !pending.length ? "none" : "active",
		});
		for (const { mediaId, targets } of updates)
			if (targets.some((t) => t.kind === "projects"))
				void cache.invalidateQueries({
					queryKey: projectsQueryKeys.forMedia(mediaId),
				});
		if (pending.length) return;
		toast.success(
			t(unlink() ? "relations.unlinked" : "relations.done", {
				count: String(affectedCount),
			}),
		);
		if (!controller.signal.aborted) onSuccess();
	};

	const locked = () => busy() || failed().length > 0;
	const error = () =>
		failed().length && !busy()
			? t(unlink() ? "relations.unlinkFailed" : "relations.failed", {
					count: String(failed().length),
				})
			: undefined;
	const submit = () =>
		busy()
			? t(unlink() ? "relations.unlinking" : "relations.saving", {
					done: String(progress()),
					total: String(failed().length || plan().length),
				})
			: failed().length
				? t("actions.retry")
				: t(unlink() ? "relations.unlinkApply" : "relations.apply", {
						count: String(plan().length),
					});
	return { busy, locked, error, submit, save };
}

export function BulkRelationDialog(props: {
	mediaIds: string[];
	sources: MediaSources;
	onClose: () => void;
	onSuccess?: () => void;
}) {
	const [targets, setTargets] = createSignal<Choice[]>([]);
	const [unlink, setUnlink] = createSignal(false);
	const plan = createMemo(() =>
		unlink()
			? removalUpdates(
					props.mediaIds,
					targets().filter((item): item is LinkedTarget => "mediaIds" in item),
				)
			: props.mediaIds.map((mediaId) => ({ mediaId, targets: targets() })),
	);
	function changeMode(next: boolean) {
		if (unlink() === next) return;
		setTargets([]);
		setUnlink(next);
	}
	const { busy, locked, error, submit, save } = useRelationSave(
		plan,
		() => props.sources,
		unlink,
		() => {
			props.onClose();
			props.onSuccess?.();
		},
	);
	const toggle = (target: Choice) =>
		setTargets((previous) => {
			const remaining = previous.filter(
				(t) => t.kind !== target.kind || t.id !== target.id,
			);
			return remaining.length === previous.length
				? [...previous, target]
				: remaining;
		});

	return (
		<EntityEditorDialog
			open
			showDescription
			title={t(unlink() ? "relations.unlinkTitle" : "relations.title", {
				count: String(props.mediaIds.length),
			})}
			description={t(unlink() ? "relations.unlinkHint" : "relations.hint")}
			discardDescription={t(
				"relationsEditor.yourRelationChangesHaveNotBeenSaved",
			)}
			dirty={targets().length > 0 && !error()}
			busy={busy()}
			disabled={!plan().length || !targets().length}
			error={error()}
			submitLabel={submit()}
			cancelLabel={error() ? t("actions.close") : t("actions.cancel")}
			destructive={unlink()}
			onSubmit={() => void save()}
			onClose={props.onClose}
		>
			{() => (
				<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
					<fieldset class="flex h-full min-w-0 flex-col" disabled={locked()}>
						<div class="mx-3 mb-2 grid shrink-0 grid-cols-2 gap-1 rounded-md bg-muted p-1 sm:mx-5">
							<Button
								size="sm"
								variant={unlink() ? "ghost" : "outline"}
								aria-pressed={!unlink()}
								onClick={() => changeMode(false)}
							>
								{t("actions.add")}
							</Button>
							<Button
								size="sm"
								variant={unlink() ? "outline" : "ghost"}
								aria-pressed={unlink()}
								onClick={() => changeMode(true)}
							>
								{t("relations.unlink")}
							</Button>
						</div>
						<TargetPicker
							sources={props.sources}
							ids={props.mediaIds}
							unlink={unlink()}
							selected={targets()}
							toggle={toggle}
						/>
					</fieldset>
				</div>
			)}
		</EntityEditorDialog>
	);
}

export function RelationSelectionBar(props: {
	target: RelationSelection;
	sources: MediaSources;
	ids: ReadonlySet<string>;
	visibleCount: number;
	allSelected: boolean;
	onSelectAll: () => void;
	onClear: () => void;
	onReturn: () => void;
	onLock: (locked: boolean) => void;
}) {
	const { busy, locked, error, submit, save } = useRelationSave(
		createMemo(() =>
			[...props.ids].map((mediaId) => ({ mediaId, targets: [props.target] })),
		),
		() => props.sources,
		() => Boolean(props.target.unlink),
		props.onReturn,
		() => props.target,
	);
	createEffect(locked, (value) => {
		props.onLock(value);
	});
	return (
		<section
			aria-label={t("relations.open")}
			class="shrink-0 border-t bg-card px-3 py-2"
		>
			<Show when={error()}>
				<p role="alert" class="mb-2 text-sm text-destructive">
					{error()}
				</p>
			</Show>
			<div class="flex min-w-0 flex-wrap items-center gap-2">
				<div class="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:flex-1">
					<span class="shrink-0 rounded bg-muted px-2 py-1 text-xs">
						{label(props.target.kind)}
					</span>
					<strong class="truncate text-sm" title={props.target.name}>
						{props.target.name}
					</strong>
					<output class="ml-auto shrink-0 text-sm">
						{t("searchScreen.valueSelected", {
							value0: String(props.ids.size),
						})}
					</output>
				</div>
				<Button
					size="sm"
					variant="outline"
					disabled={locked() || !props.visibleCount || props.allSelected}
					title={t("searchScreen.selectAllLoadedItems")}
					onClick={props.onSelectAll}
				>
					<ListChecks class="size-4 sm:hidden" aria-hidden="true" />
					<span class="sr-only sm:not-sr-only">
						{t("searchScreen.selectAllLoadedItems")}
					</span>
				</Button>
				<Button
					size="sm"
					variant="ghost"
					disabled={locked() || !props.ids.size}
					title={t("actions.clearSelection")}
					onClick={props.onClear}
				>
					<ListX class="size-4 sm:hidden" aria-hidden="true" />
					<span class="sr-only sm:not-sr-only">
						{t("actions.clearSelection")}
					</span>
				</Button>
				<Button
					size="sm"
					variant="outline"
					class="ml-auto sm:ml-0"
					disabled={busy()}
					onClick={props.onReturn}
				>
					{error() ? t("actions.close") : t("actions.cancel")}
				</Button>
				<Button
					size="sm"
					variant={props.target.unlink ? "destructive" : "default"}
					disabled={busy() || !props.ids.size}
					onClick={() => void save()}
				>
					{busy() || error() || props.target.unlink
						? submit()
						: t("relations.addSelected", { count: String(props.ids.size) })}
				</Button>
			</div>
		</section>
	);
}
