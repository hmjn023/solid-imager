import { t } from "@solid-imager/i18n";
import type { DownloadItem } from "@solid-imager/core/media";
import ExternalLink from "@lucide/solid/icons/external-link";
import { Match, onSettled, Show, Switch } from "solid-js";
import type { JSX } from "@solidjs/web";
import {
	ErrorState,
	OfflineState,
	QueryStatus,
} from "../primitives/async-state";
import { Button, buttonVariants } from "../primitives/button";
import { MediaDetailSkeleton } from "../media/media-detail-skeleton";
import { MediaDetailToolbar } from "../media/media-detail-layout";
import {
	readQueryData,
	toQueryUiState,
	type QueryStateLike,
} from "../shared/query-state";
import { LoadingRegion } from "../primitives/skeleton";
import type { createViewerImports } from "./viewer-imports";

type ViewerNavigation = {
	previousId?: number;
	nextId?: number;
	onNavigate: (id: number) => void;
	onBack: () => void;
};

export type ViewerDetailNavigation = ViewerNavigation & { postId: number };

export type ViewerDetailProps<Post> = ViewerDetailNavigation & {
	query: QueryStateLike<Post> & { refetch: () => Promise<unknown> };
	imports: ReturnType<typeof createViewerImports>;
};

export function ViewerToolbar(
	props: ViewerNavigation & {
		provider: "Danbooru" | "pixiv";
		title: string;
		actions?: JSX.Element;
	},
) {
	const navigate = (id?: number) =>
		id === undefined ? undefined : () => props.onNavigate(id);
	const noun = () =>
		props.provider === "pixiv" ? t("detail.work") : t("detail.post");
	return (
		<MediaDetailToolbar
			title={props.title}
			sourceName={props.provider}
			onBack={props.onBack}
			onPrevious={navigate(props.previousId)}
			onNext={navigate(props.nextId)}
			previousLabel={t("detail.previousValue", { value0: String(noun()) })}
			nextLabel={t("detail.nextValue", { value0: String(noun()) })}
			actions={props.actions}
		/>
	);
}

export function ViewerActions(props: {
	item: DownloadItem | null;
	imports: ReturnType<typeof createViewerImports>;
	importLabel: string;
	sourceHref?: string;
	sourceLabel?: string;
	hideSourceLink?: boolean;
}) {
	const status = () => props.imports.state(props.item?.targetUrl);
	return (
		<div class="flex flex-wrap items-center gap-2">
			<Show
				when={!props.hideSourceLink && props.sourceHref && props.sourceLabel}
			>
				<a
					href={props.sourceHref}
					class={buttonVariants({
						class: "min-h-11 gap-1.5 md:h-9 md:min-h-9",
						size: "sm",
						variant: "outline",
					})}
					target="_blank"
					rel="noopener noreferrer"
				>
					{props.sourceLabel}
					<ExternalLink aria-hidden="true" size={14} />
				</a>
			</Show>
			<Button
				class="min-h-11 md:h-9 md:min-h-9"
				size="sm"
				disabled={!props.item?.targetUrl || status() !== undefined}
				aria-busy={status() === "pending" ? "true" : "false"}
				onClick={() => props.item && void props.imports.add([props.item])}
			>
				{status() === "queued"
					? t("detail.alreadyInImportInbox")
					: status() === "pending"
						? t("detail.adding")
						: props.importLabel}
			</Button>
		</div>
	);
}

/** Provides a navigable detail route even when a directly linked post is offline or missing. */
export function ViewerDetail<Post extends { id: number }>(
	props: ViewerDetailProps<Post> & {
		provider: "Danbooru" | "pixiv";
		children: (post: Post) => JSX.Element;
	},
) {
	const title = () =>
		t("detail.valueValue", {
			value0: String(props.provider),
			value1: String(props.postId),
		});
	const selected = () => {
		const post = readQueryData(props.query);
		return post?.id === props.postId ? post : undefined;
	};
	const state = () =>
		toQueryUiState({
			data: selected(),
			error: props.query.error,
			fetchStatus: props.query.fetchStatus,
			status: props.query.status,
		});
	const retry = async () => {
		await props.query.refetch();
	};
	let region!: HTMLElement;
	onSettled(() => {
		region.focus({ preventScroll: true });
		const handleKeyDown = (event: KeyboardEvent) => {
			if (
				event.repeat ||
				event.defaultPrevented ||
				event.isComposing ||
				document.fullscreenElement ||
				document.querySelector('[role="dialog"], [role="alertdialog"]')
			) {
				return;
			}
			if (event.key === "Escape") {
				if (
					!(event.target instanceof Node) ||
					(!region.contains(event.target) && event.target !== document.body)
				) {
					return;
				}
				event.preventDefault();
				props.onBack();
				return;
			}
			if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
				return;
			}
			if (
				event.target instanceof Element &&
				event.target.closest(
					"input, textarea, select, [contenteditable], video, audio, media-controller, [role='textbox'], [role='slider'], [role='spinbutton']",
				)
			) {
				return;
			}
			if (event.key === "ArrowLeft" && props.previousId !== undefined) {
				event.preventDefault();
				props.onNavigate(props.previousId);
			} else if (event.key === "ArrowRight" && props.nextId !== undefined) {
				event.preventDefault();
				props.onNavigate(props.nextId);
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	});
	return (
		<section
			ref={(el) => {
				region = el;
			}}
			tabindex="-1"
			aria-label={title()}
			class="flex h-full min-h-0 flex-col bg-background text-foreground outline-none"
		>
			<Show when={!selected()}>
				<ViewerToolbar {...props} title={title()} />
			</Show>
			<QueryStatus
				fetchState={state().fetchState}
				hasData={!!selected()}
				hasError={!!state().error}
				hideWhenIdle
				offlineLabel={t("sourceMediaScreen.offlineShowingSavedData")}
				updatingLabel={t("detail.updatingPostDetails")}
			/>
			<Switch>
				<Match when={state().phase === "data"}>
					<Show when={selected()} keyed>
						{props.children}
					</Show>
				</Match>
				<Match when={state().phase === "offline"}>
					<OfflineState onRetry={retry} />
				</Match>
				<Match when={state().phase === "error"}>
					<ErrorState
						title={
							props.provider === "pixiv"
								? t("detail.couldNotLoadTheWork")
								: t("detail.couldNotLoadThePost")
						}
						description={
							props.query.error instanceof Error
								? props.query.error.message
								: undefined
						}
						onRetry={retry}
					/>
				</Match>
				<Match when={state().phase === "pending"}>
					<LoadingRegion
						label={t("mediaDetailScreen.loadingMediaDetails")}
						class="min-h-0 flex-1"
					>
						<MediaDetailSkeleton includeHeader={false} />
					</LoadingRegion>
				</Match>
			</Switch>
		</section>
	);
}
