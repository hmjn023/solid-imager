import { Button } from "../primitives/button";
import { getErrorMessage } from "@solid-imager/core/utils";
import { t } from "@solid-imager/i18n";
import { useQuery } from "@tanstack/solid-query";
import type { Accessor, ParentProps } from "solid-js";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, Show, Loading } from "solid-js";
import { Badge, type BadgeProps } from "../primitives/badge";
import { ClipboardCopy } from "../primitives/clipboard-copy";
import {
	TextField,
	TextFieldLabel,
	TextFieldTextArea,
} from "../primitives/text-field";
import { toast } from "../primitives/toast";
import {
	plainTagWikiText,
	tagDictionaryDetailQuery,
	type TagDictionaryLookup,
} from "../search/tag-dictionary-browser";
import { Tooltip, TooltipContent, TooltipTrigger } from "../primitives/tooltip";

export function MediaDescriptionSection(props: {
	description: string | null | undefined;
	editing: boolean;
	onEditingChange: (editing: boolean) => void;
	onDirtyChange?: (dirty: boolean) => void;
	onSave: (description: string) => void | Promise<void>;
	disabled?: boolean;
}) {
	const [saving, setSaving] = createSignal(false);
	const [draft, setDraft] = createSignal("");
	const dirty = () => props.editing && draft() !== (props.description ?? "");

	createEffect(
		() => ({ onDirtyChange: props.onDirtyChange, dirty: dirty() }),
		({ onDirtyChange, dirty }) => {
			onDirtyChange?.(dirty);
		},
	);

	const handleSave = async () => {
		if (saving()) return;
		setSaving(true);
		try {
			await props.onSave(draft());
			props.onEditingChange(false);
		} catch (error) {
			toast.error(
				t("mediaSidebar.failedToUpdateDescriptionValue", {
					value0: String(getErrorMessage(error)),
				}),
			);
		} finally {
			setSaving(false);
		}
	};

	const handleCancel = () => {
		if (saving()) return;
		setDraft(props.description ?? "");
		props.onEditingChange(false);
	};

	return (
		<div class="space-y-2">
			<div class="flex items-start justify-between gap-2">
				<h2 class="font-semibold text-sm">{t("labels.description")}</h2>
				<Show when={!props.editing}>
					<Button
						class="min-h-11 @[50rem]/detail:min-h-8"
						size="sm"
						variant="outline"
						disabled={props.disabled}
						onClick={() => {
							setDraft(props.description ?? "");
							props.onEditingChange(true);
						}}
						type="button"
					>
						{t("actions.edit")}
					</Button>
				</Show>
			</div>
			<Show
				fallback={
					<div class="rounded-md bg-muted p-3 text-muted-foreground text-sm italic">
						{t("labels.noDescription")}
					</div>
				}
				when={props.editing || props.description}
			>
				<Show
					fallback={
						<div class="whitespace-pre-wrap rounded-md bg-muted p-3 text-sm">
							{props.description}
						</div>
					}
					when={props.editing}
				>
					<TextField disabled={saving()} onChange={setDraft} value={draft()}>
						<TextFieldLabel class="sr-only">
							{t("labels.description")}
						</TextFieldLabel>
						<TextFieldTextArea
							class="scroll-mb-24 text-base sm:text-sm"
							disabled={saving()}
							placeholder={t("mediaSidebar.enterDescription")}
							rows={6}
						/>
					</TextField>
					<div class="sticky bottom-0 z-10 -mx-3 flex flex-col gap-2 border-t bg-background px-3 py-3 sm:-mx-4 sm:px-4 @[50rem]/detail:static @[50rem]/detail:mx-0 @[50rem]/detail:flex-row @[50rem]/detail:border-0 @[50rem]/detail:bg-transparent @[50rem]/detail:p-0">
						<Button
							aria-busy={saving()}
							class="min-h-11 w-full @[50rem]/detail:min-h-8 @[50rem]/detail:w-auto"
							disabled={saving()}
							onClick={() => {
								void handleSave();
							}}
							size="sm"
						>
							{saving() ? t("status.saving") : t("actions.save")}
						</Button>
						<Button
							class="min-h-11 w-full @[50rem]/detail:min-h-8 @[50rem]/detail:w-auto"
							disabled={saving()}
							onClick={handleCancel}
							size="sm"
							variant="outline"
						>
							{t("actions.cancel")}
						</Button>
					</div>
				</Show>
			</Show>
		</div>
	);
}

