import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { Badge } from "../../primitives/badge";
import { Button } from "../../primitives/button";
import type { ScreenLayoutKind } from "./mock-data";

export function PatternCard(props: {
	children: JSX.Element;
	description: string;
	label: string;
	title: string;
}) {
	return (
		<article class="flex min-h-64 flex-col rounded-lg border border-border bg-white p-5 shadow-sm">
			<div class="mb-5">
				<Badge
					class="mb-3 border-0 bg-muted font-medium text-muted-foreground text-label-xs"
					variant="secondary"
				>
					{props.label}
				</Badge>
				<h2 class="font-semibold text-foreground text-base">{props.title}</h2>
				<p class="mt-2 text-muted-foreground text-xs leading-5">
					{props.description}
				</p>
			</div>
			<div class="mt-auto">{props.children}</div>
		</article>
	);
}

export const SCREEN_LAYOUT_OPTIONS: Array<{
	description: string;
	label: string;
	value: ScreenLayoutKind;
}> = [
	{
		description: "検索・選択・比較",
		label: "Collection",
		value: "collection",
	},
	{ description: "単体を大きく見る", label: "Detail", value: "detail" },
	{
		description: "行単位で管理する",
		label: "Management",
		value: "management",
	},
	{ description: "設定を順に編集する", label: "Settings", value: "settings" },
];

const PREVIEW_ITEMS = Array.from({ length: 12 }, (_, index) => index);
const PREVIEW_ROWS = Array.from({ length: 6 }, (_, index) => index);

function CollectionLayoutPreview() {
	return (
		<div class="flex size-full min-h-0 flex-col" aria-hidden="true">
			<div class="flex h-14 shrink-0 items-center gap-3 border-border border-b px-4">
				<div class="h-8 min-w-0 flex-1 rounded-md border border-border bg-white" />
				<div class="h-8 w-24 rounded-md bg-primary" />
			</div>
			<div class="flex h-10 shrink-0 items-center justify-between border-border border-b px-4">
				<div class="h-2.5 w-20 rounded-full bg-muted-foreground" />
				<div class="flex gap-2">
					<div class="size-6 rounded bg-muted-foreground" />
					<div class="size-6 rounded bg-muted" />
				</div>
			</div>
			<div class="grid min-h-0 flex-1 grid-cols-1 2xl:grid-cols-workspace-sidebar">
				<div class="grid min-h-0 grid-cols-3 content-start gap-2 overflow-hidden p-3 sm:grid-cols-4">
					<For each={PREVIEW_ITEMS}>
						{(index) => (
							<div
								class={`aspect-landscape rounded ${
									index === 0
										? "bg-accent ring-2 ring-ring"
										: "bg-muted-foreground"
								}`}
							/>
						)}
					</For>
				</div>
				<div class="hidden border-border border-l bg-white p-4 2xl:block">
					<div class="aspect-landscape w-full rounded bg-muted-foreground" />
					<div class="mt-4 h-3 w-4/5 rounded-full bg-foreground" />
					<div class="mt-2 h-2 w-3/5 rounded-full bg-muted-foreground" />
					<div class="mt-5 space-y-2">
						<div class="h-7 rounded bg-muted" />
						<div class="h-7 rounded bg-muted" />
					</div>
				</div>
			</div>
		</div>
	);
}

function DetailLayoutPreview() {
	return (
		<div class="flex size-full min-h-0 flex-col" aria-hidden="true">
			<div class="flex h-14 shrink-0 items-center justify-between border-border border-b px-4">
				<div class="flex items-center gap-3">
					<div class="size-7 rounded bg-muted" />
					<div class="h-3 w-36 rounded-full bg-foreground" />
				</div>
				<div class="h-8 w-20 rounded-md border border-border bg-white" />
			</div>
			<div class="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-compact-sidebar">
				<div class="flex min-h-72 items-center justify-center bg-muted p-6">
					<div class="aspect-landscape max-h-full w-full max-w-xl rounded-sm bg-muted-foreground shadow-sm" />
				</div>
				<div class="hidden overflow-hidden border-border border-l bg-white p-4 lg:block">
					<div class="h-3 w-4/5 rounded-full bg-foreground" />
					<div class="mt-2 h-2 w-2/5 rounded-full bg-muted-foreground" />
					<div class="mt-5 grid gap-2">
						<div class="h-8 rounded bg-primary" />
						<div class="h-8 rounded border border-border" />
					</div>
					<div class="mt-6 space-y-3 border-border border-t pt-4">
						<For each={PREVIEW_ROWS.slice(0, 4)}>
							{() => <div class="h-7 rounded bg-muted" />}
						</For>
					</div>
				</div>
			</div>
		</div>
	);
}

