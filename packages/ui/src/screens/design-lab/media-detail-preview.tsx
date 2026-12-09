import ArrowLeft from "@lucide/solid/icons/arrow-left";
import Bot from "@lucide/solid/icons/bot";
import ChevronDown from "@lucide/solid/icons/chevron-down";
import ChevronLeft from "@lucide/solid/icons/chevron-left";
import ChevronRight from "@lucide/solid/icons/chevron-right";
import Download from "@lucide/solid/icons/download";
import Image from "@lucide/solid/icons/image";
import Plus from "@lucide/solid/icons/plus";
import Search from "@lucide/solid/icons/search";
import Share2 from "@lucide/solid/icons/share-2";
import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";
import { Badge } from "../../primitives/badge";
import { Button, buttonVariants } from "../../primitives/button";
import { InspectorAction } from "./collection-workspace";
import type { MockMedia } from "./mock-data";

export function DetailMetadataSection(props: {
	children: JSX.Element;
	onAdd?: () => void;
	title: string;
}) {
	return (
		<section class="border-border border-b py-4">
			<div class="mb-2 flex items-center justify-between gap-3">
				<h2 class="font-medium text-foreground text-sm">{props.title}</h2>
				<Show when={props.onAdd}>
					<Button
						aria-label={`${props.title}を編集`}
						class="size-8 p-0"
						onClick={props.onAdd}
						size="icon"
						variant="ghost"
					>
						<Plus aria-hidden="true" size={14} />
					</Button>
				</Show>
			</div>
			{props.children}
		</section>
	);
}