export function MediaMetadataSection(
	props: ParentProps<{ title: string; action?: JSX.Element }>,
) {
	return (
		<div class="space-y-2">
			<div class="flex items-center justify-between gap-2">
				<h2 class="font-semibold text-sm">{props.title}</h2>
				{props.action}
			</div>
			{props.children}
		</div>
	);
}

export type RelationDisplayItem = {
	id: string;
	name: string;
	title?: string;
};

export type RelationDisplayGroup = {
	title: string;
	items: Accessor<ReadonlyArray<RelationDisplayItem>>;
	preserveCase: boolean;
};

export function MediaRelationsSection(props: {
	action: JSX.Element;
	groups: ReadonlyArray<RelationDisplayGroup>;
}) {
	return (
		<div class="space-y-4">
			<div class="flex items-center justify-between">
				<h2 class="font-semibold text-sm">{t("mediaSidebar.relations")}</h2>
				{props.action}
			</div>
			<For each={props.groups}>
				{(group) => (
					<div class="space-y-2">
						<h3 class="font-semibold text-sm">{group.title}</h3>
						<div class="flex flex-wrap gap-2">
							<For each={group.items()} keyed={(item) => item.id}>
								{(item) => (
									<Badge variant="secondary" title={item().title}>
										{item().name}
									</Badge>
								)}
							</For>
							<Show when={group.items().length === 0}>
								<span class="text-muted-foreground text-sm italic">
									{t("mediaSidebar.noValueAssociated", {
										value0: group.preserveCase
											? group.title
											: group.title.toLowerCase(),
									})}
								</span>
							</Show>
						</div>
					</div>
				)}
			</For>
		</div>
	);
}

export type PositiveTagDisplayItem = {
	id: string;
	name: string;
	source: string;
	sourceTitle?: string;
};

export function MediaPositiveTagsSection(props: {
	tags: ReadonlyArray<PositiveTagDisplayItem>;
	action: JSX.Element;
	onSearchTag?: (tagName: string) => void;
	wikiLookup?: WikiLookup;
}) {
	return (
		<MediaMetadataSection
			title={t("mediaSidebar.positiveTags")}
			action={props.action}
		>
			<Show when={props.tags.length === 0}>
				<span class="text-muted-foreground text-sm italic">
					{t("mediaSidebar.noPositiveTags")}
				</span>
			</Show>
			<div class="flex flex-wrap gap-2">
				<For each={props.tags}>
					{(tag) => (
						<MediaTagBadge
							class={
								tag.source === "AI"
									? "border-input bg-info text-info-foreground"
									: tag.source === "comfyui_workflow"
										? "border-input bg-accent text-primary"
										: undefined
							}
							onSearch={
								props.onSearchTag
									? () => props.onSearchTag?.(tag.name)
									: undefined
							}
							title={
								tag.sourceTitle ??
								t("mediaSidebar.sourceValue", {
									value0: String(tag.source),
								})
							}
							variant={tag.source === "AI" ? "outline" : "default"}
							name={tag.name}
							wikiLookup={props.wikiLookup}
						/>
					)}
				</For>
			</div>
		</MediaMetadataSection>
	);
}

export function MediaAuthorsSection(props: ParentProps) {
	return (
		<MediaMetadataSection title={t("labels.authors")}>
			<ul class="space-y-1">{props.children}</ul>
		</MediaMetadataSection>
	);
}

export function MediaAuthorRow(
	props: ParentProps<{ name: JSX.Element; accountId?: string | null }>,
) {
	return (
		<li>
			<div class="flex min-w-0 items-center gap-2">
				<span class="break-words font-medium">{props.name}</span>
				<Show when={props.accountId}>
					<span class="break-all text-muted-foreground text-xs">
						({props.accountId})
					</span>
				</Show>
			</div>
			{props.children}
		</li>
	);
}

