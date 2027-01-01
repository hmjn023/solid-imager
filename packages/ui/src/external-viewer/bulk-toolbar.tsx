import { t } from "@solid-imager/i18n";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { Button } from "../primitives/button";
import {
	BulkImportDialog,
	type ViewerBulkOperations,
	type ViewerImportPlan,
} from "./bulk-import-dialog";
import type { ViewerBatch } from "./bulk-import";

export function createBulkSelection<T extends { id: number }>(
	posts: () => T[],
	scope: () => string,
	unavailable?: (post: T) => string | undefined,
) {
	const [selecting, setSelecting] = createSignal(false);
	const [ids, setIds] = createSignal(new Set<number>());
	function reset() {
		setSelecting(false);
		setIds(new Set<number>());
	}
	createEffect(scope, reset, { defer: true });
	const selected = createMemo(() =>
		posts().filter((post) => ids().has(post.id) && !unavailable?.(post)),
	);
	function selection(post: T) {
		if (!selecting()) return;
		const reason = unavailable?.(post);
		return {
			checked: !reason && ids().has(post.id),
			unavailable: reason,
			toggle: () => {
				setIds((current) => {
					const next = new Set(current);
					if (!next.delete(post.id)) next.add(post.id);
					return next;
				});
			},
		};
	}
	return {
		posts,
		scope,
		selecting,
		begin: () => setSelecting(true),
		reset,
		selected,
		selection,
	};
}
export function BulkToolbar<T extends { id: number }>(
	props: ViewerBulkOperations & {
		bulk: ReturnType<typeof createBulkSelection<T>>;
		provider: "Danbooru" | "pixiv";
		query: string;
		prepare: (posts?: T[]) => ViewerBatch;
	},
) {
	const [plan, setPlan] = createSignal<ViewerImportPlan>();
	createEffect(
		() => props.bulk.scope(),
		() => setPlan(undefined),
		{ defer: true },
	);
	function open(posts?: T[]) {
		setPlan({
			enqueue: props.prepare(posts),
			title: t("viewerBulk.title", { provider: props.provider }),
			pixiv: props.provider === "pixiv",
			description: posts
				? t("viewerBulk.selected", { count: posts.length })
				: t("viewerBulk.query", { tags: props.query }),
		});
	}
	const count = () => props.bulk.selected().length;
	return (
		<>
			<Show when={plan()} keyed>
				{(snapshot) => (
					<BulkImportDialog
						plan={snapshot}
						projects={props.projects}
						imports={props.imports}
						onClose={(changed) => {
							setPlan(undefined);
							if (changed) props.bulk.reset();
						}}
					/>
				)}
			</Show>
			<Show when={props.bulk.posts().length}>
				<div class="mt-2 flex flex-wrap items-center gap-2">
					<Show
						when={props.bulk.selecting()}
						fallback={
							<>
								<Button variant="outline" size="sm" onClick={props.bulk.begin}>
									{t("sourceMediaScreen.selectMultiple")}
								</Button>
								<Button variant="outline" size="sm" onClick={() => open()}>
									{t("viewerBulk.all")}
								</Button>
							</>
						}
					>
						<Button variant="outline" size="sm" onClick={props.bulk.reset}>
							{t("actions.cancel")}
						</Button>
						<Button
							size="sm"
							disabled={!count()}
							onClick={() => open(props.bulk.selected())}
						>
							{t("viewerBulk.choose", { count: count() })}
						</Button>
					</Show>
				</div>
			</Show>
		</>
	);
}
