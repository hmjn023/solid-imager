import type {
	ClusteringGroupsRequest,
	ClusteringRunSummary,
} from "@solid-imager/core/characters";
import { t } from "@solid-imager/i18n";
import { For, Show } from "solid-js";
import { Button } from "../../../primitives/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "../../../primitives/select";
import {
	TextField,
	TextFieldInput,
	TextFieldLabel,
} from "../../../primitives/text-field";
import { Toggle } from "../../../primitives/toggle";
import { ToggleGroup, ToggleGroupItem } from "../../../primitives/toggle-group";
import { formatClusteringRunTitle } from "./helpers";
import type { CharacterClusteringView } from "./types";

export function ClusteringRunControls(props: {
	runs: ClusteringRunSummary[];
	current: ClusteringRunSummary;
	comparisonOptions: ClusteringRunSummary[];
	comparison: ClusteringRunSummary | undefined;
	view: CharacterClusteringView;
	large: boolean;
	query: string;
	appliedQuery: string;
	sort: ClusteringGroupsRequest["sort"];
	onSelectRun: (run: ClusteringRunSummary) => void;
	onSelectComparison: (runId: string) => void;
	onChangeView: (view: CharacterClusteringView) => void;
	onChangeLarge: (large: boolean) => void;
	onChangeQuery: (query: string) => void;
	onApplyQuery: (query: string) => void;
	onClearQuery: () => void;
	onChangeSort: (sort: ClusteringGroupsRequest["sort"]) => void;
}) {
	return (
		<>
			<div class="grid gap-3 md:grid-cols-2">
				<Select<ClusteringRunSummary>
					options={props.runs}
					value={props.current}
					optionValue="id"
					optionTextValue={formatClusteringRunTitle}
					onChange={(value) => {
						if (value && value.id !== props.current.id) {
							props.onSelectRun(value);
						}
					}}
					itemComponent={(item) => (
						<SelectItem item={item.item}>
							{formatClusteringRunTitle(item.item.rawValue)}
						</SelectItem>
					)}
				>
					<SelectLabel>
						{t("characterClustering.analysisResultToReview")}
					</SelectLabel>
					<SelectTrigger class="w-full min-w-0">
						<SelectValue<ClusteringRunSummary>>
							{(state) => (
								<span class="truncate">
									{state.selectedOption()
										? formatClusteringRunTitle(state.selectedOption())
										: ""}
								</span>
							)}
						</SelectValue>
					</SelectTrigger>
					<SelectContent />
				</Select>
				<div class="flex min-w-0 items-end gap-2">
					<div class="min-w-0 flex-1">
						<Select<ClusteringRunSummary>
							options={props.comparisonOptions}
							value={props.comparison ?? null}
							optionValue="id"
							optionTextValue={formatClusteringRunTitle}
							placeholder={t("characterClustering.chooseComparison")}
							onChange={(value) => {
								props.onSelectComparison(value?.id ?? "");
							}}
							itemComponent={(item) => (
								<SelectItem item={item.item}>
									{formatClusteringRunTitle(item.item.rawValue)}
								</SelectItem>
							)}
						>
							<SelectLabel>
								{t(
									"characterClustering.compareDifferentSettingsOnTheSameImages",
								)}
							</SelectLabel>
							<SelectTrigger class="w-full min-w-0">
								<SelectValue<ClusteringRunSummary>>
									{(state) => (
										<span class="truncate">
											{state.selectedOption()
												? formatClusteringRunTitle(state.selectedOption())
												: ""}
										</span>
									)}
								</SelectValue>
							</SelectTrigger>
							<SelectContent />
						</Select>
					</div>
					<Show when={props.comparison}>
						<Button
							aria-label={t("characterClustering.clearComparison")}
							onClick={() => props.onSelectComparison("")}
							variant="outline"
						>
							{t("actions.clear")}
						</Button>
					</Show>
				</div>
			</div>
			<dl class="grid grid-cols-2 gap-3 border-y py-3 md:grid-cols-4">
				<div>
					<dt class="text-xs text-muted-foreground">
						{t("characterClustering.targetImages")}
					</dt>
					<dd class="text-lg font-semibold tabular-nums">
						{t("characterClustering.valueImages", {
							value0: String(props.current.points.toLocaleString()),
						})}
					</dd>
				</div>
				<div>
					<dt class="text-xs text-muted-foreground">
						{t("characterClustering.groups")}
					</dt>
					<dd class="text-lg font-semibold tabular-nums">
						{t("characterClustering.valueGroups", {
							value0: String(props.current.clusters.toLocaleString()),
						})}
					</dd>
				</div>
				<div>
					<dt class="text-xs text-muted-foreground">
						{t("characterClustering.grouped")}
					</dt>
					<dd class="text-lg font-semibold tabular-nums">
						{t("characterClustering.valueImages", {
							value0: String(props.current.clustered.toLocaleString()),
						})}
					</dd>
				</div>
				<div>
					<dt class="text-xs text-muted-foreground">
						{t("characterClustering.noise")}
					</dt>
					<dd class="text-lg font-semibold tabular-nums">
						{t("pixivScreen.imageCount", {
							count: props.current.noise.toLocaleString(),
						})}{" "}
						<span class="text-sm font-normal text-muted-foreground">
							(
							{(
								(props.current.noise / Math.max(1, props.current.points)) *
								100
							).toFixed(1)}
							%)
						</span>
					</dd>
				</div>
			</dl>
			<p class="text-xs text-muted-foreground">
				{t(
					"characterClustering.valueValueExistingLabelsReflectTheTimeOfAnalysis",
					{
						value0: String(
							props.current.soloOnly
								? t(
										"characterClustering.onlyMediaTaggedSoloIsIncludedNotVerifiedBy",
									)
								: t("characterClustering.theseResultsHaveNoPersonCountFilter"),
						),
					},
				)}
			</p>
			<div class="flex flex-wrap items-center gap-2">
				<ToggleGroup
					class="flex-wrap justify-start gap-2"
					onChange={(value) => {
						if (value === "groups" || value === "noise") {
							props.onChangeView(value);
						}
					}}
					value={props.view}
					variant="outline"
				>
					<ToggleGroupItem
						class="min-h-11 px-4 data-[pressed]:border-primary data-[pressed]:bg-primary data-[pressed]:text-primary-foreground data-[pressed]:hover:bg-primary/90 data-[pressed]:hover:text-primary-foreground sm:min-h-9"
						value="groups"
					>
						{t("characterClustering.viewGroups")}
					</ToggleGroupItem>
					<ToggleGroupItem
						class="min-h-11 px-4 data-[pressed]:border-primary data-[pressed]:bg-primary data-[pressed]:text-primary-foreground data-[pressed]:hover:bg-primary/90 data-[pressed]:hover:text-primary-foreground sm:min-h-9"
						value="noise"
					>
						{t("characterClustering.viewNoise")}
					</ToggleGroupItem>
				</ToggleGroup>
				<Toggle
					class="min-h-11 px-4 hover:bg-muted hover:text-foreground data-[pressed]:bg-accent data-[pressed]:text-primary sm:min-h-9"
					onChange={props.onChangeLarge}
					pressed={props.large}
				>
					{props.large
						? t("characterClustering.smallerImages")
						: t("characterClustering.largerImages")}
				</Toggle>
			</div>
			<form
				class="flex flex-wrap items-end gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					props.onApplyQuery(props.query);
				}}
			>
				<TextField
					class="min-w-0 flex-1"
					value={props.query}
					onChange={props.onChangeQuery}
				>
					<TextFieldLabel>
						{t("characterClustering.filterByExistingLabelOrFilename")}
					</TextFieldLabel>
					<TextFieldInput
						maxLength={200}
						placeholder={t("characterClustering.characterNameOrFilename")}
						type="search"
					/>
				</TextField>
				<Button type="submit">{t("characterClustering.filter")}</Button>
				<Show when={props.appliedQuery}>
					<Button onClick={props.onClearQuery} variant="outline">
						{t("actions.clear")}
					</Button>
				</Show>
			</form>
			<Show when={props.view === "groups"}>
				<ToggleGroup
					class="flex-wrap justify-start gap-2"
					onChange={(value) => {
						if (value === "size" || value === "mixed" || value === "weak") {
							props.onChangeSort(value);
						}
					}}
					value={props.sort}
				>
					<For
						each={
							[
								{
									value: "size",
									label: t("characterClustering.mostImagesFirst"),
								},
								{
									value: "mixed",
									label: t("characterClustering.mixedLabelsFirst"),
								},
								{
									value: "weak",
									label: t("characterClustering.lowestMembershipStrengthFirst"),
								},
							] as const
						}
					>
						{(option) => (
							<ToggleGroupItem
								class="min-h-11 px-4 text-xs data-[pressed]:bg-secondary data-[pressed]:text-secondary-foreground data-[pressed]:hover:bg-secondary/80 data-[pressed]:hover:text-secondary-foreground sm:min-h-9"
								value={option.value}
							>
								{option.label}
							</ToggleGroupItem>
						)}
					</For>
				</ToggleGroup>
			</Show>
		</>
	);
}
