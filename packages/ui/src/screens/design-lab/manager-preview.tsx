import Bot from "@lucide/solid/icons/bot";
import ChevronDown from "@lucide/solid/icons/chevron-down";
import CircleAlert from "@lucide/solid/icons/triangle-exclamation-point";
import DownloadCloud from "@lucide/solid/icons/cloud-download";
import Database from "@lucide/solid/icons/database";
import Download from "@lucide/solid/icons/download";
import Folder from "@lucide/solid/icons/folder";
import Image from "@lucide/solid/icons/image";
import Library from "@lucide/solid/icons/library";
import PanelsTopLeft from "@lucide/solid/icons/panels-top-left";
import Plus from "@lucide/solid/icons/plus";
import Search from "@lucide/solid/icons/search";
import Share2 from "@lucide/solid/icons/share-2";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Badge } from "../../primitives/badge";
import { Button } from "../../primitives/button";
import { Input } from "../../primitives/input";
import { Label } from "../../primitives/label";
import { JobStatus } from "./jobs-preview";
import type { ManagerArea } from "./mock-data";
import { MANAGER_AREAS, MOCK_JOBS, MOCK_MANAGER_ENTITIES } from "./mock-data";

export function isManagerEntityArea(
	area: ManagerArea,
): area is keyof typeof MOCK_MANAGER_ENTITIES {
	return area === "projects" || area === "ips" || area === "characters";
}

export function ManagerAreaIcon(props: { area: ManagerArea }) {
	switch (props.area) {
		case "projects":
			return <Folder aria-hidden="true" size={16} />;
		case "ips":
			return <Library aria-hidden="true" size={16} />;
		case "characters":
			return <Image aria-hidden="true" size={16} />;
		case "tagging":
			return <Bot aria-hidden="true" size={16} />;
		case "vectors":
			return <Share2 aria-hidden="true" size={16} />;
		case "duplicates":
			return <PanelsTopLeft aria-hidden="true" size={16} />;
		case "transfer":
			return <Database aria-hidden="true" size={16} />;
	}
}

export function ManagerBatchToolPanel(props: {
	area: Exclude<ManagerArea, "characters" | "ips" | "projects" | "transfer">;
}) {
	const content = () => {
		switch (props.area) {
			case "tagging":
				return {
					action: "Scan for targets",
					description:
						"対象メディアを確認してから、AIタグ付けジョブを作成します。",
					title: "Batch tagging",
				};
			case "vectors":
				return {
					action: "Scan for targets",
					description: "類似検索に使用するCCIP特徴量を一括生成します。",
					title: "Vector extraction",
				};
			case "duplicates":
				return {
					action: "Scan for duplicates",
					description: "ファイル名と取得元URLから重複候補を検出します。",
					title: "Duplicate detection",
				};
		}
	};

	return (
		<div class="space-y-4">
			<div>
				<h2 class="font-semibold text-foreground text-lg">{content().title}</h2>
				<p class="mt-0.5 text-muted-foreground text-xs">
					{content().description}
				</p>
			</div>

			<section class="rounded-md border border-border bg-white p-4">
				<div class="grid gap-4 lg:grid-cols-2">
					<div class="space-y-1.5">
						<Label class="text-foreground text-sm">Target source</Label>
						<Button class="w-full justify-between" variant="outline">
							All sources
							<ChevronDown aria-hidden="true" size={15} />
						</Button>
						<p class="text-muted-foreground text-xs">
							対象を限定しない場合はすべてのソースを走査します。
						</p>
					</div>
					<div class="space-y-1.5">
						<Label class="text-foreground text-sm">Existing results</Label>
						<Button class="w-full justify-between" variant="outline">
							Skip processed media
							<ChevronDown aria-hidden="true" size={15} />
						</Button>
						<p class="text-muted-foreground text-xs">
							既存結果を保持し、未処理のメディアだけを対象にします。
						</p>
					</div>
				</div>
				<div class="mt-4 flex justify-end border-border border-t pt-4">
					<Button class="w-full sm:w-auto">{content().action}</Button>
				</div>
			</section>

			<section aria-labelledby="recent-runs-title">
				<div class="mb-2 flex items-center justify-between">
					<h3
						class="font-medium text-foreground text-sm"
						id="recent-runs-title"
					>
						Recent runs
					</h3>
					<Button class="h-8 px-2 text-xs" variant="ghost">
						View all jobs
					</Button>
				</div>
				<div class="divide-y divide-border overflow-hidden rounded-md border border-border bg-white">
					<For each={MOCK_JOBS.slice(0, 3)}>
						{(job) => (
							<div class="flex min-h-14 items-center gap-3 px-4 py-2">
								<span class="min-w-0 flex-1">
									<strong class="block truncate font-medium text-foreground text-sm">
										{job.name}
									</strong>
									<span class="block text-muted-foreground text-xs">
										{job.source} · {job.started}
									</span>
								</span>
								<JobStatus status={job.status} />
							</div>
						)}
					</For>
				</div>
			</section>
		</div>
	);
}

