import { createSignal } from "solid-js";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "../../primitives/alert-dialog";
import { t } from "@solid-imager/i18n";
import { Button } from "../../primitives/button";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../../primitives/checkbox";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "../../primitives/select";
import {
	JOB_BULK_ACTIONS,
	type JobBulkAction,
	jobBulkActionLabel,
} from "./jobs-filters";

export function JobsBulkActions(props: {
	action: JobBulkAction | null;
	allSelected: boolean;
	hasSelection: boolean;
	isApplying: boolean;
	onActionChange: (action: JobBulkAction | null) => void;
	onApply: () => void | Promise<void>;
	onToggleAll: () => void;
	selectableCount: number;
	selectedCount: number;
}) {
	const [confirming, setConfirming] = createSignal(false);
	let keepButton: HTMLButtonElement | undefined;
	return (
		<div class="mb-3 flex flex-col gap-3 rounded-md border border-border bg-card p-3 @2xl/jobs-list:flex-row @2xl/jobs-list:items-center @2xl/jobs-list:justify-between">
			<div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
				<Checkbox
					disabled={props.isApplying || !props.selectableCount}
					checked={props.allSelected}
					class="flex min-h-11 min-w-0 items-center gap-2 sm:min-h-9"
					indeterminate={props.hasSelection && !props.allSelected}
					onChange={props.onToggleAll}
				>
					<CheckboxControl class="border-input bg-card data-[checked]:border-primary data-[checked]:bg-primary" />
					<CheckboxLabel class="font-medium text-xs text-muted-foreground">
						{props.allSelected
							? t("actions.clearSelection")
							: t("jobsScreen.selectAllJobs")}
					</CheckboxLabel>
				</Checkbox>
				<span aria-live="polite" class="text-xs text-muted-foreground">
					{t("jobsScreen.selectedJobs", {
						value0: String(props.selectedCount.toLocaleString()),
						value1: String(props.selectableCount.toLocaleString()),
					})}
				</span>
			</div>
			<div class="flex flex-col gap-2 @2xs/jobs-list:flex-row @2xs/jobs-list:items-center @2xl/jobs-list:shrink-0">
				<Select<JobBulkAction>
					class="min-w-0 @2xs/jobs-list:flex-1 @2xl/jobs-list:w-52 @2xl/jobs-list:flex-none"
					itemComponent={(selectProps) => (
						<SelectItem item={selectProps.item}>
							{jobBulkActionLabel(selectProps.item.rawValue)}
						</SelectItem>
					)}
					onChange={props.onActionChange}
					options={[...JOB_BULK_ACTIONS]}
					placeholder={t("jobsScreen.chooseAction")}
					value={props.action}
				>
					<SelectTrigger
						aria-label={t("jobsScreen.bulkJobAction")}
						class="gap-2 bg-card text-start sm:min-h-9"
						disabled={props.isApplying}
					>
						<SelectValue<JobBulkAction>>
							{(state) => {
								const action = state.selectedOption();
								return action
									? jobBulkActionLabel(action)
									: t("jobsScreen.chooseAction");
							}}
						</SelectValue>
					</SelectTrigger>
					<SelectContent />
				</Select>
				<Button
					aria-busy={props.isApplying}
					class="min-h-11 shrink-0 sm:min-h-9"
					disabled={
						props.isApplying || !props.hasSelection || props.action === null
					}
					variant={props.action === "delete" ? "destructive" : "default"}
					onClick={() =>
						props.action === "delete"
							? setConfirming(true)
							: void props.onApply()
					}
					size="sm"
				>
					{props.isApplying ? t("jobsScreen.applying") : t("actions.apply")}
				</Button>
				<AlertDialog open={confirming()} onOpenChange={setConfirming}>
					<AlertDialogContent initialFocus={() => keepButton}>
						<AlertDialogHeader>
							<AlertDialogTitle>
								{t("jobsScreen.confirmDelete", {
									value0: props.selectedCount.toLocaleString(),
								})}
							</AlertDialogTitle>
							<AlertDialogDescription>
								{t("jobsScreen.deleteDescription")}
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel
								ref={(button) => {
									keepButton = button;
								}}
							>
								{t("actions.cancel")}
							</AlertDialogCancel>
							<AlertDialogAction
								disabled={!props.hasSelection || props.isApplying}
								variant="destructive"
								onClick={() => void props.onApply()}
							>
								{t("actions.delete")}
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>
			</div>
		</div>
	);
}
