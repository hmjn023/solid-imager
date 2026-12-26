import { debounce } from "@solid-primitives/scheduled";
import { t } from "@solid-imager/i18n";
import type {
	MediaSafe,
	RelatedMediaReason,
	RelatedMediaResponse,
} from "@solid-imager/core/media";
import {
	useQuery,
	onlineManager,
	useQueryClient,
	type QueryOptions,
} from "@tanstack/solid-query";
import {
	createEffect,
	createMemo,
	createSignal,
	createUniqueId,
	For,
	Match,
	onCleanup,
	Show,
	Loading,
	Switch,
} from "solid-js";
import type { JSX } from "@solidjs/web";
import {
	ErrorState,
	OfflineState,
	QueryStatus,
} from "../primitives/async-state";
import { Button } from "../primitives/button";
import { MediaGridItem, type MediaGridThumbnailProps } from "./media-grid-item";
import { MediaGridItemLink } from "./media-grid-item-link";
import { toQueryUiState } from "../shared/query-state";
import {
	createRelatedMediaSeed,
	getBrowserRelatedMediaSeedStore,
} from "./related-media-seeds";
import {
	LoadingRegion,
	mediaGridClassName,
	MediaGridSkeleton,
} from "../primitives/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../primitives/tabs";

// Avoid running a recommendation search for every image during rapid navigation.
const RECOMMENDATION_DELAY_MS = 150;

const reasonLabels: Record<RelatedMediaReason, string> = {
	similar: t("relatedMedia.similarImages"),
	character: t("relatedMedia.sameCharacter"),
	ip: t("relatedMedia.sameIP"),
	tag: t("relatedMedia.similarTags"),
};

const categories = [
	{
		value: "all",
		label: t("relatedMedia.recommended"),
		empty: t("relatedMedia.noRelatedMediaYet"),
	},
	{
		value: "similar",
		label: t("relatedMedia.similarImages"),
		empty: t("relatedMedia.noSimilarImagesFound"),
	},
	{
		value: "character",
		label: t("relatedMedia.sameCharacter"),
		empty: t("relatedMedia.noImagesWithTheSameCharacter"),
	},
	{
		value: "ip",
		label: t("relatedMedia.sameIP"),
		empty: t("relatedMedia.noImagesWithTheSameIP"),
	},
	{
		value: "tag",
		label: t("relatedMedia.similarTags"),
		empty: t("relatedMedia.noImagesWithSimilarTags"),
	},
] as const;

export type RelatedMediaProps = {
	media: Pick<MediaSafe, "id" | "mediaSourceId" | "mediaType">;
	queryOptions: (
		sourceId: string,
		mediaId: string,
		seed: string,
	) => QueryOptions<RelatedMediaResponse> & { initialData?: undefined };
	renderThumbnail: (props: MediaGridThumbnailProps<MediaSafe>) => JSX.Element;
};

function RelatedMediaTabs(props: {
	response: RelatedMediaResponse | undefined;
	media: RelatedMediaProps["media"];
	renderThumbnail: RelatedMediaProps["renderThumbnail"];
	similarityMessage?: string;
}) {
	const [category, setCategory] = createSignal<(typeof categories)[number]>(
		categories[0],
	);
	const panelId = `related-media-results-${createUniqueId()}`;
	const itemsById = createMemo(() => {
		const reason = category().value;
		const items =
			reason === "all"
				? props.response?.recommendations
				: props.response?.items.filter((item) => item.reasons.includes(reason));
		return new Map(items?.map((item) => [item.media.id, item] as const));
	});

	return (
		<Tabs
			onChange={(value) => {
				const next = categories.find((option) => option.value === value);
				if (next) setCategory(next);
			}}
			value={category().value}
		>
			<div class="overflow-x-auto overscroll-x-contain pb-1">
				<TabsList
					aria-label={t("relatedMedia.relatedMediaCategories")}
					class="max-w-none"
				>
					<For each={categories}>
						{(option) => (
							<TabsTrigger
								aria-controls={panelId}
								class="min-h-11 sm:min-h-9"
								value={option.value}
							>
								{option.label}
							</TabsTrigger>
						)}
					</For>
				</TabsList>
			</div>
			<TabsContent
				class="space-y-3"
				forceMount
				id={panelId}
				value={category().value}
			>
				<Show
					when={
						(category().value === "all" || category().value === "similar") &&
						props.similarityMessage
					}
				>
					{(message) => (
						<p class="text-muted-foreground text-xs">{message()}</p>
					)}
				</Show>
				<Show
					fallback={
						<p class="py-2 text-muted-foreground text-sm lg:py-6">
							{category().empty}
						</p>
					}
					when={itemsById().size > 0}
				>
					<div class={mediaGridClassName}>
						<For each={[...itemsById().keys()]}>
							{(id) => (
								<Show when={itemsById().get(id)}>
									{(item) => (
										<div class="min-w-0 space-y-1">
											<MediaGridItem
												media={item().media}
												linkComponent={(linkProps) => (
													<MediaGridItemLink
														linkProps={linkProps}
														media={item().media}
														relatedFrom={props.media}
													>
														{linkProps.children}
													</MediaGridItemLink>
												)}
												renderThumbnail={props.renderThumbnail}
											/>
											<p class="text-muted-foreground text-xs">
												{item()
													.reasons.map((reason) => reasonLabels[reason])
													.join("・")}
											</p>
										</div>
									)}
								</Show>
							)}
						</For>
					</div>
				</Show>
			</TabsContent>
		</Tabs>
	);
}