type WikiLookup = TagDictionaryLookup["dictionaryDetail"];
// The focusable badge groups its tag label with the independent copy control.
const WIKI_TRIGGER_PROPS = { role: "group", tabIndex: 0 } as const;

function MediaTagWikiPreview(props: {
	name: string;
	lookup: WikiLookup;
	source?: string;
}) {
	const detail = useQuery(() => ({
		...tagDictionaryDetailQuery(props.lookup, props.name),
		retry: false,
	}));
	const excerpt = () => {
		const body = readQueryData(detail)?.body;
		if (!body) return null;
		return (
			plainTagWikiText(body)
				.split(/\n\s*\n/u)
				.map((part) => part.trim())
				.find(Boolean) ?? null
		);
	};
	return (
		<div class="space-y-1 break-words">
			<p class="font-semibold">
				{readQueryData(detail)?.japanese ?? props.name}
			</p>
			<Show when={detail.isError}>
				<p class="text-muted-foreground">{t("tagDictionary.detailError")}</p>
			</Show>
			<Show when={!detail.isError}>
				<p class="line-clamp-5">
					{excerpt() ??
						t(
							detail.isFetching
								? "status.loading"
								: "tagDictionary.noDescription",
						)}
				</p>
			</Show>
			<Show when={props.source}>
				<p class="text-muted-foreground text-xs">{props.source}</p>
			</Show>
		</div>
	);
}

export function MediaTagBadge(
	props: Pick<BadgeProps, "variant" | "class" | "title"> & {
		name: string;
		copyLabel?: string;
		onSearch?: () => void;
		searchLabel?: string;
		wikiLookup?: WikiLookup;
	},
) {
	const [wikiOpen, setWikiOpen] = createSignal(false);
	const badgeProps = () => ({
		class: [
			"max-w-full break-all",
			props.class,
			{ "cursor-help": !!props.wikiLookup },
		],
		variant: props.variant,
	});
	const searchLabel = () =>
		props.searchLabel ??
		t("mediaSidebar.searchTagValue", { value0: props.name });
	const contents = () => (
		<>
			<Show when={props.onSearch} fallback={props.name}>
				<Button
					aria-label={searchLabel()}
					type="button"
					variant="link"
					class="h-auto min-w-0 whitespace-normal wrap-anywhere p-0 text-left font-semibold text-inherit text-xs focus-visible:ring-2 focus-visible:ring-ring"
					title={searchLabel()}
					onClick={() => props.onSearch?.()}
				>
					{props.name}
				</Button>
			</Show>
			<ClipboardCopy
				compact
				class="ml-1.5 shrink-0 p-0.5"
				iconSize={12}
				text={props.name}
				label={props.copyLabel}
			/>
		</>
	);
	return (
		<Show
			when={props.wikiLookup}
			fallback={
				<Badge {...badgeProps()} title={props.title || undefined}>
					{contents()}
				</Badge>
			}
		>
			{(lookup) => (
				<Tooltip openDelay={350} placement="top" onOpenChange={setWikiOpen}>
					<TooltipTrigger
						as={Badge}
						{...badgeProps()}
						{...WIKI_TRIGGER_PROPS}
						aria-label={props.name}
					>
						{contents()}
					</TooltipTrigger>
					<TooltipContent class="w-popover-small px-3 py-2">
						{/* Keep the media inspector mounted while the Wiki request resolves. */}
						<Show when={wikiOpen()}>
							<Loading fallback={<p>{t("status.loading")}</p>}>
								<MediaTagWikiPreview
									name={props.name}
									lookup={lookup()}
									source={
										typeof props.title === "string" ? props.title : undefined
									}
								/>
							</Loading>
						</Show>
					</TooltipContent>
				</Tooltip>
			)}
		</Show>
	);
}

import { readQueryData } from "../shared/query-state";
