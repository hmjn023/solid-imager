import {
	MediaAuthorsSection,
	MediaAuthorRow,
	MediaMetadataSection,
	MediaTagBadge,
} from "../media/media-detail-metadata";
import { t } from "@solid-imager/i18n";
import {
	pixivDownloadItem,
	type PixivArtwork,
} from "@solid-imager/core/external-viewer";
import ChevronDown from "@lucide/solid/icons/chevron-down";
import Clock3 from "@lucide/solid/icons/clock-3";
import ExternalLink from "@lucide/solid/icons/external-link";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Button } from "../primitives/button";
import { Dialog } from "../primitives/dialog";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "../primitives/dropdown-menu";
import {
	formatMetadataDate,
	MediaDetailInspector,
	MediaDetailLayout,
	MediaFileInformation,
} from "../media/media-detail-layout";
import { MediaViewer, type MediaViewerProps } from "../media/media-viewer";
import {
	ViewerActions,
	ViewerDetail,
	type ViewerDetailProps,
	ViewerToolbar,
} from "./detail";
import { pixivImageHref } from "./post-media";
import { PixivPageImports } from "./pixiv-page-imports";
import { PixivPageReader } from "./pixiv-page-reader";
import {
	PixivViewingHistoryContent,
	type PixivViewingHistoryProps,
} from "./pixiv-viewing-history-dialog";
import { readUiStorageValue, sessionKey } from "../shared/ui-storage";