type TransferFormat = "archive" | "metadata";

export function DataTransferToolPanel() {
	const [format, setFormat] = createSignal<TransferFormat>("metadata");
	const formats: Array<{
		description: string;
		label: string;
		value: TransferFormat;
	}> = [
		{
			description: "関連情報のみ・最小サイズ",
			label: "Metadata (NDJSON)",
			value: "metadata",
		},
		{
			description: "メディアファイルを含む完全な書き出し",
			label: "Archive (TAR)",
			value: "archive",
		},
	];

	return (
		<div class="space-y-4">
			<div>
				<h2 class="font-semibold text-foreground text-lg">Data transfer</h2>
				<p class="mt-0.5 text-muted-foreground text-xs">
					ソース単位の書き出しと復元を、同じ場所から実行します。
				</p>
			</div>

			<div class="grid gap-4 xl:grid-cols-2">
				<section class="flex flex-col rounded-md border border-border bg-white p-4">
					<div>
						<p class="font-medium text-primary text-xs">Export</p>
						<h3 class="mt-1 font-semibold text-foreground text-base">
							Create a portable copy
						</h3>
						<p class="mt-1 text-muted-foreground text-xs leading-5">
							形式を選び、バックグラウンドジョブとして書き出します。
						</p>
					</div>

					<div class="mt-4 space-y-1.5">
						<Label class="text-foreground text-sm">Source</Label>
						<Button class="w-full justify-between" variant="outline">
							Local assets
							<ChevronDown aria-hidden="true" size={15} />
						</Button>
					</div>

					<fieldset class="mt-4">
						<legend class="mb-1.5 font-medium text-foreground text-sm">
							Format
						</legend>
						<div class="space-y-1.5">
							<For each={formats}>
								{(item) => (
									<button
										aria-label={`${item.label}: ${item.description}`}
										aria-pressed={format() === item.value ? "true" : "false"}
										class={`flex min-h-14 w-full items-center gap-3 rounded-md border px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring ${
											format() === item.value
												? "border-primary bg-muted"
												: "border-border hover:bg-muted"
										}`}
										onClick={() => setFormat(item.value)}
										type="button"
									>
										<span
											aria-hidden="true"
											class={`size-3 shrink-0 rounded-full border ${
												format() === item.value
													? "border-primary bg-primary ring-2 ring-white"
													: "border-border"
											}`}
										/>
										<span class="min-w-0">
											<strong class="block font-medium text-foreground text-sm">
												{item.label}
											</strong>
											<span class="block text-muted-foreground text-xs">
												{item.description}
											</span>
										</span>
									</button>
								)}
							</For>
						</div>
					</fieldset>

					<div class="mt-auto pt-4">
						<Button class="w-full">
							<Download aria-hidden="true" size={15} />
							Create export
						</Button>
					</div>
				</section>

				<section class="flex flex-col rounded-md border border-border bg-white p-4">
					<div>
						<p class="font-medium text-primary text-xs">Restore</p>
						<h3 class="mt-1 font-semibold text-foreground text-base">
							Import a previous export
						</h3>
						<p class="mt-1 text-muted-foreground text-xs leading-5">
							NDJSON・TARを自動判別し、選択したソースへ復元します。
						</p>
					</div>

					<div class="mt-4 space-y-1.5">
						<Label class="text-foreground text-sm">Destination</Label>
						<Button class="w-full justify-between" variant="outline">
							Local assets
							<ChevronDown aria-hidden="true" size={15} />
						</Button>
					</div>

					<button
						class="mt-4 flex min-h-48 w-full flex-col items-center justify-center rounded-md border border-border border-dashed bg-muted px-5 text-center outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
						type="button"
					>
						<DownloadCloud
							aria-hidden="true"
							class="rotate-180 text-primary"
							size={22}
						/>
						<strong class="mt-3 font-medium text-foreground text-sm">
							Choose an export file
						</strong>
						<span class="mt-1 text-muted-foreground text-xs">
							.ndjson, .tar · drag and drop supported
						</span>
					</button>

					<p class="mt-3 flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-muted-foreground text-xs leading-5">
						<CircleAlert aria-hidden="true" class="mt-0.5 shrink-0" size={14} />
						復元は既存データへ追加・更新されます。実行前に内容を検証します。
					</p>
				</section>
			</div>

			<p class="text-muted-foreground text-xs">
				作成・復元の進捗と失敗内容はJobsで確認できます。
			</p>
		</div>
	);
}