function ManagementLayoutPreview() {
	return (
		<div class="flex size-full min-h-0 flex-col" aria-hidden="true">
			<div class="flex min-h-16 shrink-0 items-center justify-between gap-4 border-border border-b px-4">
				<div>
					<div class="h-3 w-28 rounded-full bg-foreground" />
					<div class="mt-2 h-2 w-44 rounded-full bg-muted-foreground" />
				</div>
				<div class="h-8 w-24 rounded-md bg-primary" />
			</div>
			<div class="flex h-11 shrink-0 items-center gap-2 border-border border-b px-4">
				<div class="h-7 w-44 rounded border border-border bg-white" />
				<div class="h-7 w-20 rounded border border-border bg-white" />
			</div>
			<div class="min-h-0 flex-1 overflow-hidden p-4">
				<div class="overflow-hidden rounded-md border border-border bg-white">
					<div class="grid h-9 grid-cols-media-table items-center gap-3 bg-muted px-3">
						<For each={PREVIEW_ROWS.slice(0, 4)}>
							{(_, index) => (
								<div
									class={`h-2 rounded-full bg-muted-foreground ${index() === 0 ? "w-16" : "w-10"}`}
								/>
							)}
						</For>
					</div>
					<For each={PREVIEW_ROWS}>
						{(_, _index) => (
							<div class="grid h-12 grid-cols-media-table items-center gap-3 border-border border-t px-3">
								<div class="flex items-center gap-2">
									<div class="size-7 rounded bg-muted-foreground" />
									<div class="h-2.5 w-24 rounded-full bg-foreground" />
								</div>
								<div class="h-2 w-12 rounded-full bg-muted-foreground" />
								<div class="h-5 w-14 rounded-full bg-muted" />
								<div class="ml-auto h-6 w-8 rounded bg-muted" />
							</div>
						)}
					</For>
				</div>
			</div>
		</div>
	);
}

function SettingsLayoutPreview() {
	return (
		<div class="flex size-full min-h-0 flex-col" aria-hidden="true">
			<div class="flex min-h-16 shrink-0 items-center justify-between border-border border-b px-4">
				<div>
					<div class="h-3 w-24 rounded-full bg-foreground" />
					<div class="mt-2 h-2 w-40 rounded-full bg-muted-foreground" />
				</div>
				<div class="h-8 w-20 rounded-md bg-primary" />
			</div>
			<div class="min-h-0 flex-1 overflow-hidden px-5 py-5">
				<div class="space-y-4">
					<For each={PREVIEW_ROWS.slice(0, 3)}>
						{(_, index) => (
							<div class="rounded-md border border-border bg-white p-4">
								<div class="h-3 w-28 rounded-full bg-foreground" />
								<div class="mt-2 h-2 w-3/5 rounded-full bg-muted-foreground" />
								<div class="mt-4 h-9 rounded border border-border bg-background" />
								<Show when={index() === 1}>
									<div class="mt-3 h-9 rounded border border-border bg-background" />
								</Show>
							</div>
						)}
					</For>
				</div>
			</div>
		</div>
	);
}

