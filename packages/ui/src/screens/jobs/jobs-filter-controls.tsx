import { t } from "@solid-imager/i18n";
import { Show } from "solid-js";
import { Button } from "../../primitives/button";
import { jobTypeLabel } from "../../shared/display-labels";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "../../primitives/select";
import { JOB_FILTERS, type JobFilter } from "./jobs-filters";

export function JobsFilterControls(props: {
	activeFilter: string;
	detailOpen: boolean;
	hasJobTypesError: boolean;
	jobTypes: string[];
	onRetryTypes: () => void;
	onStatusChange: (status: string) => void;
	onTypeChange: (type: string | undefined) => void;
	type: string | undefined;
}) {
	return (
		<div class="mb-4 flex flex-wrap items-end gap-2">
			<Select<string>
				class={`min-w-0 flex-1 basis-32 ${props.detailOpen ? "" : "sm:max-w-64"}`}
				placeholder={t("jobsScreen.allTypes")}
				options={["", ...props.jobTypes]}
				value={props.type ?? ""}
				onChange={(type) => {
					props.onTypeChange(type || undefined);
				}}
				itemComponent={(itemProps) => (
					<SelectItem item={itemProps.item}>
						{itemProps.item.rawValue
							? jobTypeLabel(itemProps.item.rawValue)
							: t("jobsScreen.allTypes")}
					</SelectItem>
				)}
			>
				<SelectTrigger
					aria-label={t("jobsScreen.jobTypeFilter")}
					class="min-h-11 gap-2 bg-card text-start sm:min-h-9"
				>
					<SelectValue<string>>
						{(state) => {
							const selected = state.selectedOption();
							return selected
								? jobTypeLabel(selected)
								: t("jobsScreen.allTypes");
						}}
					</SelectValue>
				</SelectTrigger>
				<SelectContent />
			</Select>
			<Select<JobFilter>
				class={`min-w-0 flex-1 basis-32 ${props.detailOpen ? "" : "sm:max-w-64 lg:hidden"}`}
				disallowEmptySelection
				options={[...JOB_FILTERS]}
				optionTextValue="label"
				optionValue="value"
				value={JOB_FILTERS.find(
					(filter) => filter.value === props.activeFilter,
				)}
				onChange={(filter) => {
					if (filter) props.onStatusChange(filter.value);
				}}
				itemComponent={(itemProps) => (
					<SelectItem item={itemProps.item}>
						{itemProps.item.rawValue.label}
					</SelectItem>
				)}
			>
				<SelectTrigger
					aria-label={t("jobsScreen.jobStatusFilter")}
					class="min-h-11 gap-2 bg-card text-start sm:min-h-9"
				>
					<SelectValue<JobFilter>>
						{(state) =>
							props.activeFilter === "all"
								? t("jobsScreen.allStatuses")
								: state.selectedOption()?.label
						}
					</SelectValue>
				</SelectTrigger>
				<SelectContent />
			</Select>
			<Show when={props.hasJobTypesError}>
				<Button
					class="min-h-11 sm:min-h-9"
					onClick={props.onRetryTypes}
					variant="outline"
				>
					{t("jobsScreen.retryTypes")}
				</Button>
			</Show>
		</div>
	);
}
