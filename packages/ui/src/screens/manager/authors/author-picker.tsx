import type { Author } from "@solid-imager/core/authors";
import { t } from "@solid-imager/i18n";
import { createMemo } from "solid-js";
import {
	Combobox,
	ComboboxContent,
	ComboboxControl,
	ComboboxInput,
	ComboboxItem,
	ComboboxItemLabel,
	ComboboxLabel,
	ComboboxTrigger,
} from "../../../primitives/combobox";
import { createDebouncedSignal } from "../../../utils/debounce";

export function authorLabel(author: Author): string {
	const accounts = author.accounts
		?.map(
			(account) =>
				`${account.platform ?? t("status.unknown")}: ${account.accountId}`,
		)
		.join(" / ");
	return t("authors.valueValueValue", {
		value0: author.name,
		value1:
			accounts || author.accountId ? ` (${accounts || author.accountId})` : "",
		value2: author.id.slice(0, 8),
	});
}

export function AuthorPicker(props: {
	label: string;
	options: Author[];
	value: Author | null;
	disabled?: boolean;
	onChange: (author: Author | null) => void;
}) {
	const [filterText, setFilterText] = createDebouncedSignal("", 150);
	const searchableAuthors = createMemo(() =>
		props.options.map((author) => {
			const label = authorLabel(author);
			return { author, label, searchText: label.toLowerCase() };
		}),
	);
	const labels = createMemo(
		() =>
			new Map(
				searchableAuthors().map(({ author, label }) => [author.id, label]),
			),
	);
	const getLabel = (author: Author) =>
		labels().get(author.id) ?? authorLabel(author);
	const filteredAuthors = createMemo(() => {
		const query = filterText().toLowerCase();
		const matches: Author[] = [];
		for (const { author, searchText } of searchableAuthors()) {
			if (!searchText.includes(query)) continue;
			matches.push(author);
			if (matches.length === 100) break;
		}
		return matches;
	});
	const filteredIds = createMemo(
		() => new Set(filteredAuthors().map((author) => author.id)),
	);
	const options = createMemo(() => {
		const selected = props.value;
		// Keep the current selection available when the search filters it out.
		return selected && !filteredIds().has(selected.id)
			? [...filteredAuthors(), selected]
			: filteredAuthors();
	});

	return (
		<Combobox<Author>
			options={options()}
			value={props.value}
			onChange={props.onChange}
			onInputChange={setFilterText}
			// Filter only after the debounce; do not repeat live filtering on each keystroke.
			defaultFilter={(author) => filteredIds().has(author.id)}
			disabled={props.disabled}
			optionValue="id"
			optionTextValue={getLabel}
			optionLabel={getLabel}
			itemComponent={(item) => (
				<ComboboxItem item={item.item}>
					<ComboboxItemLabel>{item.item.textValue}</ComboboxItemLabel>
				</ComboboxItem>
			)}
		>
			<ComboboxLabel>{props.label}</ComboboxLabel>
			<ComboboxControl class="mt-1 w-full">
				<ComboboxInput
					placeholder={t("authors.searchByAuthorNameOrUsername")}
				/>
				<ComboboxTrigger
					aria-label={t("authors.candidatesForValue", {
						value0: String(props.label),
					})}
				/>
			</ComboboxControl>
			<ComboboxContent />
		</Combobox>
	);
}