export function PixivArtworkDetail(
	props: ViewerDetailProps<PixivArtwork> & {
		related: (id: number) => JSX.Element;
		historyAction?: JSX.Element;
		viewingHistory?: PixivViewingHistoryProps & { ready: boolean };
		bookmarkAction?: (id: number, title: string) => JSX.Element;
		onSearchTag: (tag: string) => void;
		onOpenAuthor: (id: string, name: string) => void;
		apiBase: () => string;
		readingScope: readonly (string | number)[];
		animation: (id: number) => Promise<string>;
	},
) {
	return (
		<ViewerDetail {...props} provider="pixiv">
			{(post) => {
				const title = () =>
					post.title ||
					t("pixivScreen.pixivValue", { value0: String(post.id) });
				const [index, setIndex] = createSignal(0);
				const [showOriginal, setShowOriginal] = createSignal(false);
				const canRead = () => post.pages.length > 1 && !post.isAnimation;
				const readingKey = () =>
					sessionKey("solid-imager:pixiv-reading-position:v1:") +
					JSON.stringify([...props.readingScope, post.id]);
				onSettled(() => {
					if (!canRead()) return;
					try {
						const saved = Number(
							readUiStorageValue(sessionStorage, readingKey()),
						);
						if (
							Number.isInteger(saved) &&
							saved >= 0 &&
							saved < post.pages.length
						)
							setIndex(saved);
					} catch {
						return;
					}
				});
				function changePage(next: number) {
					if (next === index()) return;
					setShowOriginal(false);
					setIndex(next);
					if (!canRead()) return;
					try {
						sessionStorage.setItem(readingKey(), String(next));
					} catch {
						return;
					}
				}
				const [play, setPlay] = createSignal(false);
				const [historyOpen, setHistoryOpen] = createSignal(false);
				let pendingHistory = false;
				let moreActionsTrigger: HTMLButtonElement | undefined;
				const openPendingHistory = () => {
					if (!pendingHistory) return;
					pendingHistory = false;
					queueMicrotask(() => {
						if (moreActionsTrigger?.isConnected) setHistoryOpen(true);
					});
				};
				const page = () => post.pages[index()];
				const item = createMemo(() => pixivDownloadItem(post, index()));
				const source = createMemo<MediaViewerProps["source"]>(() => {
					if (play() && post.animation) {
						const id = post.id;
						const { animation } = props;
						return {
							type: "video",
							getUrl: () => animation(id),
							revokeUrl: (url) => URL.revokeObjectURL(url),
						};
					}
					const url = pixivImageHref(
						props.apiBase(),
						(showOriginal() && page().original) || page().preview,
					);
					return { type: "image", url };
				});
				return (
					<MediaDetailLayout
						switchDetailsOnMobile
						header={
							<ViewerToolbar
								{...props}
								title={title()}
								provider="pixiv"
								actions={
									<div class="flex flex-wrap items-center gap-2">
										<ViewerActions
											hideSourceLink
											item={item()}
											imports={props.imports}
											importLabel={
												post.animation
													? t("pixivArtworkDetail.addUgoiraToImportInbox")
													: t("pixivArtworkDetail.addThisImageToImportInbox")
											}
										/>
										<Show when={canRead()}>
											<PixivPageReader
												pages={post.pages}
												apiBase={props.apiBase()}
												title={title()}
												index={index()}
												onPageChange={changePage}
											/>
										</Show>
										{props.bookmarkAction?.(post.id, title())}
										<Show when={!props.viewingHistory}>
											{props.historyAction}
										</Show>
										<DropdownMenu placement="bottom-end">
											<DropdownMenuTrigger
												ref={(element: HTMLButtonElement) => {
													moreActionsTrigger = element;
												}}
												as={Button}
												variant="outline"
												size="sm"
												class="min-h-11 gap-1.5 bg-card md:h-9 md:min-h-9"
											>
												{t("mediaActions.moreActions")}
												<ChevronDown aria-hidden="true" size={14} />
											</DropdownMenuTrigger>
											<DropdownMenuContent
												class="workspace-theme min-w-48"
												onCloseAutoFocus={openPendingHistory}
											>
												<Show
													when={
														!post.isAnimation &&
														page().original &&
														page().original !== page().preview
													}
												>
													<DropdownMenuCheckboxItem
														class="min-h-11 sm:min-h-9"
														checked={showOriginal()}
														onChange={setShowOriginal}
													>
														{t("pixivArtworkDetail.viewOriginal")}
													</DropdownMenuCheckboxItem>
												</Show>
												<Show when={props.viewingHistory}>
													{(history) => (
														<DropdownMenuItem
															class="min-h-11 sm:min-h-9"
															disabled={!history().ready}
															onSelect={() => {
																pendingHistory = true;
															}}
														>
															<Clock3 aria-hidden="true" size={14} />
															{t("pixivViewingHistory.title")}
														</DropdownMenuItem>
													)}
												</Show>
												<DropdownMenuItem
													as="a"
													class="min-h-11 sm:min-h-9"
													href={`https://www.pixiv.net/artworks/${post.id}`}
													target="_blank"
													rel="noopener noreferrer"
												>
													<ExternalLink aria-hidden="true" size={14} />
													{t("pixivArtworkDetail.originalWork")}
												</DropdownMenuItem>
											</DropdownMenuContent>
										</DropdownMenu>
										<Show when={props.viewingHistory}>
											{(history) => (
												<Dialog
													open={historyOpen()}
													onOpenChange={setHistoryOpen}
												>
													<PixivViewingHistoryContent
														{...history()}
														onCloseAutoFocus={(event) => {
															event.preventDefault();
															moreActionsTrigger?.focus({
																preventScroll: true,
															});
														}}
													/>
												</Dialog>
											)}
										</Show>
									</div>
								}
							/>
						}
						viewer={
							<MediaViewer
								source={source()}
								fileName={title()}
								width={page().width}
								height={page().height}
							/>
						}
						related={props.related(post.id)}
						sidebar={
							<MediaDetailInspector label={t("pixivArtworkDetail.workDetails")}>
								<Show when={post.pages.length > 1}>
									<MediaMetadataSection
										title={t("pixivArtworkDetail.pagesInThisWork")}
									>
										<nav
											aria-label={t("pixivArtworkDetail.pagesInThisWork")}
											class="flex flex-wrap items-center gap-2"
										>
											<Button
												variant="outline"
												disabled={!index()}
												onClick={() => changePage(index() - 1)}
											>
												{t("pixivArtworkDetail.previousImage")}
											</Button>
											<span aria-live="polite" class="text-sm tabular-nums">
												{index() + 1} / {post.pages.length}
											</span>
											<Button
												variant="outline"
												disabled={index() + 1 >= post.pages.length}
												onClick={() => changePage(index() + 1)}
											>
												{t("pixivArtworkDetail.nextImage")}
											</Button>
										</nav>
										<Show when={!post.isAnimation}>
											<PixivPageImports
												artwork={post}
												apiBase={props.apiBase()}
												imports={props.imports}
											/>
										</Show>
									</MediaMetadataSection>
								</Show>
								<Show when={post.isAnimation}>
									<MediaMetadataSection title={t("pixivArtworkDetail.ugoira")}>
										<Show
											when={post.animation}
											fallback={
												<p class="text-muted-foreground text-sm">
													{t("pixivArtworkDetail.couldNotLoadUgoiraFrames")}
												</p>
											}
										>
											<Button
												variant="outline"
												onClick={() => setPlay(!play())}
											>
												{play()
													? t("pixivArtworkDetail.returnToPreviewImage")
													: t("pixivArtworkDetail.playUgoira")}
											</Button>
										</Show>
									</MediaMetadataSection>
								</Show>
								<MediaAuthorsSection>
									<MediaAuthorRow
										name={
											<Button
												variant="link"
												class="h-auto max-w-full whitespace-normal break-words p-0 text-left font-medium text-sm"
												onClick={() =>
													props.onOpenAuthor(post.userId, post.author)
												}
											>
												{post.author}
											</Button>
										}
									/>
								</MediaAuthorsSection>
								<Show when={post.tags.length}>
									<MediaMetadataSection title={t("pixivArtworkDetail.tags")}>
										<div class="flex flex-wrap gap-2">
											<For each={post.tags}>
												{(tag) => (
													<MediaTagBadge
														name={tag}
														variant="secondary"
														onSearch={() => props.onSearchTag(tag)}
														searchLabel={t(
															"danbooruPostDetail.searchForValue",
															{ value0: tag },
														)}
														copyLabel={t("pixivArtworkDetail.copyValue", {
															value0: tag,
														})}
													/>
												)}
											</For>
										</div>
									</MediaMetadataSection>
								</Show>
								<MediaFileInformation
									title={t("pixivArtworkDetail.workDetails")}
									rows={[
										[t("pixivArtworkDetail.workID"), post.id],
										[
											t("pixivArtworkDetail.posted"),
											formatMetadataDate(post.createdAt),
										],
										[
											t("collectionInspector.resolution"),
											`${page().width} × ${page().height}`,
										],
									]}
								/>
								<Show when={!item()}>
									<p class="py-4 text-muted-foreground text-xs">
										{t(
											"pixivArtworkDetail.thisImageCannotBeImportedBecauseItsOriginalIs",
										)}
									</p>
								</Show>
							</MediaDetailInspector>
						}
					/>
				);
			}}
		</ViewerDetail>
	);
}
