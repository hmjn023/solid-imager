import { debounce } from "@solid-primitives/scheduled";
import { t } from "@solid-imager/i18n";
import { createSignal } from "solid-js";
import { toast } from "./toast";
import { cn } from "../utils/cn";

type ClipboardCopyProps = {
	text: string;
	label?: string;
	class?: string;
	iconSize?: number;
	compact?: boolean;
	feedback?: "toast" | "check" | "label";
};

const DEFAULT_ICON_SIZE = 14;
const RESET_TIMEOUT = 2000;

function CopyIcon(props: { size?: number; class?: string }) {
	return (
		<svg
			aria-hidden="true"
			class={props.class}
			fill="none"
			height={props.size}
			stroke="currentColor"
			stroke-linecap="round"
			stroke-linejoin="round"
			stroke-width="2"
			viewBox="0 0 24 24"
			width={props.size}
			xmlns="http://www.w3.org/2000/svg"
		>
			<rect height="14" rx="2" ry="2" width="14" x="8" y="8" />
			<path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
		</svg>
	);
}

function CheckIcon(props: { size?: number; class?: string }) {
	return (
		<svg
			aria-hidden="true"
			class={props.class}
			fill="none"
			height={props.size}
			stroke="currentColor"
			stroke-linecap="round"
			stroke-linejoin="round"
			stroke-width="2"
			viewBox="0 0 24 24"
			width={props.size}
			xmlns="http://www.w3.org/2000/svg"
		>
			<polyline points="20 6 9 17 4 12" />
		</svg>
	);
}

export function ClipboardCopy(props: ClipboardCopyProps) {
	const [copied, setCopied] = createSignal(false);
	const local = props,
		others = omit(
			props,
			"text",
			"label",
			"class",
			"iconSize",
			"compact",
			"feedback",
		);

	const reset = debounce(() => setCopied(false), RESET_TIMEOUT);
	const handleCopy = async (e: MouseEvent) => {
		e.preventDefault();
		e.stopPropagation();

		if (!local.text) {
			return;
		}

		// Secure Context check (navigator.clipboard)
		if (!navigator.clipboard) {
			toast.error(t("clipboardCopy.clipboardAPINotSupportedOrNotInASecure"));
			return;
		}

		try {
			await navigator.clipboard.writeText(local.text);
			setCopied(true);
			if (!local.feedback || local.feedback === "toast")
				toast.success(t("clipboardCopy.copiedToClipboard"));

			reset();
		} catch (_error) {
			toast.error(t("clipboardCopy.failedToCopy"));
		}
	};

	return (
		<>
			<button
				aria-label={local.label || t("clipboardCopy.copyToClipboard")}
				class={cn(
					"inline-flex items-center justify-center rounded-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50",
					local.compact ? "p-1" : "min-h-11 min-w-11 sm:min-h-8 sm:min-w-8",
					local.class,
				)}
				onClick={(event) => {
					void handleCopy(event);
				}}
				title={local.label || t("clipboardCopy.copyToClipboard")}
				type="button"
				{...others}
			>
				{copied() ? (
					<CheckIcon
						class={
							local.feedback === "label"
								? "text-current"
								: "text-success-foreground"
						}
						size={local.iconSize || DEFAULT_ICON_SIZE}
					/>
				) : (
					<CopyIcon
						class={
							local.feedback === "label"
								? "text-current"
								: "text-muted-foreground hover:text-foreground"
						}
						size={local.iconSize || DEFAULT_ICON_SIZE}
					/>
				)}
				{local.feedback === "label" &&
					(copied()
						? t("clipboardCopy.copiedToClipboard")
						: local.label || t("clipboardCopy.copyToClipboard"))}
			</button>
			<span aria-live="polite" class="sr-only">
				{copied() ? t("clipboardCopy.copiedToClipboard") : ""}
			</span>
		</>
	);
}

import { omit } from "solid-js";
