import { debounce } from "@solid-primitives/scheduled";
import { t } from "@solid-imager/i18n";
import type { Author } from "@solid-imager/core/authors";
import type { Character } from "@solid-imager/core/characters";
import type { Ip } from "@solid-imager/core/ips";
import type { Project } from "@solid-imager/core/projects";
import type { SearchState } from "@solid-imager/core/search";
import type { TagResponse } from "@solid-imager/core/tags";
import { createEffect, createSignal, onCleanup, untrack } from "solid-js";
import type { StoreSetter } from "solid-js";
import { Button } from "../primitives/button";
import { EntityPicker } from "../entities/entity-picker";
import {
	TextField,
	TextFieldInput,
	TextFieldLabel,
} from "../primitives/text-field";
import { cn } from "../utils/cn";

export type FilenameDraft = {
	commit: () => void;
	holdForApply: (event: PointerEvent) => void;
};

type SearchFiltersProps = {
	state: SearchState;
	setState: StoreSetter<SearchState>;
	tags: TagResponse[] | undefined;
	projects: Project[] | undefined;
	ips: Ip[] | undefined;
	characters: Character[] | undefined;
	authors: Author[] | undefined;
	onSearch?: () => void;
	className?: string;
	usePopover?: boolean;
	filenameResetRevision?: number;
	registerFilenameDraft?: (draft: FilenameDraft | undefined) => void;
};

const FILENAME_DEBOUNCE_MS = 250;

export function SearchFilters(props: SearchFiltersProps) {
	const [filenameDraft, setFilenameDraft] = createSignal(
		untrack(() => props.state.searchQuery),
	);
	let isComposingFilename = false;
	const scheduleFilenameQuery = debounce(
		(value: string) => flushFilenameQuery(value),
		FILENAME_DEBOUNCE_MS,
	);
	createEffect(
		() => [props.state.searchQuery, props.filenameResetRevision] as const,
		([externalQuery]) => {
			scheduleFilenameQuery.clear();
			if (!isComposingFilename) setFilenameDraft(externalQuery);
		},
	);

	const flushFilenameQuery = (value: string) => {
		scheduleFilenameQuery.clear();
		if (props.state.searchQuery !== value) {
			props.setState((draft) => {
				draft.searchQuery = value;
			});
		}
	};

	let pendingPress: AbortController | undefined;
	const commitFilename = () => {
		if (!isComposingFilename) flushFilenameQuery(filenameDraft());
	};
	// Publishing on blur can move the filter trigger and its anchored Apply
	// button between pointerdown and click. Keep the draft local during the press.
	const holdForApply = (event: PointerEvent) => {
		if (!event.isPrimary || event.button !== 0) return;
		pendingPress?.abort();
		const press = new AbortController();
		pendingPress = press;
		scheduleFilenameQuery.clear();
		const release = (end: PointerEvent) => {
			if (end.pointerId !== event.pointerId) return;
			press.abort();
			pendingPress = undefined;
			// A click commits synchronously and clears this timer. A cancelled
			// press must still resume normal live filtering.
			if (!isComposingFilename) scheduleFilenameQuery(filenameDraft());
		};
		for (const type of ["pointerup", "pointercancel"] as const) {
			window.addEventListener(type, release, {
				capture: true,
				signal: press.signal,
			});
		}
	};
	const register = untrack(() => props.registerFilenameDraft);
	register?.({ commit: commitFilename, holdForApply });
	onCleanup(() => {
		pendingPress?.abort();
		scheduleFilenameQuery.clear();
		register?.(undefined);
	});

	return (
		<div class={cn("@container", props.className)}>
			<div class="grid grid-cols-1 gap-x-4 gap-y-3 @[28rem]:grid-cols-2">
				<TextField class="space-y-1.5 @[28rem]:col-span-2">
					<TextFieldLabel>{t("searchFilters.filenameSearch")}</TextFieldLabel>
					<TextFieldInput
						onBlur={(event) => {
							if (
								pendingPress ||
								(event.relatedTarget instanceof Element &&
									event.relatedTarget.hasAttribute("data-apply-search"))
							)
								return;
							commitFilename();
						}}
						onCompositionStart={() => {
							isComposingFilename = true;
							scheduleFilenameQuery.clear();
						}}
						onCompositionEnd={(e) => {
							isComposingFilename = false;
							const next = e.currentTarget.value;
							setFilenameDraft(next);
							if (!pendingPress) scheduleFilenameQuery(next);
						}}
						onInput={(e) => {
							const next = e.currentTarget.value;
							setFilenameDraft(next);
							if (!pendingPress && !isComposingFilename && !e.isComposing) {
								scheduleFilenameQuery(next);
							}
						}}
						onKeyDown={(e) => {
							if (
								e.key === "Enter" &&
								!isComposingFilename &&
								!e.isComposing &&
								// oxlint-disable-next-line typescript/no-deprecated -- Safari may send 229 after compositionend.
								e.keyCode !== 229
							) {
								flushFilenameQuery(e.currentTarget.value);
							}
						}}
						placeholder={t("searchFilters.enterAFilename")}
						type="text"
						value={filenameDraft()}
					/>
				</TextField>

				<EntityPicker
					multiple
					byName
					items={props.tags ?? []}
					label={t("searchFilters.tagsMatchAll")}
					placeholder={t("searchFilters.searchTags")}
					value={props.state.selectedTags}
					onChange={(values) =>
						props.setState((draft) => {
							draft.selectedTags = values;
						})
					}
				/>
				<EntityPicker
					multiple
					byName
					items={props.ips ?? []}
					label={t("searchFilters.iP")}
					placeholder={t("searchFilters.searchIPs")}
					value={props.state.selectedIps}
					onChange={(values) =>
						props.setState((draft) => {
							draft.selectedIps = values;
						})
					}
				/>
				<EntityPicker
					multiple
					byName
					items={props.characters ?? []}
					label={t("labels.characters")}
					placeholder={t("searchFilters.searchCharacters")}
					value={props.state.selectedCharacters}
					onChange={(values) =>
						props.setState((draft) => {
							draft.selectedCharacters = values;
						})
					}
				/>
				<EntityPicker
					multiple
					byName
					items={props.tags ?? []}
					label={t("searchFilters.excludedTags")}
					placeholder={t("searchFilters.searchExcludedTags")}
					value={props.state.excludeTags}
					onChange={(values) =>
						props.setState((draft) => {
							draft.excludeTags = values;
						})
					}
				/>
				<EntityPicker
					multiple
					byName
					items={props.authors ?? []}
					label={t("labels.authors")}
					placeholder={t("searchFilters.searchAuthorsOrIDs")}
					value={props.state.selectedAuthors}
					onChange={(values) =>
						props.setState((draft) => {
							draft.selectedAuthors = values;
						})
					}
				/>
				<EntityPicker
					multiple
					byName
					items={props.projects ?? []}
					label={t("labels.projects")}
					placeholder={t("searchFilters.searchProjects")}
					value={props.state.selectedProjects}
					onChange={(values) =>
						props.setState((draft) => {
							draft.selectedProjects = values;
						})
					}
				/>
				{props.onSearch && (
					<Button class="w-full @[28rem]:col-span-2" onClick={props.onSearch}>
						{t("actions.search")}
					</Button>
				)}
			</div>
		</div>
	);
}
