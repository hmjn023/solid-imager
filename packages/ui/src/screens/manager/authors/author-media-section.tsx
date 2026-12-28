import type { AuthorMediaPage } from "@solid-imager/core/authors";
import { t } from "@solid-imager/i18n";
import { For, Show } from "solid-js";
import { ErrorState } from "../../../primitives/async-state";
import { Button } from "../../../primitives/button";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../../../primitives/checkbox";
import { Label } from "../../../primitives/label";
import { ManagedThumbnailImage } from "../../../media/managed-thumbnail-image";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "../../../primitives/select";
import type { AuthorManagementActions } from "../authors.types";
import { ManagerTableSkeleton } from "../entity-panel";
import type { AuthorConfirmationAction } from "./author-dialogs";
import { authorLabel } from "./author-picker";

export function AuthorMediaSection(props: {
	actions: AuthorManagementActions;
	sources: { id: string; name: string }[];
	mediaSourceId: string | undefined;
	mediaPage: AuthorMediaPage | undefined;
	isPending: boolean;
	isError: boolean;
	isFetching: boolean;
	offset: number;
	selected: Set<string>;
	hasTarget: boolean;
	busy: boolean;
	onChangeMediaSource: (sourceId: string | undefined) => void;
	onRetryMedia: () => void;
	onReloadList: () => void;
	onSelectPage: (ids: string[]) => void;
	onClearSelection: () => void;
	onToggleItem: (id: string, checked: boolean) => void;
	onPreviousPage: () => void;
	onNextPage: () => void;
	onRequestAction: (action: AuthorConfirmationAction) => void;
}) {
	const allSources = { id: "__all__", name: t("labels.allSources") };

	return (
		<>
			<div class="max-w-sm">
				<Label>{t("labels.targetSource")}</Label>
				<Select
					options={[allSources, ...props.sources]}
					optionValue="id"
					optionTextValue="name"
					value={
						props.sources.find((value) => value.id === props.mediaSourceId) ??
						allSources
					}
					disabled={props.busy}
					onChange={(value) => {
						props.onChangeMediaSource(
							value?.id === allSources.id ? undefined : value?.id,
						);
					}}
					itemComponent={(item) => (
						<SelectItem item={item.item}>{item.item.rawValue.name}</SelectItem>
					)}
				>
					<SelectTrigger aria-label={t("labels.targetSource")}>
						<SelectValue<{ id: string; name: string }>>
							{(state) => state.selectedOption()?.name}
						</SelectValue>
					</SelectTrigger>
					<SelectContent />
				</Select>
			</div>
			<Show when={props.isPending}>
				<ManagerTableSkeleton label={t("authors.loadingMedia")} />
			</Show>
			<Show when={props.isError}>
				<ErrorState
					title={t("authors.couldNotLoadMedia")}
					onRetry={props.onRetryMedia}
				/>
			</Show>
			<Show when={props.mediaPage}>
				{(page) => (
					<>
						<div class="flex flex-wrap items-center gap-2">
							<p class="mr-auto text-sm">
								{t("authors.valueTotalValueSelected", {
									value0: String(page().total),
									value1: String(props.selected.size),
								})}
							</p>
							<Button
								variant="outline"
								disabled={props.busy}
								onClick={props.onReloadList}
							>
								{t("authors.reloadList")}
							</Button>
							<Button
								variant="outline"
								disabled={props.busy || !page().items.length}
								onClick={() =>
									props.onSelectPage(page().items.map((item) => item.id))
								}
							>
								{t("authors.selectThisPage")}
							</Button>
							<Button
								variant="ghost"
								disabled={props.busy}
								onClick={props.onClearSelection}
							>
								{t("actions.clearSelection")}
							</Button>
						</div>
						<Show when={page().items.length === 0}>
							<p class="py-4 text-sm text-muted-foreground">
								{t("authors.noMediaIsAssociatedWithThisAuthor")}
							</p>
						</Show>
						<div class="divide-y border-y">
							<For each={page().items}>
								{(item) => (
									<div class="relative isolate flex min-w-0 gap-3 py-3 has-[[data-checked]]:bg-accent">
										<Checkbox
											stretchToParent
											checked={props.selected.has(item.id)}
											disabled={props.busy}
											onChange={(checked) =>
												props.onToggleItem(item.id, checked)
											}
											class="flex min-h-11 items-center"
										>
											<CheckboxControl />
											<CheckboxLabel class="contents">
												<span class="sr-only">
													{t("sourceMediaGrid.selectValue", {
														value0: String(item.fileName),
													})}
												</span>
											</CheckboxLabel>
										</Checkbox>
										<ManagedThumbnailImage
											alt={item.fileName}
											releaseUrl={props.actions.releaseThumbnailUrl}
											src={props.actions.thumbnailUrl(
												item.mediaSourceId,
												item.id,
											)}
											loading="lazy"
											class="h-16 w-20 shrink-0 rounded-md object-cover"
										/>
										<div class="min-w-0 flex-1 space-y-1">
											<p class="break-words font-medium text-sm">
												{item.fileName}
											</p>
											<p class="break-words text-xs text-muted-foreground">
												{t("authors.currentAuthorValueValue", {
													value1: String(
														item.authors.map(authorLabel).join(" / "),
													),
												})}
											</p>
											<For
												each={item.sourceUrls.filter((url) =>
													/^https?:\/\//.test(url),
												)}
											>
												{(url) => (
													<a
														class="relative z-20 block w-fit max-w-full break-all text-xs text-primary underline"
														href={url}
														target="_blank"
														rel="noopener noreferrer"
													>
														{url}
													</a>
												)}
											</For>
										</div>
									</div>
								)}
							</For>
						</div>
						<div class="flex flex-wrap items-center justify-between gap-2">
							<Button
								variant="outline"
								disabled={props.busy || props.offset === 0}
								onClick={props.onPreviousPage}
							>
								{t("jobsScreen.previousPage")}
							</Button>
							<span class="text-xs">
								{page().total ? props.offset + 1 : 0}–
								{props.offset + page().items.length} / {page().total}
							</span>
							<Button
								variant="outline"
								disabled={props.busy || props.offset + 50 >= page().total}
								onClick={props.onNextPage}
							>
								{t("jobsScreen.nextPage")}
							</Button>
						</div>
					</>
				)}
			</Show>
			<div class="flex flex-wrap gap-2 border-t pt-4">
				<Button
					disabled={
						props.busy ||
						!props.selected.size ||
						!props.hasTarget ||
						props.isFetching
					}
					onClick={() => props.onRequestAction("correct")}
				>
					{t("authors.reassignSelectedMediaToAnotherAuthor")}
				</Button>
				<Button
					variant="outline"
					disabled={props.busy || !props.selected.size || props.isFetching}
					onClick={() => props.onRequestAction("remove")}
				>
					{t("authors.removeThisAuthorFromSelectedMedia")}
				</Button>
				<Button
					variant="outline"
					disabled={props.busy || !props.hasTarget}
					onClick={() => props.onRequestAction("merge")}
				>
					{t("authors.mergeThisAuthorIntoTheDestination")}
				</Button>
			</div>
		</>
	);
}
