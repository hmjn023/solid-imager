import type { MediaSearchRequest } from "@solid-imager/core/media";
import { t } from "@solid-imager/i18n";
import Check from "@lucide/solid/icons/check";
import X from "@lucide/solid/icons/x";
import { useQuery, useQueryClient } from "@tanstack/solid-query";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Button } from "../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../primitives/dialog";
import { Input } from "../primitives/input";
import { toast } from "../primitives/toast";
import {
	charactersQueryKeys,
	ipsQueryKeys,
	projectsQueryKeys,
	searchQueryKeys,
	sourceMediaQueryKeys,
	mediaDetailsQueryKeys,
} from "../query-options";
import { readQueryData } from "../shared/query-state";
import { SourceSelect } from "../screens/manager/source-select";
import { useMediaRuntime } from "./media-runtime-context";
import {
	addMediaRelations,
	type RelationTarget,
	type RelationUpdate,
} from "./bulk-relations";

const KINDS = ["characters", "ips", "projects"] as const;
const label = (kind: RelationTarget["kind"]) => t(`labels.${kind}`);
const PAGE_SIZE = 24;

function TargetPicker(props: {
	selected: RelationTarget[];
	toggle: (target: RelationTarget) => void;
}) {
	const { queries } = useMediaRuntime();
	const characters = useQuery(queries.allCharactersQueryOptions);
	const ips = useQuery(queries.allIpsQueryOptions);
	const projects = useQuery(queries.allProjectsQueryOptions);
	const [kind, setKind] = createSignal<RelationTarget["kind"]>("characters");
	const [filter, setFilter] = createSignal("");
	const query = () => ({ characters, ips, projects })[kind()];
	const items = createMemo(() => {
		const text = filter().trim().toLocaleLowerCase();
		const rows =
			kind() === "characters"
				? readQueryData(characters)
				: kind() === "ips"
					? readQueryData(ips)
					: readQueryData(projects);
		return (rows ?? []).filter((item) =>
			item.name.toLocaleLowerCase().includes(text),
		);
	});
	return (
		<>
			<div class="flex flex-wrap gap-1">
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
			<Input
				type="search"
				aria-label={t("relations.filter")}
				placeholder={t("relations.filter")}
				value={filter()}
				onInput={(e) => setFilter(e.currentTarget.value)}
			/>
			<div class="h-56 overflow-y-auto rounded-md border p-1">
				<Show when={query().isError}>
					<Button variant="outline" onClick={() => void query().refetch()}>
						{t("actions.retry")}
					</Button>
				</Show>
				<Show when={!query().isError && !items().length}>
					<p class="p-3 text-sm text-muted-foreground">
						{query().isPending ? t("status.loading") : t("relations.empty")}
					</p>
				</Show>
				<For each={items()}>
					{(item) => {
						const checked = () =>
							props.selected.some(
								(target) => target.kind === kind() && target.id === item.id,
							);
						return (
							<Button
								variant={checked() ? "secondary" : "ghost"}
								class="w-full justify-start"
								aria-pressed={checked() ? "true" : "false"}
								onClick={() =>
									props.toggle({ kind: kind(), id: item.id, name: item.name })
								}
							>
								<span class="truncate">{item.name}</span>
								<Show when={"ips" in item && item.ips.length > 0}>
									<span class="truncate text-xs text-muted-foreground">
										{"ips" in item && item.ips.map((ip) => ip.name).join(", ")}
									</span>
								</Show>
								<Show when={checked()}>
									<Check class="ml-auto shrink-0" size={16} />
								</Show>
							</Button>
						);
					}}
				</For>
			</div>
			<Show when={props.selected.length}>
				<div class="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
					<For each={props.selected}>
						{(target) => (
							<Button
								size="sm"
								variant="outline"
								class="max-w-full"
								aria-label={t("relations.remove", { name: target.name })}
								onClick={() => props.toggle(target)}
							>
								<span class="truncate">
									{label(target.kind)} · {target.name}
								</span>
								<X size={14} />
							</Button>
						)}
					</For>
				</div>
			</Show>
		</>
	);
}

