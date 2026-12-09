import ArrowDownUp from "@lucide/solid/icons/arrow-down-up";
import ChevronDown from "@lucide/solid/icons/chevron-down";
import CircleCheck from "@lucide/solid/icons/circle-check";
import Download from "@lucide/solid/icons/download";
import ExternalLink from "@lucide/solid/icons/external-link";
import Filter from "@lucide/solid/icons/funnel";
import Folder from "@lucide/solid/icons/folder";
import Grid3X3 from "@lucide/solid/icons/grid-3x3";
import List from "@lucide/solid/icons/list";
import Plus from "@lucide/solid/icons/plus";
import Search from "@lucide/solid/icons/search";
import Share2 from "@lucide/solid/icons/share-2";
import Trash2 from "@lucide/solid/icons/trash";
import X from "@lucide/solid/icons/x";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, Show } from "solid-js";
import { Badge } from "../../primitives/badge";
import { Button } from "../../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../../primitives/dialog";
import { Input } from "../../primitives/input";
import { Label } from "../../primitives/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "../../primitives/popover";
import type {
	DesignFilterState,
	FilterArrayKey,
	FilterToken,
	MockMedia,
	SearchMode,
} from "./mock-data";
import { FILTER_FIELDS, MOCK_IMPORT_POSTS } from "./mock-data";

export function MediaTile(props: {
	media: MockMedia;
	onSelect: () => void;
	selected: boolean;
}) {
	return (
		<button
			aria-label={`${props.media.name}を選択`}
			aria-pressed={props.selected ? "true" : "false"}
			class={`group relative aspect-landscape min-w-0 overflow-hidden rounded-md bg-muted text-left outline-none ring-offset-2 ring-offset-background transition focus-visible:ring-2 focus-visible:ring-ring ${
				props.selected ? "ring-2 ring-ring" : "hover:ring-1 hover:ring-border"
			}`}
			onClick={props.onSelect}
			type="button"
		>
			<img
				alt=""
				class="size-full object-cover transition duration-200 group-hover:scale-105"
				loading="lazy"
				referrerpolicy="no-referrer"
				src={props.media.src}
			/>
			<div class="absolute inset-x-0 bottom-0 flex items-end justify-between bg-gradient-to-t from-black/50 to-transparent px-2 pt-8 pb-2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
				<span class="truncate pr-2 font-medium text-label-sm text-white">
					{props.media.name}
				</span>
				<span class="rounded bg-black/65 px-1.5 py-0.5 font-medium text-label-xs text-white">
					{props.media.extension}
				</span>
			</div>
			<Show when={props.selected}>
				<span class="absolute top-2 left-2 flex size-6 items-center justify-center rounded-full bg-primary font-bold text-white text-xs shadow-sm">
					✓
				</span>
			</Show>
		</button>
	);
}

export function parseFilterValues(value: string) {
	return [
		...new Set(
			value
				.split(",")
				.map((part) => part.trim())
				.filter(Boolean),
		),
	];
}

export function DesignFilterField(props: {
	field: (typeof FILTER_FIELDS)[number];
	state: DesignFilterState;
	onChange: (key: FilterArrayKey, values: string[]) => void;
}) {
	const inputId = () => `design-filter-${props.field.key}`;
	const [draft, setDraft] = createSignal(
		props.state[props.field.key].join(", "),
	);
	let inputElement: HTMLInputElement | undefined;

	createEffect(
		() => props.state[props.field.key].join(", "),
		(canonicalValue) => {
			if (!inputElement?.matches(":focus")) setDraft(canonicalValue);
		},
	);

	return (
		<div class="space-y-1.5 sm:space-y-1">
			<Label class="font-medium text-foreground text-xs" for={inputId()}>
				{props.field.label}
			</Label>
			<Input
				class="h-9 min-h-9 border-border bg-white shadow-none focus-visible:ring-ring"
				id={inputId()}
				name={inputId()}
				onBlur={() => setDraft(props.state[props.field.key].join(", "))}
				onInput={(event) => {
					const value = event.currentTarget.value;
					setDraft(value);
					props.onChange(props.field.key, parseFilterValues(value));
				}}
				placeholder={props.field.placeholder}
				ref={(element) => {
					inputElement = element;
				}}
				value={draft()}
			/>
		</div>
	);
}

