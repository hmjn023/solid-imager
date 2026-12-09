import ChevronDown from "@lucide/solid/icons/chevron-down";
import type { NewAuthor } from "@solid-imager/core/authors";
import { t } from "@solid-imager/i18n";
import { createSignal } from "solid-js";
import { Button } from "../../../primitives/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "../../../primitives/collapsible";
import { Label } from "../../../primitives/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "../../../primitives/select";
import {
	TextField,
	TextFieldInput,
	TextFieldLabel,
} from "../../../primitives/text-field";

const PLATFORMS = ["twitter", "pixiv-fanbox", "danbooru", "pixiv"] as const;

export function RegisterAuthorSection(props: {
	busy: boolean;
	onCreate: (input: NewAuthor, onSuccess: () => void) => void;
}) {
	const [name, setName] = createSignal("");
	const [handle, setHandle] = createSignal("");
	const [remoteId, setRemoteId] = createSignal("");
	const [platform, setPlatform] =
		createSignal<NonNullable<NewAuthor["platform"]>>("twitter");

	return (
		<Collapsible class="rounded-md border border-border bg-card p-4">
			<CollapsibleTrigger class="group flex w-full cursor-pointer items-center justify-between gap-2 rounded-md py-1 text-left font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
				<span>{t("authors.registerANewDestinationAuthor")}</span>
				<ChevronDown
					aria-hidden="true"
					class="shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none group-data-[open]:rotate-180"
					size={16}
				/>
			</CollapsibleTrigger>
			<CollapsibleContent>
				<form
					class="mt-3 space-y-3"
					onSubmit={(event) => {
						event.preventDefault();
						const trimmedHandle = handle().trim();
						props.onCreate(
							{
								name: name(),
								accountId: trimmedHandle || undefined,
								platform: trimmedHandle ? platform() : undefined,
								remoteId: remoteId().trim() || undefined,
								observedAt: trimmedHandle ? new Date() : undefined,
							},
							() => {
								setName("");
								setHandle("");
								setRemoteId("");
							},
						);
					}}
				>
					<TextField>
						<TextFieldLabel>{t("authors.authorName")}</TextFieldLabel>
						<TextFieldInput
							required
							value={name()}
							onInput={(event) => setName(event.currentTarget.value)}
							disabled={props.busy}
						/>
					</TextField>
					<div class="grid gap-3 sm:grid-cols-2">
						<div>
							<Label>{t("authors.platform")}</Label>
							<Select
								options={[...PLATFORMS]}
								value={platform()}
								onChange={(value) => {
									if (value) setPlatform(value);
								}}
								itemComponent={(item) => (
									<SelectItem item={item.item}>{item.item.rawValue}</SelectItem>
								)}
								disabled={props.busy}
							>
								<SelectTrigger aria-label={t("authors.platform")}>
									<SelectValue<string>>
										{(state) => state.selectedOption()}
									</SelectValue>
								</SelectTrigger>
								<SelectContent />
							</Select>
						</div>
						<TextField>
							<TextFieldLabel>
								{t("authors.usernameOrCreatorIdentifier")}
							</TextFieldLabel>
							<TextFieldInput
								value={handle()}
								onInput={(event) => setHandle(event.currentTarget.value)}
								disabled={props.busy}
							/>
						</TextField>
					</div>
					<TextField>
						<TextFieldLabel>
							{t("authors.stableIDOnlyIfVerified")}
						</TextFieldLabel>
						<TextFieldInput
							value={remoteId()}
							onInput={(event) => setRemoteId(event.currentTarget.value)}
							disabled={props.busy}
						/>
					</TextField>
					<p class="text-xs text-muted-foreground">
						{t("authors.forTwitterEnterTheNumericUserIDDoNot")}
					</p>
					<Button type="submit" disabled={props.busy || !name().trim()}>
						{t("authors.registerAndSetAsDestination")}
					</Button>
				</form>
			</CollapsibleContent>
		</Collapsible>
	);
}
