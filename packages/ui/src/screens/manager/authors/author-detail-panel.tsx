import type { Author } from "@solid-imager/core/authors";
import { t } from "@solid-imager/i18n";
import { For, Show } from "solid-js";
import { Button } from "../../../primitives/button";
import {
	TextField,
	TextFieldInput,
	TextFieldLabel,
} from "../../../primitives/text-field";
import { AuthorAccountVerificationPanel } from "../author-account-verification";
import type { AuthorManagementActions } from "../authors.types";
import { MANAGER_CARD_CLASS } from "../section-header";

export function AuthorDetailPanel(props: {
	author: Author;
	actions: AuthorManagementActions;
	busy: boolean;
	onVerificationSaved: () => Promise<void>;
	onUpdateName: (name: string) => void;
}) {
	return (
		<section class={`space-y-3 ${MANAGER_CARD_CLASS}`}>
			<h3 class="font-medium">
				{t("authors.currentRegistrationValue", {
					value0: String(props.author.name),
				})}
			</h3>
			<For each={props.author.accounts ?? []}>
				{(account) => (
					<div class="break-words text-sm">
						<span>
							{account.platform ?? t("authors.unknownPlatform")} /{" "}
							{account.displayName ?? props.author.name} / {account.accountId}
						</span>
						<p class="text-xs text-muted-foreground">
							{t("authors.stableIDValueValue", {
								value1: String(
									account.remoteId ??
										t(
											"authors.unverifiedUsernamesAloneCannotTrackRenamingOrReuse",
										),
								),
							})}
						</p>
						<Show
							when={
								props.actions.accountVerificationEnabled !== false &&
								(account.platform === null || account.platform === "twitter")
							}
						>
							<AuthorAccountVerificationPanel
								account={account}
								authorId={props.author.id}
								actions={props.actions}
								onSaved={props.onVerificationSaved}
							/>
						</Show>
					</div>
				)}
			</For>
			<Show
				when={
					props.actions.accountVerificationEnabled !== false &&
					!props.author.accounts?.length
				}
			>
				<AuthorAccountVerificationPanel
					account={null}
					authorId={props.author.id}
					actions={props.actions}
					onSaved={props.onVerificationSaved}
				/>
			</Show>
			<form
				class="flex flex-wrap items-end gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					const form = event.currentTarget;
					const input = form.elements.namedItem("authorName");
					if (!(input instanceof HTMLInputElement)) return;
					props.onUpdateName(input.value);
				}}
			>
				<TextField class="min-w-0 flex-1">
					<TextFieldLabel>{t("authors.authorManagementName")}</TextFieldLabel>
					<TextFieldInput
						name="authorName"
						required
						value={props.author.name}
						disabled={props.busy}
					/>
				</TextField>
				<Button variant="outline" disabled={props.busy} type="submit">
					{t("authors.saveManagementName")}
				</Button>
			</form>
		</section>
	);
}