export function DesignFilterPopover(props: {
	filterCount: number;
	mode: SearchMode;
	onClear: () => void;
	onModeChange: (mode: SearchMode) => void;
	onValuesChange: (key: FilterArrayKey, values: string[]) => void;
	state: DesignFilterState;
}) {
	return (
		<Popover placement="bottom-end">
			<PopoverTrigger
				aria-label={`検索フィルター、${props.filterCount}件の条件`}
				as={Button}
				class="h-9 border-border bg-white px-3 text-foreground shadow-none"
				size="sm"
				variant="outline"
			>
				<Filter aria-hidden="true" size={15} />
				フィルター
				<Show when={props.filterCount > 0}>
					<span class="flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-label-xs text-white">
						{props.filterCount}
					</span>
				</Show>
			</PopoverTrigger>
			<PopoverContent class="w-popover-wide border-border bg-background p-0 shadow-xl">
				<div class="flex items-start justify-between border-border border-b px-4 py-3">
					<div>
						<h2 class="font-semibold text-foreground text-sm">
							検索フィルター
						</h2>
						<p class="mt-0.5 text-muted-foreground text-label-sm">
							検索バーと同じ条件を編集します
						</p>
					</div>
					<Button
						class="h-7 px-2 text-muted-foreground text-xs"
						onClick={props.onClear}
						size="sm"
						variant="ghost"
					>
						すべて解除
					</Button>
				</div>

				<div class="p-4">
					<fieldset>
						<legend class="mb-2 font-medium text-muted-foreground text-xs">
							検索モード
						</legend>
						<div class="grid grid-cols-2 rounded-md border border-border bg-white p-0.5">
							<For
								each={
									[
										["simple", "簡易"],
										["pro", "詳細"],
									] as const
								}
							>
								{([value, label]) => (
									<Button
										aria-pressed={props.mode === value ? "true" : "false"}
										class={`h-8 px-2 ${
											props.mode === value
												? "bg-muted text-primary hover:bg-muted-foreground"
												: "text-muted-foreground"
										}`}
										onClick={() => props.onModeChange(value)}
										size="sm"
										variant="ghost"
									>
										{label}
									</Button>
								)}
							</For>
						</div>
					</fieldset>

					<Show
						fallback={
							<div class="mt-4 rounded-md border border-border bg-white p-4 text-muted-foreground text-xs leading-5">
								{props.mode === "pro"
									? "詳細検索は条件ビルダーを別パネルで開き、この一覧レイアウトは維持します。"
									: "検索条件をここで確認し、一覧の並べ替えは維持します。"}
							</div>
						}
						when={props.mode === "simple"}
					>
						<div class="mt-4 space-y-4">
							<div class="space-y-3">
								<h3 class="font-medium text-muted-foreground text-xs">
									よく使う条件
								</h3>
								<div class="space-y-3">
									<For each={FILTER_FIELDS.filter((field) => field.primary)}>
										{(field) => (
											<DesignFilterField
												field={field}
												onChange={props.onValuesChange}
												state={props.state}
											/>
										)}
									</For>
								</div>
							</div>

							<div class="border-border border-t pt-4">
								<h3 class="mb-3 font-medium text-muted-foreground text-xs">
									追加条件
								</h3>
								<div class="space-y-3">
									<For each={FILTER_FIELDS.filter((field) => !field.primary)}>
										{(field) => (
											<DesignFilterField
												field={field}
												onChange={props.onValuesChange}
												state={props.state}
											/>
										)}
									</For>
								</div>
							</div>
						</div>
					</Show>
				</div>
			</PopoverContent>
		</Popover>
	);
}