type Sources = { id?: string; name: string }[];
function MediaPicker(props: {
	sources: Sources;
	selected: ReadonlySet<string>;
	toggle: (id: string) => void;
}) {
	const runtime = useMediaRuntime();
	const [source, setSource] = createSignal<string>();
	const [draft, setDraft] = createSignal("");
	const [term, setTerm] = createSignal("");
	const [offset, setOffset] = createSignal(0);
	const results = useQuery(() => {
		const sourceId = source();
		const value = term();
		const params: MediaSearchRequest = {
			limit: PAGE_SIZE,
			offset: offset(),
			order: "desc",
			condition: value
				? {
						type: "group",
						operator: "and",
						children: [
							{
								type: "criterion",
								target: "fileName",
								operator: "contains",
								value,
							},
						],
					}
				: undefined,
		};
		return {
			queryKey: ["relationMedia", sourceId, params],
			queryFn: ({ signal }) =>
				runtime.client.media.search({ sourceId, params }, { signal }),
			staleTime: 0,
		};
	});
	const data = () => readQueryData(results);
	return (
		<>
			<Show when={props.sources.length > 1}>
				<SourceSelect
					sources={props.sources}
					allowAll
					value={source()}
					onChange={(id) => {
						setSource(id);
						setOffset(0);
					}}
				/>
			</Show>
			<form
				class="flex gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					setTerm(draft().trim());
					setOffset(0);
				}}
			>
				<Input
					type="search"
					aria-label={t("relations.filename")}
					placeholder={t("relations.filename")}
					value={draft()}
					onInput={(e) => setDraft(e.currentTarget.value)}
				/>
				<Button type="submit" variant="outline">
					{t("actions.search")}
				</Button>
			</form>
			<Show when={results.isError}>
				<Button variant="outline" onClick={() => void results.refetch()}>
					{t("actions.retry")}
				</Button>
			</Show>
			<Show when={!results.isError && !data()?.media.length}>
				<p class="text-sm text-muted-foreground">
					{results.isPending ? t("status.loading") : t("relations.empty")}
				</p>
			</Show>
			<div class="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto p-1 sm:grid-cols-4">
				<For each={data()?.media}>
					{(media) => {
						const checked = () => props.selected.has(media.id);
						return (
							<button
								type="button"
								class="relative min-w-0 rounded-md border p-1 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:ring-1 aria-pressed:ring-primary"
								aria-pressed={checked() ? "true" : "false"}
								onClick={() => props.toggle(media.id)}
								title={media.fileName}
							>
								<span class="flex aspect-landscape items-center justify-center overflow-hidden rounded bg-muted">
									<Show
										when={media.mediaType !== "audio"}
										fallback={t("configScreen.media")}
									>
										{runtime.renderThumbnail({
											media,
											alt: "",
											class: "size-full object-contain",
											sizes: "160px",
											loading: "lazy",
										})}
									</Show>
								</span>
								<span class="block truncate text-xs">{media.fileName}</span>
								<Show when={checked()}>
									<Check
										size={20}
										class="absolute right-1 top-1 rounded-full bg-primary p-0.5 text-primary-foreground"
									/>
								</Show>
							</button>
						);
					}}
				</For>
			</div>
			<div class="flex items-center justify-between gap-2">
				<Button
					size="sm"
					variant="outline"
					disabled={!offset()}
					onClick={() => setOffset((n) => n - PAGE_SIZE)}
				>
					{t("actions.previous")}
				</Button>
				<output class="text-sm">
					{t("searchScreen.valueSelected", {
						value0: String(props.selected.size),
					})}
				</output>
				<Button
					size="sm"
					variant="outline"
					disabled={offset() + PAGE_SIZE >= (data()?.total ?? 0)}
					onClick={() => setOffset((n) => n + PAGE_SIZE)}
				>
					{t("actions.next")}
				</Button>
			</div>
		</>
	);
}

