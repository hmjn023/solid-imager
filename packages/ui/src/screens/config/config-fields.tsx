import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, Show, untrack } from "solid-js";
import { getFormErrorMessage } from "../../primitives/form-message";
import {
	TextField,
	TextFieldErrorMessage,
	TextFieldLabel,
	TextFieldTextArea,
} from "../../primitives/text-field";
import { areStringArraysEqual, parseCommaSeparatedList } from "./config-form";

export function ConfigField(props: {
	name: string;
	label: string;
	errors: readonly unknown[];
	description?: JSX.Element;
	children: JSX.Element;
}) {
	return (
		<TextField
			class="gap-2"
			name={props.name}
			validationState={props.errors.length > 0 ? "invalid" : "valid"}
		>
			<TextFieldLabel>{props.label}</TextFieldLabel>
			{props.children}
			<Show when={getFormErrorMessage(props.errors[0])}>
				{(message) => (
					<TextFieldErrorMessage class="text-sm leading-5">
						{message()}
					</TextFieldErrorMessage>
				)}
			</Show>
			{props.description}
		</TextField>
	);
}

export function CommaSeparatedTextarea(props: {
	value: string[] | undefined;
	placeholder?: string;
	onChange: (value: string[]) => void;
	onBlur: () => void;
}) {
	const [draft, setDraft] = createSignal(
		untrack(() => (props.value ?? []).join(", ")),
	);

	createEffect(
		() => [...(props.value ?? [])],
		(external) => {
			setDraft((current) =>
				areStringArraysEqual(parseCommaSeparatedList(current), external)
					? current
					: external.join(", "),
			);
		},
	);

	return (
		<TextFieldTextArea
			class="min-h-thumbnail-preview"
			onBlur={() => {
				setDraft((props.value ?? []).join(", "));
				props.onBlur();
			}}
			onValueChange={(raw) => {
				setDraft(raw);
				props.onChange(parseCommaSeparatedList(raw));
			}}
			placeholder={props.placeholder}
			value={draft()}
		/>
	);
}