export function DesignToolbar(props: {
	draft: string;
	filterTokens: FilterToken[];
	filters: DesignFilterState;
	mode: SearchMode;
	onClearFilters: () => void;
	onDraftChange: (value: string) => void;
	onDraftSubmit: () => void;
	onModeChange: (mode: SearchMode) => void;
	onRemoveToken: (token: FilterToken) => void;
	onValuesChange: (key: FilterArrayKey, values: string[]) => void;
	sourceName: string;
}) {
	return (
		<header class="border-border border-b bg-background px-4 py-3">
			<div class="mb-3 flex h-7 items-center gap-2 text-sm">
				<span class="text-muted-foreground">ライブラリ</span>
				<span class="text-muted-foreground">/</span>
				<strong class="min-w-0 truncate font-semibold text-foreground">
					{props.sourceName}
				</strong>
			</div>
			<div class="flex min-w-0 flex-wrap items-start gap-2">
				<form
					autocomplete="off"
					class="relative min-w-64 flex-1"
					onSubmit={(event) => {
						event.preventDefault();
						props.onDraftSubmit();
					}}
				>
					<Label class="sr-only" for="design-search-input">
						メディアを検索
					</Label>
					<Search
						aria-hidden="true"
						class="absolute top-4 left-3 text-muted-foreground"
						size={17}
					/>
					<div class="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-border bg-white py-1 pr-9 pl-9 shadow-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1">
						<For each={props.filterTokens.slice(0, 4)}>
							{(token) => (
								<span
									class={`inline-flex h-6 max-w-52 items-center gap-1 rounded px-1.5 font-medium text-label-sm ${
										token.destructive
											? "bg-muted text-destructive"
											: "bg-muted text-primary"
									}`}
								>
									<span class="truncate">
										{token.prefix}:{token.value}
									</span>
									<button
										aria-label={`${token.prefix}:${token.value}を解除`}
										class="flex size-4 shrink-0 items-center justify-center rounded hover:bg-black/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
										onClick={() => props.onRemoveToken(token)}
										type="button"
									>
										<X aria-hidden="true" size={11} />
									</button>
								</span>
							)}
						</For>
						<Show when={props.filterTokens.length > 4}>
							<span class="inline-flex h-6 items-center rounded bg-muted px-2 font-medium text-muted-foreground text-label-sm">
								ほか{props.filterTokens.length - 4}件
							</span>
						</Show>
						<Input
							class="h-7 min-h-7 min-w-44 flex-1 border-0 bg-transparent px-1 py-0 text-sm shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
							autocomplete="off"
							enterkeyhint="search"
							id="design-search-input"
							onInput={(event) =>
								props.onDraftChange(event.currentTarget.value)
							}
							placeholder="検索、または tag: / author: / ip: …"
							value={props.draft}
						/>
					</div>
					<kbd class="absolute top-2 right-2 rounded border border-border bg-muted px-1.5 py-0.5 text-muted-foreground text-label-xs">
						/
					</kbd>
				</form>
				<DesignFilterPopover
					filterCount={props.filterTokens.length}
					mode={props.mode}
					onClear={props.onClearFilters}
					onModeChange={props.onModeChange}
					onValuesChange={props.onValuesChange}
					state={props.filters}
				/>
				<Button
					class="h-9 border-border bg-white px-3 shadow-none"
					size="sm"
					variant="outline"
				>
					<ArrowDownUp aria-hidden="true" size={15} />
					作成日・降順
					<ChevronDown aria-hidden="true" size={13} />
				</Button>
				<div class="flex rounded-md border border-border bg-white p-0.5">
					<Button
						aria-label="グリッド表示"
						class="size-8 bg-primary p-0 text-white hover:bg-primary"
						size="icon"
					>
						<Grid3X3 aria-hidden="true" size={15} />
					</Button>
					<Button
						aria-label="リスト表示"
						class="size-8 p-0 text-muted-foreground"
						size="icon"
						variant="ghost"
					>
						<List aria-hidden="true" size={15} />
					</Button>
				</div>
			</div>
		</header>
	);
}

export function InspectorAction(props: {
	children: JSX.Element;
	destructive?: boolean;
	icon: JSX.Element;
}) {
	return (
		<Button
			class={`h-8 w-full justify-start px-1 font-normal ${props.destructive ? "text-destructive hover:text-destructive" : "text-muted-foreground"}`}
			size="sm"
			variant="ghost"
		>
			{props.icon}
			{props.children}
		</Button>
	);
}