function RelatedMediaPending() {
	return (
		<LoadingRegion label={t("relatedMedia.loadingRelatedMedia")}>
			<MediaGridSkeleton aspectRatio="4/3" count={12} />
		</LoadingRegion>
	);
}

/** Supplementary recommendations load independently from the main media preview. */
export function RelatedMedia(props: RelatedMediaProps) {
	// Mount one observer with the restored seed only after navigation settles.
	const anchor = () => `${props.media.mediaSourceId}/${props.media.id}`;
	const [settledAnchor, setSettledAnchor] = createSignal<string>();
	const settleAnchor = debounce(
		(key: string) => setSettledAnchor(key),
		RECOMMENDATION_DELAY_MS,
	);
	createEffect(anchor, settleAnchor);

	return (
		<section
			aria-label={t("relatedMedia.relatedMedia")}
			class="@container min-w-0 space-y-3 border-border border-t p-3 sm:p-4"
		>
			<h2 class="font-semibold text-base">{t("relatedMedia.relatedMedia")}</h2>
			<Show
				when={settledAnchor() === anchor()}
				fallback={<RelatedMediaPending />}
			>
				<Loading fallback={<RelatedMediaPending />}>
					<RelatedMediaContent {...props} />
				</Loading>
			</Show>
		</section>
	);
}

/**
 * Restores the browser's seed before querying and keeps displayed recommendations
 * separate from an attempted refresh so loading or failure cannot clear them.
 */
