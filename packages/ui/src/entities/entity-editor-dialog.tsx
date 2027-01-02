import { cn } from "../utils/cn";
import { t } from "@solid-imager/i18n";
import type { JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";
import { useEditorViewport } from "../hooks/use-editor-viewport";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "../primitives/alert-dialog";
import { Button } from "../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../primitives/dialog";
import { FormError } from "../primitives/form-message";

export type EditorControls = {
	requestClose: () => void;
	confirming: () => boolean;
};

export function EntityEditorDialog(props: {
	open: boolean;
	trigger?: JSX.Element;
	title: string;
	description: string;
	discardDescription: string;
	discardTitle?: string;
	size?: "form" | "tags" | "picker";
	showDescription?: boolean;
	formId?: string;
	dirty: boolean;
	busy: boolean;
	disabled?: boolean;
	error?: string | null;
	submitLabel: string;
	cancelLabel?: string;
	destructive?: boolean;
	hint?: { id: string; text: string };
	onOpen?: () => void;
	onOpenAutoFocus?: (event: Event) => void;
	onClose: () => void;
	onSubmit: () => void;
	children: (controls: EditorControls) => JSX.Element;
}) {
	// The media sidebar moves between panels on resize. Keep the open dialog
	// in a stable DOM parent so it stays in the browser's modal top layer.
	const container = typeof document === "undefined" ? undefined : document.body;
	const viewport = useEditorViewport(() => props.open);
	const [confirming, setConfirming] = createSignal(false);
	const requestClose = () => {
		if (props.busy) return;
		if (props.dirty) setConfirming(true);
		else props.onClose();
	};
	return (
		<>
			<Dialog
				container={container}
				open={props.open}
				onOpenChange={(open) => {
					if (!open) return requestClose();
					setConfirming(false);
					props.onOpen?.();
				}}
			>
				{props.trigger}
				<DialogContent
					data-editor-viewport={viewport() ? "" : undefined}
					style={{
						"--editor-top": viewport()?.top,
						"--editor-height": viewport()?.height,
					}}
					closeDisabled={props.busy}
					onOpenAutoFocus={props.onOpenAutoFocus}
					class={cn(
						"workspace-theme @container/editor flex data-[editor-viewport]:translate-x-0 data-[editor-viewport]:translate-y-0 flex-col gap-0 overflow-hidden rounded-lg bg-card p-0 [&>button]:top-2 [&>button]:right-2 [&>button]:z-20 [&>button]:grid [&>button]:size-11 [&>button]:place-items-center",
						props.size === "form"
							? "max-w-xl"
							: props.size === "tags"
								? "h-112 max-w-xl"
								: "h-dialog-screen max-w-5xl sm:h-168",
					)}
				>
					<DialogHeader class="bg-card p-4 pr-14 text-start sm:px-5 sm:pr-14">
						<DialogTitle class="text-balance">{props.title}</DialogTitle>
						<DialogDescription
							class={
								props.showDescription
									? "in-data-[editor-viewport]:sr-only @max-[17rem]/editor:sr-only"
									: "sr-only"
							}
						>
							{props.description}
						</DialogDescription>
					</DialogHeader>
					{props.children({ requestClose, confirming })}
					<FormError
						class="shrink-0 px-4 py-2 wrap-anywhere"
						message={props.error}
					/>
					<DialogFooter class="flex-row flex-wrap items-center justify-end border-t border-border bg-card px-3 py-3 in-data-[editor-viewport]:py-2 sm:px-5 [&>button]:w-auto [&>button]:h-auto [&>button]:whitespace-normal @max-[17rem]/editor:gap-1 @max-[17rem]/editor:[&>button]:px-1 @max-[17rem]/editor:[&>button]:text-xs">
						<Show when={props.hint}>
							{(hint) => (
								<p
									id={hint().id}
									class="mr-auto @max-[17rem]/editor:basis-full text-balance text-xs text-foreground"
								>
									{hint().text}
								</p>
							)}
						</Show>
						<Button
							type="button"
							variant="outline"
							disabled={props.busy}
							onClick={requestClose}
						>
							{props.cancelLabel ?? t("actions.cancel")}
						</Button>
						<Button
							type={props.formId ? "submit" : "button"}
							form={props.formId}
							data-entity-save=""
							variant={props.destructive ? "destructive" : "default"}
							aria-busy={props.busy}
							aria-describedby={props.hint?.id}
							disabled={props.busy || props.disabled}
							onClick={props.formId ? undefined : props.onSubmit}
						>
							{props.submitLabel}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			<AlertDialog
				container={container}
				open={props.open && confirming()}
				onOpenChange={setConfirming}
			>
				<AlertDialogContent class="workspace-theme rounded-lg">
					<AlertDialogHeader>
						<AlertDialogTitle>
							{props.discardTitle ?? t("relationsEditor.discardChanges")}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{props.discardDescription}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>
							{t("configScreen.keepEditing")}
						</AlertDialogCancel>
						<AlertDialogAction
							variant="destructive"
							onClick={() => {
								setConfirming(false);
								props.onClose();
							}}
						>
							{t("actions.discard")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}