export function DesignInspector(props: {
	media: MockMedia;
	onOpenDetail: () => void;
}) {
	return (
		<aside
			aria-label="メディア情報"
			class="min-h-0 overflow-y-auto overscroll-contain border-border border-l bg-background"
		>
			<div class="sticky top-0 z-10 flex h-12 items-center border-border border-b bg-background/95 px-4 backdrop-blur-sm">
				<h2 class="flex-1 font-semibold text-foreground text-sm">
					選択中のメディア
				</h2>
				<Button
					aria-label="インスペクターを閉じる"
					class="size-8 p-0 text-muted-foreground"
					size="icon"
					variant="ghost"
				>
					<X aria-hidden="true" size={15} />
				</Button>
			</div>

			<div class="p-4">
				<img
					alt={props.media.name}
					class="aspect-landscape w-full rounded-md bg-muted object-contain"
					referrerpolicy="no-referrer"
					src={props.media.src}
				/>
				<div class="border-border border-b py-4">
					<h1 class="break-words font-semibold text-foreground text-sm">
						{props.media.name}
					</h1>
					<p class="mt-1 text-muted-foreground text-xs">
						{props.media.extension} ・ {props.media.size} ・{" "}
						{props.media.resolution}
					</p>
				</div>

				<dl class="grid grid-cols-thumbnail-content gap-x-3 gap-y-2.5 border-border border-b py-4 text-xs">
					<dt class="text-muted-foreground">Source</dt>
					<dd class="flex min-w-0 items-center gap-2 text-foreground">
						<Folder aria-hidden="true" size={14} />
						<span class="truncate">File System / Assets</span>
					</dd>
					<dt class="text-muted-foreground">Created</dt>
					<dd class="text-foreground">May 10, 2026</dd>
				</dl>

				<section class="border-border border-b py-4">
					<div class="mb-2 flex items-center justify-between">
						<h2 class="font-medium text-muted-foreground text-xs">Tags</h2>
						<Button
							aria-label="タグを追加"
							class="size-7 p-0"
							size="icon"
							variant="ghost"
						>
							<Plus aria-hidden="true" size={14} />
						</Button>
					</div>
					<div class="flex flex-wrap gap-1.5">
						<For each={props.media.tags}>
							{(tag) => (
								<Badge
									class="border-0 bg-muted px-2 py-1 font-normal text-muted-foreground"
									variant="secondary"
								>
									{tag}
								</Badge>
							)}
						</For>
					</div>
				</section>

				<section class="border-border border-b py-4">
					<div class="mb-2 flex items-center justify-between">
						<h2 class="font-medium text-muted-foreground text-xs">Relations</h2>
						<Button
							aria-label="関連付けを編集"
							class="size-7 p-0"
							size="icon"
							variant="ghost"
						>
							<Plus aria-hidden="true" size={14} />
						</Button>
					</div>
					<div class="space-y-2 text-xs">
						<div class="flex items-center justify-between gap-3">
							<span class="text-muted-foreground">Character</span>
							<Badge class="border-0 bg-muted font-normal" variant="secondary">
								Hanami Ume
							</Badge>
						</div>
						<div class="flex items-center justify-between gap-3">
							<span class="text-muted-foreground">Project</span>
							<Badge class="border-0 bg-muted font-normal" variant="secondary">
								Summer Visuals
							</Badge>
						</div>
					</div>
				</section>

				<section class="py-4">
					<Button
						class="mb-3 h-9 w-full bg-primary hover:bg-primary"
						onClick={props.onOpenDetail}
						size="sm"
					>
						<ExternalLink aria-hidden="true" size={14} />
						個別画面を開く
					</Button>
					<details class="group">
						<summary class="flex min-h-9 cursor-pointer list-none items-center justify-between rounded-md px-2 font-medium text-muted-foreground text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
							その他の操作
							<ChevronDown
								aria-hidden="true"
								class="transition-transform group-open:rotate-180 motion-reduce:transition-none"
								size={14}
							/>
						</summary>
						<div class="mt-1">
							<InspectorAction icon={<Download aria-hidden="true" size={14} />}>
								Download
							</InspectorAction>
							<InspectorAction icon={<Share2 aria-hidden="true" size={14} />}>
								Share
							</InspectorAction>
							<InspectorAction icon={<Folder aria-hidden="true" size={14} />}>
								Move to…
							</InspectorAction>
							<InspectorAction
								destructive
								icon={<Trash2 aria-hidden="true" size={14} />}
							>
								Delete
							</InspectorAction>
						</div>
					</details>
				</section>
			</div>
		</aside>
	);
}

