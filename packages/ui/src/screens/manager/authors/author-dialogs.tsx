import { t } from "@solid-imager/i18n";
import { Show } from "solid-js";
import { Alert, AlertDescription } from "../../../primitives/alert";
import { Button } from "../../../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../../../primitives/dialog";

export type AuthorConfirmationAction = "correct" | "remove" | "merge";

export function AuthorConfirmationDialog(props: {
	confirmation: AuthorConfirmationAction | null;
	sourceName: string | undefined;
	targetName: string | undefined;
	selectedCount: number;
	busy: boolean;
	error: string;
	onClose: () => void;
	onConfirm: () => void;
}) {
	return (
		<Dialog
			open={props.confirmation !== null}
			onOpenChange={(open) => {
				if (!open && !props.busy) props.onClose();
			}}
		>
			<DialogContent closeDisabled={props.busy}>
				<DialogHeader>
					<DialogTitle>
						{props.confirmation === "merge"
							? t("authors.confirmAuthorMerge")
							: t("authors.confirmMediaAuthorChanges")}
					</DialogTitle>
					<DialogDescription>
						{props.confirmation === "merge"
							? t("authors.moveAllMediaExternalAccountsAndTagsFromValue", {
									value0: String(props.sourceName),
									value1: String(props.targetName),
								})
							: t("authors.applyValueForValueToValueSelectedItemsOther", {
									value0: String(props.selectedCount),
									value1: String(props.sourceName),
									value2: String(
										props.confirmation === "remove"
											? t("authors.remove")
											: t("authors.reassignToValue", {
													value0: String(props.targetName),
												}),
									),
								})}
					</DialogDescription>
				</DialogHeader>
				<Show when={props.error}>
					<Alert variant="destructive">
						<AlertDescription>{props.error}</AlertDescription>
					</Alert>
				</Show>
				<DialogFooter>
					<Button
						variant="outline"
						disabled={props.busy}
						onClick={props.onClose}
					>
						{t("actions.cancel")}
					</Button>
					<Button disabled={props.busy} onClick={props.onConfirm}>
						{props.busy ? t("status.saving") : t("authors.confirmAndRun")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
