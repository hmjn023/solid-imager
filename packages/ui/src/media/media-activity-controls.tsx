import Heart from "@lucide/solid/icons/heart";
import Star from "@lucide/solid/icons/star";
import { getLocale, t } from "@solid-imager/i18n";
import type {
	MediaActivity,
	MediaDetails,
	MediaPreferencesPatch,
} from "@solid-imager/core/media";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { Rating, RatingItem } from "@ui-sdk/solid/rating";
import {
	createEffect,
	createUniqueId,
	onSettled,
	Show,
	useContext,
} from "solid-js";
import { v7 as uuidv7 } from "uuid";
import { Button } from "../primitives/button";
import {
	MediaDetailMetadataActiveContext,
	MediaDetailPlaceholderContext,
	shouldIgnoreDetailShortcut,
	useDetailShortcutPreferences,
} from "./media-detail-layout";
import {
	mediaDetailsQueryKeys,
	searchQueryKeys,
	sourceMediaQueryKeys,
} from "../query-options";
import { toast } from "../primitives/toast";
import { Toggle } from "../primitives/toggle";

type MediaLocation = { sourceId: string; mediaId: string };
export type MediaActivityApi = {
	recordView(input: MediaLocation & { viewId: string }): Promise<MediaActivity>;
	updatePreferences(
		input: MediaLocation & { data: MediaPreferencesPatch },
	): Promise<MediaActivity>;
};

export function ActivityControlsSection(props: {
	favorite: boolean;
	rating: number;
	pending?: boolean;
	viewCount?: number;
	lastViewed?: Date | null;
	onFavoriteChange: (favorite: boolean) => void;
	onRatingChange: (rating: number) => void;
	visitError?: { onRetry: () => void };
}) {
	const ratingLabelId = createUniqueId();
	let heart: SVGSVGElement | undefined;
	let initialized = false;
	createEffect(
		() => props.favorite,
		(favorite) => {
			const added = initialized && favorite;
			initialized = true;
			if (
				!added ||
				!heart ||
				matchMedia("(prefers-reduced-motion: reduce)").matches
			)
				return;
			const animation = heart.animate(
				[{ scale: 0.8 }, { scale: 1.28, offset: 0.42 }, { scale: 1 }],
				{ duration: 240, easing: "ease-out" },
			);
			return () => animation.cancel();
		},
	);
	const saveRating = (score: number | null) => {
		const nextRating = score ?? 0;
		if (nextRating !== props.rating) props.onRatingChange(nextRating);
	};

	return (
		<div class="space-y-2">
			<h2 class="font-semibold text-sm">
				{t("mediaActivityControls.activity")}
			</h2>
			<div>
				<Toggle
					class="min-h-11 gap-2 hover:bg-muted hover:text-foreground data-[pressed]:border-primary data-[pressed]:bg-primary data-[pressed]:text-primary-foreground data-[pressed]:hover:bg-primary-hover data-[pressed]:hover:text-primary-foreground sm:min-h-9"
					disabled={props.pending}
					onChange={props.onFavoriteChange}
					pressed={props.favorite}
					title={t("mediaActivityControls.favoriteShortcutHint")}
					variant="outline"
				>
					<Heart
						aria-hidden="true"
						ref={(element) => {
							heart = element;
						}}
						class="size-4"
						fill={props.favorite ? "currentColor" : "none"}
					/>
					<span>{t("mediaActivityControls.favorite")}</span>
					<kbd
						aria-hidden="true"
						class="hidden rounded border border-current/25 px-1 font-sans text-label-xs opacity-75 sm:inline-flex"
					>
						{t("mediaActivityControls.favoriteShortcutKey")}
					</kbd>
				</Toggle>
			</div>
			<div
				class="flex flex-wrap items-center gap-x-1"
				title={t("mediaActivityControls.ratingShortcutHint")}
			>
				<span
					class="flex w-full items-center gap-1.5 text-muted-foreground text-xs"
					id={ratingLabelId}
				>
					<span>{t("sortOptions.rating")}</span>
					<kbd
						aria-hidden="true"
						class="hidden rounded border border-border bg-muted px-1 font-sans text-label-xs text-muted-foreground sm:inline-flex"
					>
						1–5
					</kbd>
				</span>
				<Rating
					aria-disabled={props.pending ? "true" : undefined}
					aria-labelledby={ratingLabelId}
					class="flex shrink-0"
					getValueLabel={(value) =>
						value === 1
							? t("mediaActivityControls.oneStar")
							: t("mediaActivityControls.stars", { count: value })
					}
					onValueChange={(value, details) => {
						// Keep the confirmed rating and the tab stop active during the save.
						details.cancel();
						saveRating(value);
					}}
					value={props.rating || null}
				>
					<RatingItem class="grid size-11 place-items-center rounded-md text-muted-foreground data-[filled]:text-primary has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-ring sm:size-9">
						{(state) => (
							<Star
								aria-hidden="true"
								class="pointer-events-none size-5"
								fill={state.fill === 1 ? "currentColor" : "none"}
							/>
						)}
					</RatingItem>
				</Rating>
				<Button
					aria-disabled={props.pending ? "true" : undefined}
					aria-pressed={props.rating === 0}
					class="min-w-11 px-1.5 aria-pressed:bg-muted"
					onClick={() => saveRating(null)}
					size="sm"
					variant="ghost"
				>
					{t("mediaActivityControls.unrated")}
				</Button>
			</div>
			<Show when={props.viewCount !== undefined}>
				<p class="text-xs text-muted-foreground">
					{t("mediaActivityControls.viewsValue", {
						value0: String(props.viewCount ?? 0),
					})}
				</p>
			</Show>
			<p class="text-xs text-muted-foreground">
				{t("mediaActivityControls.lastViewed")}{" "}
				<Show
					when={props.lastViewed}
					fallback={t("mediaActivityControls.neverViewed")}
				>
					{(date) => (
						<time datetime={date().toISOString()}>
							{date().toLocaleString(getLocale())}
						</time>
					)}
				</Show>
			</p>
			<Show when={props.visitError}>
				{(error) => (
					<div class="text-xs">
						<output>{t("mediaActivityControls.couldNotRecordThisView")}</output>{" "}
						<Button size="sm" variant="link" onClick={() => error().onRetry()}>
							{t("actions.retry")}
						</Button>
					</div>
				)}
			</Show>
		</div>
	);
}