export function ImportInboxDialog(props: {
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const allIds = () => new Set(MOCK_IMPORT_POSTS.map((post) => post.id));
	const [selectedIds, setSelectedIds] = createSignal(allIds());

	createEffect(
		() => (props.open ? allIds() : undefined),
		(ids) => {
			if (ids) setSelectedIds(ids);
		},
	);

	const togglePost = (id: string) => {
		const next = new Set(selectedIds());
		if (next.has(id)) next.delete(id);
		else next.add(id);
		setSelectedIds(next);
	};
	const allSelected = () => selectedIds().size === MOCK_IMPORT_POSTS.length;

	return (
		<Dialog onOpenChange={props.onOpenChange} open={props.open}>
			<DialogContent class="grid max-w-5xl grid-rows-dialog-layout gap-0 overflow-hidden p-0">
				<DialogHeader class="border-border border-b px-5 py-4 pr-12 sm:px-6 sm:py-5 sm:pr-12">
					<DialogTitle>Import inbox</DialogTitle>
					<DialogDescription>
						ブラウザ拡張から届いた投稿を確認し、取り込むメディアを選択します。
					</DialogDescription>
				</DialogHeader>

				<div class="flex flex-col gap-3 border-border border-b bg-muted px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
					<div class="flex items-center gap-2">
						<span class="text-muted-foreground text-xs">Import to</span>
						<Button
							class="h-9 min-w-44 justify-between bg-white"
							variant="outline"
						>
							Local assets
							<ChevronDown aria-hidden="true" size={14} />
						</Button>
					</div>
					<div class="flex items-center justify-between gap-3 sm:justify-end">
						<p class="text-muted-foreground text-xs">
							{selectedIds().size} of {MOCK_IMPORT_POSTS.length} selected
						</p>
						<Button
							aria-pressed={allSelected() ? "true" : "false"}
							class="h-8 px-2 text-xs"
							onClick={() =>
								setSelectedIds(allSelected() ? new Set<string>() : allIds())
							}
							variant="ghost"
						>
							{allSelected() ? "Clear all" : "Select all"}
						</Button>
					</div>
				</div>

				<div class="overflow-y-auto overscroll-contain px-5 py-4 sm:px-6 scrollbar-stable">
					<ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
						<For each={MOCK_IMPORT_POSTS}>
							{(post) => (
								<li>
									<button
										aria-label={`Select post ${post.id}`}
										aria-pressed={selectedIds().has(post.id) ? "true" : "false"}
										class={`group relative w-full overflow-hidden rounded-md border bg-white text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
											selectedIds().has(post.id)
												? "border-primary ring-1 ring-ring"
												: "border-border hover:border-border"
										}`}
										onClick={() => togglePost(post.id)}
										type="button"
									>
										<div class="relative aspect-square overflow-hidden bg-muted">
											<img
												alt=""
												class="size-full object-cover transition-transform duration-200 group-hover:scale-105 motion-reduce:transition-none"
												height="320"
												loading="lazy"
												referrerpolicy="no-referrer"
												src={post.media.src}
												width="320"
											/>
											<span
												class={`absolute top-2 right-2 flex size-6 items-center justify-center rounded-full border shadow-sm ${
													selectedIds().has(post.id)
														? "border-primary bg-primary text-white"
														: "border-white/80 bg-white/90 text-transparent"
												}`}
											>
												<CircleCheck aria-hidden="true" size={15} />
											</span>
										</div>
										<div class="p-3">
											<strong class="block truncate font-medium text-foreground text-sm">
												{post.author}
											</strong>
											<span class="mt-0.5 block truncate text-muted-foreground text-xs">
												{post.source} · {post.media.name}
											</span>
										</div>
									</button>
								</li>
							)}
						</For>
					</ul>
				</div>

				<DialogFooter class="border-border border-t px-5 py-4 sm:px-6">
					<Button
						class="mr-auto text-destructive"
						disabled={selectedIds().size === 0}
						variant="ghost"
					>
						<Trash2 aria-hidden="true" size={15} />
						Delete selected
					</Button>
					<Button onClick={() => props.onOpenChange(false)} variant="outline">
						Cancel
					</Button>
					<Button
						disabled={selectedIds().size === 0}
						onClick={() => props.onOpenChange(false)}
					>
						Import {selectedIds().size > 0 ? selectedIds().size : ""}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