export function DesignManagerScreen() {
	const [area, setArea] = createSignal<ManagerArea>("projects");
	const [query, setQuery] = createSignal("");
	const [selectedId, setSelectedId] = createSignal(
		MOCK_MANAGER_ENTITIES.projects[0].id,
	);
	const activeArea = () =>
		MANAGER_AREAS.find((item) => item.value === area()) ?? MANAGER_AREAS[0];
	const entities = createMemo(() => {
		const active = area();
		if (!isManagerEntityArea(active)) return [];
		const normalizedQuery = query().trim().toLocaleLowerCase();
		if (!normalizedQuery) return MOCK_MANAGER_ENTITIES[active];
		return MOCK_MANAGER_ENTITIES[active].filter((item) =>
			`${item.name} ${item.description}`
				.toLocaleLowerCase()
				.includes(normalizedQuery),
		);
	});
	const selectedEntity = () => {
		const active = area();
		if (!isManagerEntityArea(active)) return undefined;
		return (
			MOCK_MANAGER_ENTITIES[active].find((item) => item.id === selectedId()) ??
			MOCK_MANAGER_ENTITIES[active][0]
		);
	};
	const changeArea = (nextArea: ManagerArea) => {
		setArea(nextArea);
		setQuery("");
		if (isManagerEntityArea(nextArea)) {
			setSelectedId(MOCK_MANAGER_ENTITIES[nextArea][0]?.id ?? "");
		}
	};

	return (
		<section class="flex min-h-0 min-w-0 flex-col bg-background">
			<header class="border-border border-b bg-background px-5 py-4 sm:px-6">
				<p class="font-medium text-primary text-xs">Workspace</p>
				<h1 class="mt-1 font-semibold text-foreground text-xl">Manager</h1>
				<p class="mt-1 text-muted-foreground text-sm">
					分類データの編集と、一括処理の起点をまとめます。
				</p>
			</header>

			<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-stable">
				<nav
					aria-label="Manager categories"
					class="sticky top-0 z-10 flex gap-1 overflow-x-auto border-border border-b bg-background/95 px-4 py-2 backdrop-blur lg:hidden"
				>
					<For each={MANAGER_AREAS}>
						{(item) => (
							<Button
								aria-current={area() === item.value ? "page" : undefined}
								class={`h-12 shrink-0 px-3 text-xs sm:h-9 ${
									area() === item.value
										? "bg-muted text-primary"
										: "text-muted-foreground"
								}`}
								onClick={() => changeArea(item.value)}
								variant="ghost"
							>
								{item.label}
							</Button>
						)}
					</For>
				</nav>

				<div class="grid w-full gap-6 px-4 py-5 lg:grid-cols-settings-sidebar lg:gap-8 lg:px-6 xl:px-8">
					<nav aria-label="Manager categories" class="hidden lg:block">
						<div class="sticky top-5 space-y-5">
							<For each={["Entities", "Tools"] as const}>
								{(group) => (
									<div>
										<p class="mb-1 px-2.5 font-medium text-muted-foreground text-label-xs uppercase tracking-wider">
											{group}
										</p>
										<div class="space-y-0.5">
											<For
												each={MANAGER_AREAS.filter(
													(item) => item.group === group,
												)}
											>
												{(item) => (
													<button
														aria-current={
															area() === item.value ? "page" : undefined
														}
														class={`flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring ${
															area() === item.value
																? "bg-muted text-primary"
																: "text-muted-foreground hover:bg-muted"
														}`}
														onClick={() => changeArea(item.value)}
														type="button"
													>
														<span class="shrink-0">
															<ManagerAreaIcon area={item.value} />
														</span>
														<span class="min-w-0">
															<strong class="block truncate font-medium text-sm">
																{item.label}
															</strong>
															<span class="block truncate text-muted-foreground text-label-sm">
																{item.description}
															</span>
														</span>
													</button>
												)}
											</For>
										</div>
									</div>
								)}
							</For>
						</div>
					</nav>

					<Show
						fallback={
							<Show
								fallback={
									<ManagerBatchToolPanel
										area={
											area() as Exclude<
												ManagerArea,
												"characters" | "ips" | "projects" | "transfer"
											>
										}
									/>
								}
								when={area() === "transfer"}
							>
								<DataTransferToolPanel />
							</Show>
						}
						when={isManagerEntityArea(area())}
					>
						<div class="min-w-0">
							<div class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
								<div>
									<h2 class="font-semibold text-foreground text-lg">
										{activeArea().label}
									</h2>
									<p class="mt-0.5 text-muted-foreground text-xs">
										{activeArea().description}を管理します。
									</p>
								</div>
								<Button class="w-full sm:w-auto">
									<Plus aria-hidden="true" size={15} />
									New {activeArea().label.replace(/s$/, "")}
								</Button>
							</div>

							<div class="grid min-w-0 gap-4 xl:grid-cols-manager-sidebar">
								<div class="min-w-0">
									<div class="relative mb-3">
										<Search
											aria-hidden="true"
											class="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
											size={15}
										/>
										<Input
											aria-label={`${activeArea().label}を検索`}
											class="h-9 border-border bg-white pl-9 shadow-none focus-visible:ring-ring"
											onInput={(event) => setQuery(event.currentTarget.value)}
											placeholder={`Search ${activeArea().label.toLocaleLowerCase()}...`}
											value={query()}
										/>
									</div>

									<div class="overflow-x-auto rounded-md border border-border bg-white">
										<table class="w-full border-collapse text-left text-sm">
											<thead class="bg-muted text-muted-foreground text-xs">
												<tr>
													<th class="px-4 py-2 font-medium" scope="col">
														Name
													</th>
													<th
														class="hidden px-4 py-2 font-medium md:table-cell"
														scope="col"
													>
														Relations
													</th>
													<th
														class="px-4 py-2 text-right font-medium"
														scope="col"
													>
														Media
													</th>
													<th
														class="hidden px-4 py-2 text-right font-medium sm:table-cell"
														scope="col"
													>
														Modified
													</th>
												</tr>
											</thead>
											<tbody class="divide-y divide-border">
												<For each={entities()}>
													{(item) => (
														<tr
															class={
																selectedId() === item.id
																	? "bg-muted"
																	: "hover:bg-muted"
															}
														>
															<th class="p-0 font-normal" scope="row">
																<button
																	aria-label={item.name}
																	aria-pressed={
																		selectedId() === item.id ? "true" : "false"
																	}
																	class="block min-h-14 w-full px-4 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
																	onClick={() => setSelectedId(item.id)}
																	type="button"
																>
																	<strong class="block truncate font-medium text-foreground text-sm">
																		{item.name}
																	</strong>
																	<span class="block max-w-text-compact truncate text-muted-foreground text-xs">
																		{item.description}
																	</span>
																</button>
															</th>
															<td class="hidden max-w-48 truncate px-4 py-2 text-muted-foreground text-xs md:table-cell">
																{item.relations.join(", ")}
															</td>
															<td class="px-4 py-2 text-right font-medium text-foreground text-xs">
																{item.mediaCount}
															</td>
															<td class="hidden px-4 py-2 text-right text-muted-foreground text-xs sm:table-cell">
																{item.modified}
															</td>
														</tr>
													)}
												</For>
											</tbody>
										</table>
									</div>
									<p class="mt-2 text-muted-foreground text-xs">
										{entities().length} items
									</p>
								</div>

								<Show when={selectedEntity()}>
									{(item) => (
										<aside
											aria-label="選択中の項目"
											class="hidden self-start rounded-md border border-border bg-white p-4 xl:block"
										>
											<p class="text-muted-foreground text-xs">
												Selected {activeArea().label.replace(/s$/, "")}
											</p>
											<h3 class="mt-1 break-words font-semibold text-foreground text-base">
												{item().name}
											</h3>
											<p class="mt-2 text-muted-foreground text-xs leading-5">
												{item().description}
											</p>
											<dl class="mt-4 space-y-3 border-border border-y py-4 text-xs">
												<div class="flex justify-between gap-3">
													<dt class="text-muted-foreground">Media</dt>
													<dd class="font-medium text-foreground">
														{item().mediaCount}
													</dd>
												</div>
												<div class="flex justify-between gap-3">
													<dt class="text-muted-foreground">Modified</dt>
													<dd class="text-foreground">{item().modified}</dd>
												</div>
											</dl>
											<div class="mt-4">
												<p class="mb-2 font-medium text-foreground text-xs">
													Relations
												</p>
												<div class="flex flex-wrap gap-1.5">
													<For each={item().relations}>
														{(relation) => (
															<Badge variant="secondary">{relation}</Badge>
														)}
													</For>
												</div>
											</div>
											<div class="mt-5 grid grid-cols-2 gap-2">
												<Button variant="outline">Edit</Button>
												<Button class="text-destructive" variant="outline">
													Delete
												</Button>
											</div>
										</aside>
									)}
								</Show>
							</div>
						</div>
					</Show>
				</div>
			</div>
		</section>
	);
}
