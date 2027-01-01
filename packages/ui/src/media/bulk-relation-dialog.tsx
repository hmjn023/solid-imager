import { t } from "@solid-imager/i18n";
import ListChecks from "@lucide/solid/icons/list-checks";
import ListX from "@lucide/solid/icons/list-x";
import Check from "@lucide/solid/icons/check";
import X from "@lucide/solid/icons/x";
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

import { useMediaRuntime } from "./media-runtime-context";
import {
	addMediaRelations,
	type RelationTarget,
	type RelationUpdate,
} from "./bulk-relations";

const KINDS = ["characters", "ips", "projects"] as const;
const label = (kind: RelationTarget["kind"]) => t(`labels.${kind}`);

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

function useRelationSave(
	mediaIds: () => string[],
	selected: () => RelationTarget[],
	onSuccess: () => void,
	searchRefetch: "active" | "none" = "active",
) {
	const runtime = useMediaRuntime();
	const cache = useQueryClient();
	let disposed = false;
	onCleanup(() => {
		disposed = true;
	});
	const [progress, setProgress] = createSignal<number>();
	const [failed, setFailed] = createSignal<RelationUpdate[]>([]);
	const busy = () => progress() !== undefined;
	const save = async () => {
		if (busy()) return;
		const targets = selected();
		const ids = mediaIds();
		const updates = failed().length
			? failed()
			: ids.map((mediaId) => ({ mediaId, targets }));
		if (!updates.length || !targets.length) return;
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
			sourceMediaQueryKeys.all(),
		])
			void cache.invalidateQueries({ queryKey });
		// The manager flow leaves search on success. Refresh it on the next visit.
		void cache.invalidateQueries({
			queryKey: searchQueryKeys.all(),
			refetchType: pending.length ? "active" : searchRefetch,
		});
		if (targets.some((t) => t.kind === "projects"))
			for (const { mediaId } of updates)
				void cache.invalidateQueries({
					queryKey: projectsQueryKeys.forMedia(mediaId),
				});
		if (pending.length) return;
		toast.success(t("relations.done", { count: String(ids.length) }));
		if (!disposed) onSuccess();
	};

	const locked = () => busy() || failed().length > 0;
	const error = () =>
		failed().length && !busy()
			? t("relations.failed", { count: String(failed().length) })
			: undefined;
	const submit = () =>
		busy()
			? t("relations.saving", {
					done: String(progress()),
					total: String(failed().length || mediaIds().length),
				})
			: failed().length
				? t("actions.retry")
				: t("relations.apply", { count: String(mediaIds().length) });
	return { busy, locked, error, submit, save };
}

export function BulkRelationDialog(props: {
	mediaIds: string[];
	onClose: () => void;
	onSuccess?: () => void;
}) {
	const [targets, setTargets] = createSignal<RelationTarget[]>([]);
	const { busy, locked, error, submit, save } = useRelationSave(
		() => props.mediaIds,
		targets,
		() => {
			props.onClose();
			props.onSuccess?.();
		},
	);
	const toggle = (target: RelationTarget) =>
		setTargets((previous) => {
			const remaining = previous.filter(
				(t) => t.kind !== target.kind || t.id !== target.id,
			);
			return remaining.length === previous.length
				? [...previous, target]
				: remaining;
		});

	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open && !busy()) props.onClose();
			}}
		>
			<DialogContent class="max-w-2xl gap-3 p-4 sm:p-6" closeDisabled={busy()}>
				<DialogHeader>
					<DialogTitle>
						{t("relations.title", { count: String(props.mediaIds.length) })}
					</DialogTitle>
					<DialogDescription>{t("relations.hint")}</DialogDescription>
				</DialogHeader>
				<fieldset class="min-w-0 space-y-3" disabled={locked()}>
					<TargetPicker selected={targets()} toggle={toggle} />
				</fieldset>
				<Show when={error()}>
					<p role="alert" class="text-sm text-destructive">
						{error()}
					</p>
				</Show>
				<DialogFooter>
					<Button
						variant="outline"
						disabled={busy()}
						onClick={() => props.onClose()}
					>
						{error() ? t("actions.close") : t("actions.cancel")}
					</Button>
					<Button
						disabled={busy() || !props.mediaIds.length || !targets().length}
						onClick={() => void save()}
					>
						{submit()}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

export function RelationSelectionBar(props: {
	target: RelationTarget;
	ids: ReadonlySet<string>;
	visibleCount: number;
	allSelected: boolean;
	onSelectAll: () => void;
	onClear: () => void;
	onReturn: () => void;
	onLock: (locked: boolean) => void;
}) {
	const { busy, locked, error, submit, save } = useRelationSave(
		() => [...props.ids],
		() => [props.target],
		props.onReturn,
		"none",
	);
	createEffect(locked, props.onLock);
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
					disabled={busy() || !props.ids.size}
					onClick={() => void save()}
				>
					{busy() || error()
						? submit()
						: t("relations.addSelected", { count: String(props.ids.size) })}
				</Button>
			</div>
		</section>
	);
}