function RelatedMediaContent(props: RelatedMediaProps) {
	const queryClient = useQueryClient();
	const seedStore = getBrowserRelatedMediaSeedStore(window);
	const [seedRevision, setSeedRevision] = createSignal(0);
	const [refreshAttempt, setRefreshAttempt] = createSignal<{
		anchor: string;
		seed: string;
		status: "pending" | "error" | "offline";
	}>();
	const anchor = () => `${props.media.mediaSourceId}/${props.media.id}`;
	createEffect(
		anchor,
		() => {
			setRefreshAttempt(undefined);
		},
		{ defer: true },
	);
	const seed = createMemo(() => {
		seedRevision();
		return seedStore.get(props.media.mediaSourceId, props.media.id);
	});
	let mounted = true;
	onCleanup(() => {
		mounted = false;
	});
	const query = useQuery<RelatedMediaResponse>(() => ({
		...props.queryOptions(props.media.mediaSourceId, props.media.id, seed()),
		enabled: true,
	}));
	const state = () => toQueryUiState(query);
	const retry = () => query.refetch().then(() => undefined);
	const activeAttempt = () =>
		refreshAttempt()?.anchor === anchor() ? refreshAttempt() : undefined;
	const isRefreshing = () => activeAttempt()?.status === "pending";
	/**
	 * Commits a new seed only after fetching succeeds; retries reuse the failed seed.
	 * Results from an unmounted view, another media item or an older attempt are ignored.
	 */
	const refresh = async (retrySeed?: string) => {
		if (isRefreshing()) return;
		const sourceId = props.media.mediaSourceId;
		const mediaId = props.media.id;
		const attempt = {
			anchor: anchor(),
			seed: retrySeed ?? createRelatedMediaSeed(),
		};
		if (!onlineManager.isOnline()) {
			setRefreshAttempt({ ...attempt, status: "offline" });
			return;
		}
		setRefreshAttempt({ ...attempt, status: "pending" });
		try {
			await queryClient.query(
				props.queryOptions(sourceId, mediaId, attempt.seed),
			);
			if (
				!mounted ||
				anchor() !== attempt.anchor ||
				refreshAttempt()?.seed !== attempt.seed
			)
				return;
			seedStore.save(sourceId, mediaId, attempt.seed);
			setSeedRevision((revision) => revision + 1);
			setRefreshAttempt(undefined);
		} catch {
			if (
				mounted &&
				anchor() === attempt.anchor &&
				refreshAttempt()?.seed === attempt.seed
			) {
				setRefreshAttempt({
					...attempt,
					status: onlineManager.isOnline() ? "error" : "offline",
				});
			}
		}
	};
	const similarityMessage = () => {
		if (
			props.media.mediaType !== "image" &&
			props.media.mediaType !== "video"
		) {
			return t("relatedMedia.visualSimilarityIsAvailableForImagesAndVideo");
		}
		if (readQueryData(query)?.similarityStatus === "not_indexed") {
			return t(
				"relatedMedia.similarRecommendationsRequireAnImageSearchIndexForThis",
			);
		}
		if (readQueryData(query)?.similarityStatus === "unavailable") {
			return t("relatedMedia.couldNotLoadSimilarImagesCharacterIPAndTag");
		}
		return undefined;
	};

	return (
		<Switch>
			<Match when={state().phase === "pending"}>
				<RelatedMediaPending />
			</Match>
			<Match when={state().phase === "offline"}>
				<OfflineState
					description={t(
						"relatedMedia.reloadRelatedMediaWhenYourConnectionReturns",
					)}
					onRetry={retry}
					retryLabel={t("relatedMedia.reloadRelatedMedia")}
				/>
			</Match>
			<Match when={state().phase === "error"}>
				<ErrorState
					description={t("relatedMedia.pleaseTryAgainLater")}
					onRetry={retry}
					retryLabel={t("relatedMedia.reloadRelatedMedia")}
					title={t("relatedMedia.couldNotLoadRelatedMedia")}
				/>
			</Match>
			<Match when={state().data !== undefined}>
				<div class="space-y-3">
					<div class="flex items-center justify-between gap-3">
						<p class="text-muted-foreground text-xs">
							{t(
								"relatedMedia.recommendationsByVisualStyleCharactersIPsAndTags",
							)}
						</p>
						<Button
							aria-label={t("relatedMedia.reloadRelatedMedia")}
							aria-busy={query.isFetching || isRefreshing()}
							class="min-h-11 shrink-0 sm:min-h-9"
							disabled={query.isFetching || isRefreshing()}
							onClick={() => void refresh()}
							size="sm"
							variant="ghost"
						>
							{t("relatedMedia.otherRecommendations")}
						</Button>
					</div>
					<QueryStatus
						errorLabel={t("relatedMedia.couldNotRefreshRelatedMedia")}
						fetchState={
							isRefreshing() ? "background-fetching" : state().fetchState
						}
						hasData
						hasError={query.isError}
						hideWhenIdle
						offlineLabel={t("relatedMedia.offlineShowingSavedRecommendations")}
						updatingLabel={t("relatedMedia.updatingRelatedMedia")}
					/>
					<Show when={activeAttempt()?.status === "error"}>
						<ErrorState
							description={t(
								"relatedMedia.showingPreviousRecommendationsYouCanReloadThem",
							)}
							onRetry={() => refresh(activeAttempt()?.seed)}
							retryLabel={t("relatedMedia.reloadRelatedMedia")}
							title={t("relatedMedia.couldNotRefreshRelatedMedia")}
						/>
					</Show>
					<Show when={activeAttempt()?.status === "offline"}>
						<OfflineState
							description={t(
								"relatedMedia.showingPreviousRecommendationsReloadThemWhenYourConnectionReturns",
							)}
							onRetry={() => refresh(activeAttempt()?.seed)}
							retryLabel={t("relatedMedia.reloadRelatedMedia")}
						/>
					</Show>
					<RelatedMediaTabs
						media={props.media}
						renderThumbnail={props.renderThumbnail}
						response={readQueryData(query)}
						similarityMessage={similarityMessage()}
					/>
				</div>
			</Match>
		</Switch>
	);
}

import { readQueryData } from "../shared/query-state";
