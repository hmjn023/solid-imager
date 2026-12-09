import { t } from "@solid-imager/i18n";
import { For, Show } from "solid-js";
import { TabsList, TabsTrigger } from "../../primitives/tabs";
import {
	type ConfigForm,
	getInvalidCategories,
	SETTINGS_CATEGORIES,
} from "./config-form";

export function ConfigSidebar(props: { form: ConfigForm }) {
	return (
		<props.form.Subscribe
			selector={(state) =>
				getInvalidCategories(state.fieldMeta, state.errorMap.onChange)
			}
		>
			{(invalidCategories) => (
				<div class="sticky top-0 z-10 min-w-0 border-border border-b bg-background lg:sticky lg:top-5 lg:w-60 lg:shrink-0 lg:border-b-0 lg:bg-transparent">
					<div class="relative min-w-0">
						<TabsList
							aria-label={t("configScreen.settingsCategories")}
							class="flex h-auto w-full min-w-0 flex-nowrap items-center justify-start gap-1 overflow-x-auto rounded-none border-b-0 bg-transparent px-3 pr-8 py-0 lg:flex-col lg:items-stretch lg:overflow-visible lg:bg-transparent lg:p-0"
						>
							<For each={SETTINGS_CATEGORIES}>
								{(category) => {
									const Icon = category.icon;
									const hasError = () =>
										invalidCategories().has(category.value);
									return (
										<TabsTrigger
											aria-invalid={hasError() ? "true" : undefined}
											class="shrink-0 gap-2 whitespace-nowrap px-3 py-2.5 text-sm lg:min-h-10 lg:w-full lg:items-start lg:justify-start lg:gap-2.5 lg:rounded-md lg:border-b-0 lg:px-2.5 lg:py-2 lg:text-left lg:whitespace-normal lg:shadow-none lg:hover:bg-muted lg:data-[selected]:bg-accent lg:data-[selected]:text-primary lg:data-[selected]:hover:bg-accent"
											type="button"
											value={category.value}
										>
											<span class="shrink-0 lg:mt-0.5">
												<Icon aria-hidden="true" size={16} />
											</span>
											<span class="min-w-0 text-left">
												<strong class="block font-medium text-sm">
													{category.label}
												</strong>
												<span class="hidden whitespace-normal text-label-sm leading-4 text-muted-foreground lg:block">
													{category.description}
												</span>
											</span>
											<Show when={hasError()}>
												<span
													aria-hidden="true"
													class="ml-auto size-2 shrink-0 rounded-full bg-destructive lg:mt-1.5"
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
						<div
							aria-hidden="true"
							class="pointer-events-none absolute inset-y-0 right-0 z-10 w-8 bg-gradient-to-l from-background to-transparent lg:hidden"
						/>
					</div>
				</div>
			)}
		</props.form.Subscribe>
	);
}