export function MediaActivityControls(props: {
	media: MediaDetails;
	api: MediaActivityApi;
}) {
	const client = useQueryClient();
	const isPlaceholder = useContext(MediaDetailPlaceholderContext);
	const isMetadataActive = useContext(MediaDetailMetadataActiveContext);
	const shortcutPreferences = useDetailShortcutPreferences();
	const location = () => ({
		sourceId: props.media.mediaSourceId,
		mediaId: props.media.id,
	});
	const refresh = (
		{ sourceId, mediaId }: MediaLocation,
		patch: Partial<MediaActivity>,
	) => {
		const queryKey = mediaDetailsQueryKeys.detail(sourceId, mediaId);
		client.setQueryData<MediaDetails>(
			queryKey,
			(old) =>
				old && {
					...old,
					activity: { ...old.activity, ...patch },
				},
		);
		if (client.isFetching({ queryKey }))
			void client.invalidateQueries({ queryKey });
		void client.invalidateQueries({
			queryKey: searchQueryKeys.all(),
			predicate: (query) => query.meta?.usesMediaActivity === true,
		});
		void client.invalidateQueries({
			queryKey: sourceMediaQueryKeys.forSource(sourceId),
			predicate: (query) => query.meta?.usesMediaActivity === true,
		});
	};

	const visit = useMutation(() => ({
		// Release the inspector promptly. Pending visits reschedule this timer,
		// so avoid a zero-delay loop while offline or waiting for a retry.
		gcTime: 250,
		meta: { showGlobalActivity: false },
		mutationFn: (input: MediaLocation & { viewId: string }) =>
			props.api.recordView(input),
		retry: 1,
		onSuccess: ({ viewCount, lastViewedAt }, input) =>
			refresh(input, { viewCount, lastViewedAt }),
	}));
	// Only a mounted detail inspector with resolved details represents a visit.
	let recordedVisit = false;
	createEffect(
		() => (isPlaceholder() ? undefined : location()),
		(target) => {
			if (!target || recordedVisit) return;
			recordedVisit = true;
			void visit.mutate({ ...target, viewId: uuidv7() }).catch(() => undefined);
		},
	);

	const save = useMutation(() => ({
		mutationFn: (input: MediaLocation & { data: MediaPreferencesPatch }) =>
			props.api.updatePreferences(input),
		onSuccess: ({ rating, favorite }, input) =>
			refresh(input, { rating, favorite }),
		onError: () =>
			toast.error(t("mediaActivityControls.couldNotSaveMediaPreferences")),
	}));
	let savingPreferences = false;
	const savePreferences = async (data: MediaPreferencesPatch) => {
		if (savingPreferences || isPlaceholder()) return;
		savingPreferences = true;
		try {
			await save.mutate({ ...location(), data });
		} catch {
			// The mutation displays the error and leaves the saved preference intact.
		} finally {
			savingPreferences = false;
		}
	};
	const rating = () => props.media.activity?.rating ?? 0;
	const favorite = () => props.media.activity?.favorite ?? false;
	const lastViewed = () => props.media.activity?.lastViewedAt;

	onSettled(() => {
		const handleKeyDown = (event: KeyboardEvent) => {
			if (
				savingPreferences ||
				save.isPending ||
				isPlaceholder() ||
				!isMetadataActive() ||
				shouldIgnoreDetailShortcut(event, { preferences: shortcutPreferences })
			) {
				return;
			}
			const key = event.key.toLowerCase();
			if (key === "f") {
				event.preventDefault();
				void savePreferences({ favorite: !favorite() });
				return;
			}
			if (event.key >= "1" && event.key <= "5") {
				const nextRating = Number(event.key);
				event.preventDefault();
				if (nextRating !== rating()) {
					void savePreferences({ rating: nextRating });
				}
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	});

	return (
		<ActivityControlsSection
			favorite={favorite()}
			rating={rating()}
			pending={save.isPending || isPlaceholder()}
			viewCount={props.media.activity?.viewCount ?? 0}
			lastViewed={lastViewed()}
			onFavoriteChange={(favorite) => void savePreferences({ favorite })}
			onRatingChange={(nextRating) =>
				void savePreferences({ rating: nextRating })
			}
			visitError={
				visit.isError
					? {
							onRetry: () => {
								if (visit.variables)
									void visit.mutate(visit.variables).catch(() => {
										/* The mutation reports the error in the UI. */
									});
							},
						}
					: undefined
			}
		/>
	);
}