export function ScreenLayoutsScreen() {
	const [layout, setLayout] = createSignal<ScreenLayoutKind>("collection");
	const selected = createMemo(
		() =>
			SCREEN_LAYOUT_OPTIONS.find((option) => option.value === layout()) ??
			SCREEN_LAYOUT_OPTIONS[0],
	);

	return (
		<section class="flex min-h-0 min-w-0 flex-col bg-background">
			<header class="border-border border-b bg-background px-6 py-5">
				<p class="mb-1 font-medium text-primary text-xs">
					Design lab / Screen layouts
				</p>
				<h1 class="font-semibold text-foreground text-xl">
					画面レイアウトの型
				</h1>
				<p class="mt-2 max-w-2xl text-muted-foreground text-sm leading-6">
					既存画面を4種類の骨格へ整理します。選択して、情報量とスクロール領域を比較できます。
				</p>
			</header>

			<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6 scrollbar-stable">
				<div class="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
					<For each={SCREEN_LAYOUT_OPTIONS}>
						{(option) => (
							<Button
								aria-pressed={layout() === option.value ? "true" : "false"}
								class={`h-auto min-h-16 items-start justify-start px-4 py-3 text-left ${
									layout() === option.value
										? "border-primary bg-muted text-primary hover:bg-muted"
										: "border-border bg-white text-foreground hover:bg-muted"
								}`}
								onClick={() => setLayout(option.value)}
								variant="outline"
							>
								<span>
									<span class="block font-semibold text-sm">
										{option.label}
									</span>
									<span
										class={`mt-1 block font-normal text-xs ${
											layout() === option.value
												? "text-primary"
												: "text-muted-foreground"
										}`}
									>
										{option.description}
									</span>
								</span>
							</Button>
						)}
					</For>
				</div>

				<section class="mt-4 overflow-hidden rounded-lg border border-border bg-background shadow-sm">
					<div class="flex items-center justify-between border-border border-b bg-white px-4 py-3">
						<div>
							<h2 class="font-semibold text-foreground text-sm">
								{selected().label}
							</h2>
							<p class="mt-0.5 text-muted-foreground text-xs">
								{selected().description}
							</p>
						</div>
						<Badge
							class="min-w-14 whitespace-nowrap border-border bg-muted text-muted-foreground"
							variant="outline"
						>
							LIVE SKELETON
						</Badge>
					</div>
					<div class="h-viewer-stage min-h-96 bg-muted">
						<Show when={layout() === "collection"}>
							<CollectionLayoutPreview />
						</Show>
						<Show when={layout() === "detail"}>
							<DetailLayoutPreview />
						</Show>
						<Show when={layout() === "management"}>
							<ManagementLayoutPreview />
						</Show>
						<Show when={layout() === "settings"}>
							<SettingsLayoutPreview />
						</Show>
					</div>
				</section>
			</div>
		</section>
	);
}

const INTERACTION_ROWS = Array.from({ length: 18 }, (_, index) => ({
	id: `media-${index + 1}`,
	name: `media_${String(index + 1).padStart(2, "0")}.png`,
}));

