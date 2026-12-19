import { t } from "@solid-imager/i18n";
import type { SearchState, SimilarityScope } from "@solid-imager/core/search";
import ChevronDown from "@lucide/solid/icons/chevron-down";
import { createEffect, createSignal, Show, untrack } from "solid-js";
import type { StoreSetter } from "solid-js";
import { Button } from "../primitives/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "../primitives/collapsible";
import { Input } from "../primitives/input";
import { Label } from "../primitives/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "../primitives/select";

function similarityScopeLabel(scope: string): string {
	if (scope === "media")
		return t("embeddingSearchControls.similarityScopeMedia");
	if (scope === "crop") return t("embeddingSearchControls.similarityScopeCrop");
	return t("embeddingSearchControls.similarityScopeAll");
}

function parseSimilarityScope(value: string | null): SimilarityScope {
	if (value === "media" || value === "crop") return value;
	return "all";
}

export function EmbeddingSearchControls(props: {
	state: SearchState;
	setState: StoreSetter<SearchState>;
	onSearch: () => void;
	id: string;
	registerCommitDraft?: (commit: () => boolean) => void;
}) {
	const initialQuery = untrack(() => props.state.semanticQuery);
	const [draft, setDraft] = createSignal(initialQuery);
	const [textSearchOpen, setTextSearchOpen] = createSignal(
		Boolean(initialQuery.trim()),
	);
	createEffect(
		() => props.state.semanticQuery,
		(query) => {
			setDraft(query);
			if (query.trim()) setTextSearchOpen(true);
		},
	);
	const registerCommitDraft = untrack(() => props.registerCommitDraft);
	registerCommitDraft?.(() => {
		if (!textSearchOpen()) return false;
		const query = draft().trim();
		if (!query || query === props.state.semanticQuery) return false;
		props.setState((draft) => {
			Object.assign(draft, {
				semanticQuery: query,
				similarityAnchorMediaId: null,
				similarityAnchorRegionId: null,
				similarityModel: "embeddinggemma2",
				offset: 0,
				scrollY: 0,
			});
		});
		return true;
	});

	return (
		<div class="space-y-3">
			<Show
				when={
					props.state.similarityAnchorMediaId ||
					props.state.similarityAnchorRegionId
				}
			>
				<div class="space-y-2">
					<Label for={`${props.id}-model`}>
						{t("embeddingSearchControls.similaritySearchModel")}
					</Label>
					<Select
						options={["ccip", "embeddinggemma2"]}
						value={props.state.similarityModel}
						onChange={(value) => {
							props.setState((draft) => {
								draft.similarityModel =
									value === "embeddinggemma2" ? "embeddinggemma2" : "ccip";
							});
						}}
						itemComponent={(item) => (
							<SelectItem item={item.item}>
								{item.item.rawValue === "ccip"
									? t("embeddingSearchControls.cCIPCharacters")
									: t("embeddingSearchControls.embeddingGemma2Visual")}
							</SelectItem>
						)}
					>
						<SelectTrigger
							id={`${props.id}-model`}
							aria-label={t("embeddingSearchControls.similaritySearchModel")}
						>
							<SelectValue<string>>
								{(state) =>
									state.selectedOption() === "ccip"
										? t("embeddingSearchControls.cCIPCharacters")
										: t("embeddingSearchControls.embeddingGemma2Visual")
								}
							</SelectValue>
						</SelectTrigger>
						<SelectContent />
					</Select>
					<Label for={`${props.id}-scope`}>
						{t("embeddingSearchControls.similarityScope")}
					</Label>
					<Select
						options={["all", "media", "crop"]}
						value={props.state.similarityScope}
						onChange={(value) => {
							props.setState((draft) => {
								draft.similarityScope = parseSimilarityScope(value);
							});
						}}
						itemComponent={(item) => (
							<SelectItem item={item.item}>
								{similarityScopeLabel(item.item.rawValue)}
							</SelectItem>
						)}
					>
						<SelectTrigger
							id={`${props.id}-scope`}
							aria-label={t("embeddingSearchControls.similarityScope")}
						>
							<SelectValue<string>>
								{(state) => similarityScopeLabel(state.selectedOption())}
							</SelectValue>
						</SelectTrigger>
						<SelectContent />
					</Select>
				</div>
			</Show>
			<Collapsible
				class="space-y-3"
				open={textSearchOpen()}
				onOpenChange={setTextSearchOpen}
			>
				<CollapsibleTrigger
					as={Button}
					class="group h-auto min-h-11 w-full justify-between whitespace-normal text-left sm:min-h-9"
					type="button"
					variant="outline"
				>
					{t("embeddingSearchControls.naturalLanguageSearchEmbeddingGemma2")}
					<ChevronDown
						aria-hidden="true"
						class="text-muted-foreground transition-transform motion-reduce:transition-none group-data-[open]:rotate-180"
					/>
				</CollapsibleTrigger>
				<CollapsibleContent class="space-y-3 rounded-md border border-border bg-muted/30 p-3">
					<form
						class="space-y-2"
						onSubmit={(event) => {
							event.preventDefault();
							const query = draft().trim();
							if (!query) return;
							props.setState((draft) => {
								Object.assign(draft, {
									semanticQuery: query,
									similarityAnchorMediaId: null,
									similarityAnchorRegionId: null,
									similarityModel: "embeddinggemma2",
									offset: 0,
									scrollY: 0,
								});
							});
							props.onSearch();
						}}
					>
						<Label class="sr-only" for={`${props.id}-text`}>
							{t(
								"embeddingSearchControls.naturalLanguageSearchEmbeddingGemma2",
							)}
						</Label>
						<Input
							id={`${props.id}-text`}
							name="semantic-query"
							maxlength={2000}
							placeholder={t(
								"embeddingSearchControls.exampleAPersonInRedStandingOnABeach",
							)}
							value={draft()}
							onInput={(event) => setDraft(event.currentTarget.value)}
						/>
						<div class="flex flex-wrap gap-2">
							<Button type="submit" size="sm" disabled={!draft().trim()}>
								{t("embeddingSearchControls.searchImagesAndVideoWithText")}
							</Button>
							<Show when={props.state.semanticQuery}>
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={() => {
										props.setState((draft) => {
											draft.semanticQuery = "";
										});
										setDraft("");
										props.onSearch();
									}}
								>
									{t("embeddingSearchControls.clearTextSearch")}
								</Button>
							</Show>
						</div>
					</form>
					<p class="text-xs text-muted-foreground">
						{t(
							"embeddingSearchControls.buildIndexesForImagesAndRepresentativeVideoThumbnailsIn",
						)}
					</p>
				</CollapsibleContent>
			</Collapsible>
		</div>
	);
}