export function DesignMediaDetailScreen(props: {
	media: MockMedia;
	onBack: () => void;
	onNext: () => void;
	onPrevious: () => void;
}) {
	return (
		<section class="flex min-h-0 min-w-0 flex-col bg-white">
			<header class="z-10 border-border border-b bg-background px-3 py-2 sm:px-4">
				<div class="flex min-w-0 items-center gap-2">
					<Button
						aria-label="一覧に戻る"
						class="size-9 shrink-0 p-0"
						onClick={props.onBack}
						size="icon"
						variant="ghost"
					>
						<ArrowLeft aria-hidden="true" size={17} />
					</Button>
					<div class="min-w-0 flex-1">
						<h1 class="truncate font-semibold text-foreground text-sm">
							{props.media.name}
						</h1>
						<p class="truncate text-muted-foreground text-label-sm">
							File System / Assets
						</p>
					</div>

					<div class="flex shrink-0 items-center rounded-md border border-border bg-white p-0.5">
						<Button
							aria-label="前のメディア"
							class="size-8 p-0"
							onClick={props.onPrevious}
							size="icon"
							variant="ghost"
						>
							<ChevronLeft aria-hidden="true" size={16} />
						</Button>
						<Button
							aria-label="次のメディア"
							class="size-8 p-0"
							onClick={props.onNext}
							size="icon"
							variant="ghost"
						>
							<ChevronRight aria-hidden="true" size={16} />
						</Button>
					</div>

					<div class="hidden shrink-0 items-center gap-2 md:flex">
						<Button class="h-9" size="sm">
							<Bot aria-hidden="true" size={15} />
							Extract tags
						</Button>
						<Button class="h-9" size="sm" variant="outline">
							<Search aria-hidden="true" size={15} />
							Find similar
						</Button>
						<details class="group relative">
							<summary
								class={`${buttonVariants({ size: "sm", variant: "outline" })} h-9 cursor-pointer list-none`}
							>
								More actions
								<ChevronDown
									aria-hidden="true"
									class="transition-transform group-open:rotate-180 motion-reduce:transition-none"
									size={14}
								/>
							</summary>
							<div class="absolute top-11 right-0 z-20 w-56 rounded-md border border-border bg-white p-1 shadow-lg">
								<InspectorAction icon={<Bot aria-hidden="true" size={14} />}>
									Extract tags (OppaiOracle)
								</InspectorAction>
								<InspectorAction icon={<Image aria-hidden="true" size={14} />}>
									Detect & crop characters
								</InspectorAction>
								<InspectorAction icon={<Share2 aria-hidden="true" size={14} />}>
									Re-extract CCIP vector
								</InspectorAction>
								<InspectorAction
									icon={<Download aria-hidden="true" size={14} />}
								>
									Download original
								</InspectorAction>
							</div>
						</details>
					</div>
				</div>

				<div class="mt-2 grid grid-cols-2 gap-2 md:hidden">
					<Button class="h-10" size="sm">
						<Bot aria-hidden="true" size={15} />
						Extract tags
					</Button>
					<Button class="h-10" size="sm" variant="outline">
						<Search aria-hidden="true" size={15} />
						Find similar
					</Button>
				</div>
			</header>

			<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain lg:grid lg:grid-cols-detail-sidebar lg:overflow-hidden">
				<figure class="flex min-w-0 items-center justify-center bg-white lg:min-h-0">
					<img
						alt={props.media.name}
						class="block h-auto w-full object-contain lg:h-full lg:w-full"
						fetchpriority="high"
						height="720"
						referrerpolicy="no-referrer"
						src={props.media.src}
						width="960"
					/>
					<figcaption class="sr-only">
						{props.media.name} のプレビュー
					</figcaption>
				</figure>

				<aside
					aria-label="メディア詳細"
					class="border-border border-t bg-background px-4 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:border-t-0 lg:border-l scrollbar-stable"
				>
					<div class="border-border border-b py-4">
						<h2 class="break-words font-semibold text-foreground text-base">
							{props.media.name}
						</h2>
						<p class="mt-1 text-muted-foreground text-xs">
							{props.media.extension} · {props.media.size} ·{" "}
							{props.media.resolution}
						</p>
					</div>

					<DetailMetadataSection title="Description">
						<div class="flex items-start justify-between gap-3">
							<p class="text-muted-foreground text-xs italic leading-5">
								No description
							</p>
							<Button class="h-7 px-2 text-xs" variant="ghost">
								Edit
							</Button>
						</div>
					</DetailMetadataSection>

					<DetailMetadataSection onAdd={() => undefined} title="Relations">
						<dl class="space-y-3 text-xs">
							<div class="flex items-start justify-between gap-3">
								<dt class="text-muted-foreground">Project</dt>
								<dd>
									<Badge variant="secondary">Summer Visuals</Badge>
								</dd>
							</div>
							<div class="flex items-start justify-between gap-3">
								<dt class="text-muted-foreground">IP</dt>
								<dd>
									<Badge variant="secondary">学園アイドルマスター</Badge>
								</dd>
							</div>
							<div class="flex items-start justify-between gap-3">
								<dt class="text-muted-foreground">Character</dt>
								<dd>
									<Badge variant="secondary">花海咲季</Badge>
								</dd>
							</div>
						</dl>
					</DetailMetadataSection>

					<DetailMetadataSection onAdd={() => undefined} title="Positive tags">
						<div class="flex flex-wrap gap-1.5">
							<For each={props.media.tags}>
								{(tag) => <Badge variant="secondary">{tag}</Badge>}
							</For>
							<Badge variant="secondary">high quality</Badge>
							<Badge variant="secondary">detailed</Badge>
						</div>
					</DetailMetadataSection>

					<DetailMetadataSection title="File information">
						<dl class="grid grid-cols-icon-content gap-x-3 gap-y-2 text-xs">
							<dt class="text-muted-foreground">Source</dt>
							<dd class="truncate text-foreground">Local assets</dd>
							<dt class="text-muted-foreground">Created</dt>
							<dd class="text-foreground">May 10, 2026</dd>
							<dt class="text-muted-foreground">Modified</dt>
							<dd class="text-foreground">Today, 14:32</dd>
						</dl>
					</DetailMetadataSection>

					<details class="group py-3 md:hidden">
						<summary class="flex min-h-11 cursor-pointer list-none items-center justify-between rounded-md px-2 font-medium text-muted-foreground text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
							More actions
							<ChevronDown
								aria-hidden="true"
								class="transition-transform group-open:rotate-180"
								size={15}
							/>
						</summary>
						<div class="mt-1">
							<InspectorAction icon={<Image aria-hidden="true" size={14} />}>
								Detect & crop characters
							</InspectorAction>
							<InspectorAction icon={<Share2 aria-hidden="true" size={14} />}>
								Re-extract CCIP vector
							</InspectorAction>
							<InspectorAction icon={<Download aria-hidden="true" size={14} />}>
								Download original
							</InspectorAction>
						</div>
					</details>
				</aside>
			</div>
		</section>
	);
}