export function InteractionPatternsScreen() {
	const [saveState, setSaveState] = createSignal<
		"idle" | "pending" | "success"
	>("idle");
	const [pane, setPane] = createSignal<"detail" | "list">("list");
	const [selectedRow, setSelectedRow] = createSignal(INTERACTION_ROWS[3].id);
	const [scrollPosition, setScrollPosition] = createSignal(0);
	let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
	let resetTimer: ReturnType<typeof setTimeout> | undefined;
	let scrollRegion: HTMLDivElement | undefined;
	let restoredScrollPosition = 0;

	onCleanup(() => {
		if (feedbackTimer !== undefined) clearTimeout(feedbackTimer);
		if (resetTimer !== undefined) clearTimeout(resetTimer);
	});

	function demonstrateSave() {
		if (saveState() === "pending") return;
		setSaveState("pending");
		feedbackTimer = setTimeout(() => {
			setSaveState("success");
			resetTimer = setTimeout(() => setSaveState("idle"), 1600);
		}, 800);
	}

	function openSelectedDetail() {
		restoredScrollPosition = scrollRegion?.scrollTop ?? 0;
		setPane("detail");
	}

	function returnToList() {
		setPane("list");
		queueMicrotask(() => {
			if (scrollRegion === undefined) return;
			scrollRegion.scrollTop = restoredScrollPosition;
			setScrollPosition(restoredScrollPosition);
		});
	}

	return (
		<section class="flex min-h-0 min-w-0 flex-col bg-background">
			<header class="border-border border-b bg-background px-6 py-5">
				<p class="mb-1 font-medium text-primary text-xs">
					Design lab / Interactions
				</p>
				<h1 class="font-semibold text-foreground text-xl">操作とスクロール</h1>
				<p class="mt-2 max-w-2xl text-muted-foreground text-sm leading-6">
					押した後の反応と、画面遷移後に何を保つかを共通化します。
				</p>
			</header>

			<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6 scrollbar-stable">
				<div class="grid gap-4 lg:grid-cols-2">
					<section class="rounded-lg border border-border bg-white p-5">
						<Badge
							class="mb-3 border-0 bg-muted text-muted-foreground text-label-xs"
							variant="secondary"
						>
							ASYNC ACTION
						</Badge>
						<h2 class="font-semibold text-foreground text-base">保存の反応</h2>
						<p class="mt-2 text-muted-foreground text-xs leading-5">
							処理中は無効化して連打を防ぎ、ボタンの外でも結果を通知します。
						</p>
						<div class="mt-6 flex items-center gap-4">
							<Button
								class="w-36 bg-primary hover:bg-primary"
								disabled={saveState() === "pending"}
								onClick={demonstrateSave}
							>
								{saveState() === "pending" ? "保存中…" : "変更を保存"}
							</Button>
							<output
								aria-live="polite"
								class={`text-xs ${
									saveState() === "success"
										? "text-primary"
										: "text-muted-foreground"
								}`}
							>
								{saveState() === "idle" && "待機中"}
								{saveState() === "pending" && "保存処理を実行しています"}
								{saveState() === "success" && "保存しました"}
							</output>
						</div>
					</section>

					<section class="rounded-lg border border-border bg-white p-5">
						<Badge
							class="mb-3 border-0 bg-muted text-muted-foreground text-label-xs"
							variant="secondary"
						>
							SELECTION
						</Badge>
						<h2 class="font-semibold text-foreground text-base">
							選択と移動を分ける
						</h2>
						<p class="mt-2 text-muted-foreground text-xs leading-5">
							単クリックは選択だけ。詳細表示には明示されたボタンを使います。
						</p>
						<div class="mt-5 flex items-center justify-between rounded-md bg-muted px-3 py-2">
							<span class="truncate text-muted-foreground text-xs">
								{INTERACTION_ROWS.find((row) => row.id === selectedRow())?.name}
							</span>
							<Button onClick={openSelectedDetail} size="sm" variant="outline">
								詳細を開く
							</Button>
						</div>
					</section>
				</div>

				<section class="mt-4 overflow-hidden rounded-lg border border-border bg-white">
					<div class="flex items-center justify-between border-border border-b px-5 py-4">
						<div>
							<h2 class="font-semibold text-foreground text-sm">
								スクロール位置の復元
							</h2>
							<p class="mt-1 text-muted-foreground text-xs">
								一覧をスクロールしてから詳細を開き、戻るを試せます。
							</p>
						</div>
						<Badge
							class="border-border bg-muted text-muted-foreground"
							variant="outline"
						>
							{Math.round(scrollPosition())} px
						</Badge>
					</div>

					<Show
						fallback={
							<div class="flex h-80 flex-col bg-muted">
								<div class="flex h-12 shrink-0 items-center gap-3 border-border border-b bg-white px-4">
									<Button onClick={returnToList} size="sm" variant="ghost">
										← 一覧へ戻る
									</Button>
									<span class="truncate font-medium text-foreground text-xs">
										{
											INTERACTION_ROWS.find((row) => row.id === selectedRow())
												?.name
										}
									</span>
								</div>
								<div class="flex min-h-0 flex-1 items-center justify-center p-8">
									<div class="aspect-landscape h-full max-w-full rounded-md bg-muted-foreground" />
								</div>
							</div>
						}
						when={pane() === "list"}
					>
						<div
							class="h-80 overflow-y-auto overscroll-contain bg-background scrollbar-stable"
							onScroll={(event) =>
								setScrollPosition(event.currentTarget.scrollTop)
							}
							ref={(element) => {
								scrollRegion = element;
							}}
						>
							<div class="sticky top-0 z-10 flex h-10 items-center justify-between border-border border-b bg-background/95 px-4 backdrop-blur-sm">
								<span class="font-medium text-muted-foreground text-xs">
									18 items
								</span>
								<span class="text-muted-foreground text-label-sm">
									この領域だけスクロール
								</span>
							</div>
							<div class="divide-y divide-border">
								<For each={INTERACTION_ROWS}>
									{(row) => (
										<button
											aria-pressed={selectedRow() === row.id ? "true" : "false"}
											class={`flex h-14 w-full items-center gap-3 px-4 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
												selectedRow() === row.id
													? "bg-muted"
													: "bg-white hover:bg-muted"
											}`}
											onClick={() => setSelectedRow(row.id)}
											type="button"
										>
											<span class="size-8 shrink-0 rounded bg-muted-foreground" />
											<span class="min-w-0 flex-1 truncate text-foreground text-xs">
												{row.name}
											</span>
											<span class="text-muted-foreground text-label-sm">
												PNG
											</span>
										</button>
									)}
								</For>
							</div>
						</div>
					</Show>
				</section>
			</div>
		</section>
	);
}