type Selection =
	| { target: RelationTarget; sources: Sources }
	| { mediaIds: string[] };
export function BulkRelationDialog(props: {
	selection: Selection;
	onClose: () => void;
	onSuccess?: () => void;
}) {
	const runtime = useMediaRuntime();
	const cache = useQueryClient();
	const [targets, setTargets] = createSignal<RelationTarget[]>([]);
	const [ids, setIds] = createSignal(new Set<string>());
	const [progress, setProgress] = createSignal<number>();
	const [failed, setFailed] = createSignal<RelationUpdate[]>([]);
	const busy = () => progress() !== undefined;
	const fixed = () =>
		"target" in props.selection ? props.selection : undefined;
	const mediaIds = () =>
		"mediaIds" in props.selection ? props.selection.mediaIds : [...ids()];
	const selected = () => {
		const item = fixed();
		return item ? [item.target] : targets();
	};
	const toggle = (target: RelationTarget) =>
		setTargets((previous) => {
			const remaining = previous.filter(
				(t) => t.kind !== target.kind || t.id !== target.id,
			);
			return remaining.length === previous.length
				? [...previous, target]
				: remaining;
		});
	const save = async () => {
		if (busy()) return;
		const updates = failed().length
			? failed()
			: mediaIds().map((mediaId) => ({ mediaId, targets: selected() }));
		if (!updates.length || !selected().length) return;
		setProgress(0);
		const pending = await addMediaRelations(
			runtime.client,
			updates,
			setProgress,
		);
		setFailed(pending);
		setProgress(undefined);
		for (const queryKey of [
			charactersQueryKeys.all(),
			ipsQueryKeys.all(),
			projectsQueryKeys.all(),
			mediaDetailsQueryKeys.all(),
			searchQueryKeys.all(),
			sourceMediaQueryKeys.all(),
		])
			void cache.invalidateQueries({ queryKey });
		if (selected().some((t) => t.kind === "projects"))
			for (const { mediaId } of updates)
				void cache.invalidateQueries({
					queryKey: projectsQueryKeys.forMedia(mediaId),
				});
		if (pending.length) return;
		toast.success(t("relations.done", { count: String(mediaIds().length) }));
		props.onClose();
		props.onSuccess?.();
	};
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open && !busy()) props.onClose();
			}}
		>
			<DialogContent class="max-w-2xl gap-3 p-4 sm:p-6" closeDisabled={busy()}>
				<DialogHeader>
					<DialogTitle class="break-words">
						{fixed()
							? t("relations.addTo", { name: fixed()?.target.name ?? "" })
							: t("relations.title", { count: String(mediaIds().length) })}
					</DialogTitle>
					<DialogDescription>{t("relations.hint")}</DialogDescription>
				</DialogHeader>
				<fieldset
					class="min-w-0 space-y-3"
					disabled={busy() || failed().length > 0}
				>
					<Show
						when={fixed()}
						fallback={<TargetPicker selected={targets()} toggle={toggle} />}
					>
						{(item) => (
							<MediaPicker
								sources={item().sources}
								selected={ids()}
								toggle={(id) =>
									setIds((previous) => {
										const next = new Set(previous);
										if (!next.delete(id)) next.add(id);
										return next;
									})
								}
							/>
						)}
					</Show>
				</fieldset>
				<Show when={failed().length && !busy()}>
					<p role="alert" class="text-sm text-destructive">
						{t("relations.failed", { count: String(failed().length) })}
					</p>
				</Show>
				<DialogFooter>
					<Button
						variant="outline"
						disabled={busy()}
						onClick={() => props.onClose()}
					>
						{failed().length ? t("actions.close") : t("actions.cancel")}
					</Button>
					<Button
						disabled={busy() || !mediaIds().length || !selected().length}
						onClick={() => void save()}
					>
						{busy()
							? t("relations.saving", {
									done: String(progress()),
									total: String(failed().length || mediaIds().length),
								})
							: failed().length
								? t("actions.retry")
								: t("relations.apply", { count: String(mediaIds().length) })}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
