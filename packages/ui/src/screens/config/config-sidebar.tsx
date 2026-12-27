import { makeResizeObserver } from "@solid-primitives/resize-observer";
import ChevronLeft from "@lucide/solid/icons/chevron-left";
import ChevronRight from "@lucide/solid/icons/chevron-right";
import { t } from "@solid-imager/i18n";
import { createSignal, For, onSettled, Show } from "solid-js";
import { TabsList, TabsTrigger } from "../../primitives/tabs";
import {
	type ConfigForm,
	getInvalidCategories,
	SETTINGS_CATEGORIES,
} from "./config-form";

const SCROLL_STEP_PX = 200;

export function ConfigSidebar(props: { form: ConfigForm; local?: boolean }) {
	let listEl: HTMLElement | undefined;
	const [canScrollLeft, setCanScrollLeft] = createSignal(false);
	const [canScrollRight, setCanScrollRight] = createSignal(false);

	const updateScrollIndicators = () => {
		if (!listEl) {
			setCanScrollLeft(false);
			setCanScrollRight(false);
			return;
		}
		const maxScroll = listEl.scrollWidth - listEl.clientWidth;
		setCanScrollLeft(listEl.scrollLeft > 1);
		setCanScrollRight(maxScroll - listEl.scrollLeft > 1);
	};

	const scrollList = (direction: -1 | 1) => {
		if (!listEl) return;
		listEl.scrollBy({
			left: direction * SCROLL_STEP_PX,
			behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
				? "auto"
				: "smooth",
		});
	};

	const observer = makeResizeObserver(updateScrollIndicators);
	onSettled(() => {
		if (!listEl) return;
		updateScrollIndicators();
		observer.observe(listEl);
	});

	return (
		<props.form.Subscribe
			selector={(state) =>
				getInvalidCategories(state.fieldMeta, state.errorMap.onChange)
			}
		>
			{(invalidCategories) => (
				<div class="sticky top-0 z-10 min-w-0 border-border border-b bg-background @3xl/config:sticky @3xl/config:top-5 @3xl/config:w-56 @3xl/config:shrink-0 @3xl/config:border-b-0 @3xl/config:bg-transparent @5xl/config:w-60">
					<div class="relative min-w-0 overflow-hidden @3xl/config:overflow-visible">
						<Show when={canScrollLeft()}>
							<div class="pointer-events-none absolute inset-y-0 left-0 z-10 flex items-center bg-gradient-to-r from-background via-background/95 to-transparent pr-6 pl-1 @3xl/config:hidden">
								<button
									aria-label={t("configScreen.scrollCategoriesLeft")}
									class="pointer-events-auto flex size-11 shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground shadow-xs transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
									onClick={() => scrollList(-1)}
									type="button"
								>
									<ChevronLeft aria-hidden="true" size={16} />
								</button>
							</div>
						</Show>
						<TabsList
							aria-label={t("configScreen.settingsCategories")}
							class="flex h-auto w-full min-w-0 flex-nowrap items-center justify-start gap-1 overflow-x-auto overflow-y-hidden overscroll-x-contain scroll-px-14 rounded-none border-b-0 bg-transparent px-3 py-0 scrollbar-none @3xl/config:flex-col @3xl/config:items-stretch @3xl/config:overflow-visible @3xl/config:bg-transparent @3xl/config:p-0"
							onScroll={updateScrollIndicators}
							ref={(el) => {
								listEl = el;
							}}
						>
							<For
								each={SETTINGS_CATEGORIES.filter(
									(item) =>
										!props.local ||
										(item.value !== "mcp" && item.value !== "storage"),
								)}
							>
								{(category) => {
									const Icon = category.icon;
									const hasError = () =>
										invalidCategories().has(category.value);
									return (
										<TabsTrigger
											aria-invalid={hasError() ? "true" : undefined}
											class="mb-0 min-h-11 shrink-0 gap-2 whitespace-nowrap px-3 py-2.5 text-sm @3xl/config:min-h-10 @3xl/config:w-full @3xl/config:items-start @3xl/config:justify-start @3xl/config:gap-2.5 @3xl/config:rounded-md @3xl/config:border-b-0 @3xl/config:px-2.5 @3xl/config:py-2 @3xl/config:text-left @3xl/config:whitespace-normal @3xl/config:shadow-none @3xl/config:hover:bg-muted @3xl/config:data-[selected]:bg-accent @3xl/config:data-[selected]:text-primary @3xl/config:data-[selected]:hover:bg-accent"
											type="button"
											value={category.value}
										>
											<span class="shrink-0 @3xl/config:mt-0.5">
												<Icon aria-hidden="true" size={16} />
											</span>
											<span class="min-w-0 text-left">
												<strong class="block font-medium text-sm">
													{category.label}
												</strong>
												<span class="hidden whitespace-normal text-label-sm leading-4 text-muted-foreground @3xl/config:block">
													{category.description}
												</span>
											</span>
											<Show when={hasError()}>
												<span
													aria-hidden="true"
													class="ml-auto size-2 shrink-0 rounded-full bg-destructive @3xl/config:mt-1.5"
												/>
												<span class="sr-only">
													{t("configScreen.hasValidationErrors")}
												</span>
											</Show>
										</TabsTrigger>
									);
								}}
							</For>
						</TabsList>
						<Show when={canScrollRight()}>
							<div class="pointer-events-none absolute inset-y-0 right-0 z-10 flex items-center bg-gradient-to-l from-background via-background/95 to-transparent pr-1 pl-6 @3xl/config:hidden">
								<button
									aria-label={t("configScreen.scrollCategoriesRight")}
									class="pointer-events-auto flex size-11 shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground shadow-xs transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
									onClick={() => scrollList(1)}
									type="button"
								>
									<ChevronRight aria-hidden="true" size={16} />
								</button>
							</div>
						</Show>
					</div>
				</div>
			)}
		</props.form.Subscribe>
	);
}
