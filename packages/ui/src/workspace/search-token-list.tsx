import { t } from "@solid-imager/i18n";
import { For, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Button } from "../primitives/button";
import { Popover, PopoverContent, PopoverTrigger } from "../primitives/popover";

export const VISIBLE_SEARCH_TOKEN_COUNT = 4;

export function SearchTokenList<T>(props: {
	tokens: readonly T[];
	renderToken: (token: T, index: () => number) => JSX.Element;
}) {
	const hidden = () => props.tokens.slice(VISIBLE_SEARCH_TOKEN_COUNT);
	return (
		<>
			<For each={props.tokens.slice(0, VISIBLE_SEARCH_TOKEN_COUNT)}>
				{props.renderToken}
			</For>
			<Show when={hidden().length > 0}>
				<Popover placement="bottom-start">
					<PopoverTrigger
						aria-label={t("searchComposer.inspectMoreFilters")}
						as={Button}
						class="min-h-11 px-2 font-medium text-label-sm text-muted-foreground sm:h-6 sm:min-h-6"
						size="sm"
						type="button"
						variant="secondary"
					>
						{t("searchComposer.valueMore", { value0: String(hidden().length) })}
					</PopoverTrigger>
					<PopoverContent class="w-72 p-3">
						<div class="space-y-2">
							<p class="font-medium text-xs text-foreground">
								{t("searchComposer.moreActiveFilters")}
							</p>
							<div class="flex flex-wrap gap-1.5">
								<For each={hidden()}>
									{(token, index) =>
										props.renderToken(
											token,
											() => index() + VISIBLE_SEARCH_TOKEN_COUNT,
										)
									}
								</For>
							</div>
						</div>
					</PopoverContent>
				</Popover>
			</Show>
		</>
	);
}
