import { t } from "@solid-imager/i18n";
import type { McpConfig, McpToolInfo } from "@solid-imager/core/config";
import { useQuery } from "@tanstack/solid-query";
import { createSignal, For, Show } from "solid-js";
import { EmptyState, ErrorState } from "../primitives/async-state";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../primitives/checkbox";
import { Input } from "../primitives/input";
import { configQueryKeys } from "../query-options/config-query";
import { ListSkeleton, LoadingRegion } from "../primitives/skeleton";

type Props = {
	value: McpConfig;
	onChange: (value: McpConfig) => void;
	loadCatalog: () => Promise<McpToolInfo[]>;
};

function toolTitle(tool: McpToolInfo) {
	return tool.name === "select_search_source"
		? t("mcpPublicationSettings.selectSearchSource")
		: tool.title;
}

export function McpPublicationSettings(props: Props) {
	const [filter, setFilter] = createSignal("");
	const catalog = useQuery(() => ({
		queryKey: [...configQueryKeys.all(), "mcpCatalog"],
		queryFn: props.loadCatalog,
	}));
	const matches = () =>
		(readQueryData(catalog) ?? []).filter((tool) =>
			[tool.name, toolTitle(tool), tool.group]
				.join(" ")
				.toLowerCase()
				.includes(filter().trim().toLowerCase()),
		);
	const setPublished = (
		surface: keyof McpConfig,
		name: string,
		enabled: boolean,
	) => {
		const names = new Set(props.value[surface]);
		if (enabled) names.add(name);
		else names.delete(name);
		props.onChange({ ...props.value, [surface]: [...names] });
	};
	return (
		<fieldset class="min-w-0 space-y-4 border-border border-b pb-8">
			<legend class="mb-4 block font-semibold text-base text-foreground">
				{t("mcpPublicationSettings.mCPToolAvailability")}
			</legend>
			<p class="text-sm text-muted-foreground">
				{t(
					"mcpPublicationSettings.chooseWhichOperationsToExposeThroughHTTPMCPFor",
				)}
			</p>
			<Input
				aria-label={t("mcpPublicationSettings.filterTools")}
				placeholder={t("mcpPublicationSettings.filterByToolNameOrDescription")}
				value={filter()}
				onInput={(e) => setFilter(e.currentTarget.value)}
			/>
			<Show when={catalog.isPending}>
				<LoadingRegion
					label={t("mcpPublicationSettings.loadingAvailableTools")}
				>
					<ListSkeleton count={4} />
				</LoadingRegion>
			</Show>
			<Show when={catalog.isError}>
				<ErrorState
					onRetry={() => void catalog.refetch()}
					title={t("mcpPublicationSettings.couldNotLoadAvailableTools")}
				/>
			</Show>
			<Show when={catalog.isSuccess && matches().length === 0}>
				<EmptyState title={t("mcpPublicationSettings.noMatchingTools")} />
			</Show>
			<For each={matches()}>
				{(tool) => (
					<div class="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-sm">
						<div class="min-w-0">
							<div class="break-all font-medium">{tool.name}</div>
							<div class="text-muted-foreground">{toolTitle(tool)}</div>
						</div>
						<div class="flex flex-wrap gap-4">
							<For
								each={
									tool.webOnly ? (["web"] as const) : (["http", "web"] as const)
								}
							>
								{(surface) => (
									<Checkbox
										class="flex min-h-11 items-center gap-2 sm:min-h-9"
										checked={props.value[surface].includes(tool.name)}
										onChange={(enabled) =>
											setPublished(surface, tool.name, enabled)
										}
									>
										<CheckboxControl />
										<CheckboxLabel>
											{surface === "http"
												? t("mcpPublicationSettings.hTTPMCP")
												: t("mcpPublicationSettings.webMCP")}
											<span class="sr-only"> {tool.name}</span>
										</CheckboxLabel>
									</Checkbox>
								)}
							</For>
						</div>
					</div>
				)}
			</For>
		</fieldset>
	);
}

import { readQueryData } from "../shared/query-state";
