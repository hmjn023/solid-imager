import { t } from "@solid-imager/i18n";
import {
	createHotkeyRecorder,
	createFormatForDisplay,
	type Hotkey,
} from "@tanstack/solid-hotkeys";
import { createSignal, createUniqueId, For, onCleanup } from "solid-js";
import type { JSX } from "@solidjs/web";

import { Button } from "../primitives/button";
import { Input } from "../primitives/input";
import { cn } from "../utils/cn";
import {
	getShortcutDefinition,
	getShortcutDefinitionsForGroup,
	SHORTCUT_GROUPS,
	shortcutGroupLabel,
	type ShortcutBinding,
	type ShortcutDefinition,
	type ShortcutId,
} from "./definitions";
import {
	type ShortcutBindingUpdateResult,
	useOptionalShortcutPreferences,
	useShortcutPreferences,
} from "./preferences-provider";
import { createShortcutDisplayPlatform } from "./shortcut-kbd";

export interface ShortcutSettingsPanelProps {
	readonly class?: string;
	readonly title?: string;
	readonly description?: string;
}

type FeedbackTone = "info" | "success" | "error";

interface ShortcutFeedback {
	readonly shortcutId: ShortcutId | null;
	readonly message: string;
	readonly tone: FeedbackTone;
}

export function ShortcutSettingsPanel(
	props: ShortcutSettingsPanelProps,
): JSX.Element {
	const optionalPreferences = useOptionalShortcutPreferences();
	const preferences = useShortcutPreferences();
	const platform = createShortcutDisplayPlatform();
	const formatForDisplay = createFormatForDisplay();
	const idPrefix = createUniqueId();
	const headingId = `${idPrefix}-heading`;
	const statusId = `${idPrefix}-status`;
	const [activeShortcutId, setActiveShortcutId] =
		createSignal<ShortcutId | null>(null);
	const [feedback, setFeedback] = createSignal<ShortcutFeedback | null>(null);

	const finishRecording = (): void => {
		setActiveShortcutId(null);
		preferences.setRecordingShortcutId(null);
	};

	const describeUpdateResult = (
		id: ShortcutId,
		result: ShortcutBindingUpdateResult,
	): void => {
		const definition = getShortcutDefinition(id);
		if (result.status === "conflict") {
			const displayBinding = formatForDisplay(result.conflict.binding, {
				platform: platform(),
			});
			setFeedback({
				shortcutId: id,
				tone: "error",
				message: t(
					"shortcutSettingsPanel.conflictValueIsAlreadyAssignedToValueTheShortcut",
					{
						value0: String(displayBinding),
						value1: String(result.conflict.label),
					},
				),
			});
			return;
		}

		if (result.status === "invalid") {
			setFeedback({
				shortcutId: id,
				tone: "error",
				message: t("shortcutSettingsPanel.invalidShortcutValue", {
					value0: String(result.messages.join(" ")),
				}),
			});
			return;
		}

		if (result.status === "unavailable") {
			setFeedback({
				shortcutId: id,
				tone: "error",
				message: t(
					"shortcutSettingsPanel.shortcutPreferencesAreUnavailableBecauseTheSettingsProviderIs",
				),
			});
			return;
		}

		setFeedback({
			shortcutId: id,
			tone: "success",
			message:
				result.binding === null
					? t("shortcutSettingsPanel.valueIsDisabled", {
							value0: String(definition.label),
						})
					: t("shortcutSettingsPanel.valueWasUpdatedForThisDevice", {
							value0: String(definition.label),
						}),
		});
	};

	const recorder = createHotkeyRecorder({
		ignoreInputs: false,
		validate: (hotkey, { event }) => {
			const id = activeShortcutId();
			if (id === null) return true;
			const conflict = preferences.findConflict(id, hotkey, event);
			if (conflict === null) return true;
			describeUpdateResult(id, { status: "conflict", conflict });
			return false;
		},
		onReject: ({ reason }) => {
			if (reason === "validation") stopActiveRecording();
		},
		onRecord: (hotkey: Hotkey) => {
			const id = activeShortcutId();
			if (id === null || hotkey.length === 0) {
				return;
			}

			describeUpdateResult(id, preferences.updateBinding(id, hotkey));
			finishRecording();
		},
		onClear: () => {
			const id = activeShortcutId();
			if (id === null) {
				return;
			}

			describeUpdateResult(id, preferences.updateBinding(id, null));
			finishRecording();
		},
		onCancel: () => {
			const id = activeShortcutId();
			if (id !== null) {
				setFeedback({
					shortcutId: id,
					tone: "info",
					message: t("shortcutSettingsPanel.recordingForValueWasCancelled", {
						value0: String(getShortcutDefinition(id).label),
					}),
				});
			}
			finishRecording();
		},
	});

	const startRecording = (id: ShortcutId): void => {
		if (optionalPreferences === undefined) {
			describeUpdateResult(id, { status: "unavailable" });
			return;
		}

		if (recorder.isRecording()) {
			recorder.cancelRecording();
		}

		setFeedback({
			shortcutId: id,
			tone: "info",
			message: t(
				"shortcutSettingsPanel.recordingPressTheNewShortcutEscapeToCancelOr",
			),
		});
		setActiveShortcutId(id);
		preferences.setRecordingShortcutId(id);
		recorder.startRecording();
	};

	const toggleRecording = (id: ShortcutId): void => {
		if (activeShortcutId() === id && recorder.isRecording()) {
			recorder.cancelRecording();
			return;
		}
		startRecording(id);
	};

	const stopActiveRecording = (): void => {
		if (recorder.isRecording()) {
			recorder.stopRecording();
		}
		finishRecording();
	};

	const resetBinding = (id: ShortcutId): void => {
		stopActiveRecording();
		const result = preferences.resetBinding(id);
		if (result.status !== "updated") {
			describeUpdateResult(id, result);
			return;
		}
		setFeedback({
			shortcutId: id,
			tone: "success",
			message: t("shortcutSettingsPanel.valueWasResetToItsDefault", {
				value0: String(getShortcutDefinition(id).label),
			}),
		});
	};

	const resetAllBindings = (): void => {
		stopActiveRecording();
		preferences.resetAllBindings();
		setFeedback({
			shortcutId: null,
			tone: "success",
			message: t(
				"shortcutSettingsPanel.allKeyboardShortcutsWereResetToTheirDefaults",
			),
		});
	};

	const displayBinding = (binding: ShortcutBinding): string =>
		binding === null
			? t("shortcutKbd.disabled")
			: formatForDisplay(binding, { platform: platform() });

	const isDefaultBinding = (definition: ShortcutDefinition): boolean =>
		preferences.getBinding(definition.id) === definition.defaultBinding;

	const inputId = (id: ShortcutId): string => `${idPrefix}-${id}-binding`;
	const descriptionId = (id: ShortcutId): string =>
		`${idPrefix}-${id}-description`;
	const describedBy = (id: ShortcutId): string =>
		feedback()?.shortcutId === id
			? `${descriptionId(id)} ${statusId}`
			: descriptionId(id);

	onCleanup(() => {
		recorder.stopRecording();
		if (activeShortcutId() !== null) {
			preferences.setRecordingShortcutId(null);
		}
	});

	return (
		<section
			aria-labelledby={headingId}
			class={cn(
				"rounded-lg border border-border bg-card text-card-foreground shadow-sm",
				props.class,
			)}
		>
			<header class="flex flex-wrap items-start justify-between gap-3 border-border border-b px-4 py-4">
				<div class="min-w-0 space-y-1">
					<h2 class="font-semibold text-base" id={headingId}>
						{props.title ?? t("configScreen.keyboardShortcuts")}
					</h2>
					<p class="max-w-text-reading text-muted-foreground text-sm">
						{props.description ??
							t(
								"shortcutSettingsPanel.customizeKeyboardControlsForThisDeviceThesePreferencesAre",
							)}
					</p>
				</div>
				<Button
					disabled={
						optionalPreferences === undefined ||
						!preferences.hasCustomBindings()
					}
					onClick={resetAllBindings}
					size="sm"
					type="button"
					variant="outline"
				>
					{t("shortcutSettingsPanel.resetAll")}
				</Button>
				<output
					aria-atomic="true"
					class={cn(
						"basis-full text-sm",
						feedback()?.tone === "error" && "text-destructive",
						feedback()?.tone === "success" && "text-primary",
						feedback()?.tone === "info" && "text-muted-foreground",
					)}
					id={statusId}
				>
					{feedback()?.message ?? ""}
				</output>
			</header>
			<div class="flex flex-wrap items-end gap-4 border-border border-b px-4 py-3 text-sm">
				<div class="grid gap-1">
					<label for={idPrefix + "-hints"} class="font-medium">
						{t("shortcutSettingsPanel.hints")}
					</label>
					<select
						class="min-h-10 max-w-full rounded-md border border-border bg-background px-3 text-foreground"
						id={idPrefix + "-hints"}
						disabled={!optionalPreferences}
						value={preferences.hintMode()}
						onChange={(event) =>
							preferences.setHintMode(event.currentTarget.value)
						}
					>
						<option value="matching">
							{t("shortcutSettingsPanel.matching")}
						</option>
						<option value="all">{t("shortcutSettingsPanel.always")}</option>
						<option value="off">{t("shortcutSettingsPanel.never")}</option>
					</select>
				</div>
				<div class="relative isolate grid min-w-0 gap-1">
					<div class="flex items-center gap-2">
						<input
							type="checkbox"
							id={idPrefix + "-characters"}
							class="relative z-10 size-4 cursor-pointer accent-primary disabled:cursor-not-allowed"
							disabled={!optionalPreferences}
							checked={preferences.characterKeysSuspended()}
							aria-describedby={idPrefix + "-characters-help"}
							onChange={(event) =>
								preferences.setCharacterKeysSuspended(
									event.currentTarget.checked,
								)
							}
						/>
						<label
							for={idPrefix + "-characters"}
							class={
								optionalPreferences
									? "cursor-pointer font-medium before:absolute before:inset-0"
									: "font-medium"
							}
						>
							{t("shortcutSettingsPanel.suspendCharacters")}
						</label>
					</div>
					<p
						id={idPrefix + "-characters-help"}
						class="text-muted-foreground text-xs"
					>
						{t("shortcutSettingsPanel.suspendHelp")}
					</p>
				</div>
			</div>

			<div class="divide-y divide-border">
				<For each={SHORTCUT_GROUPS}>
					{(group) => (
						<section aria-labelledby={`${idPrefix}-${group}-heading`}>
							<h3
								class="bg-muted px-4 py-2 font-medium text-muted-foreground text-xs"
								id={`${idPrefix}-${group}-heading`}
							>
								{shortcutGroupLabel(group)}
							</h3>
							{/* oxlint-disable-next-line jsx-a11y/no-redundant-roles -- Tailwind removes list markers, so Safari needs the explicit list role. */}
							<ul class="divide-y divide-border" role="list">
								<For each={getShortcutDefinitionsForGroup(group)}>
									{(definition) => {
										const currentBinding = (): ShortcutBinding =>
											preferences.getBinding(definition.id);
										const isActive = (): boolean =>
											activeShortcutId() === definition.id &&
											recorder.isRecording();

										return (
											<li class="grid gap-3 px-4 py-3 md:grid-cols-content-action md:items-center">
												<div class="min-w-0">
													<label
														class="font-medium text-sm"
														for={inputId(definition.id)}
													>
														{definition.label}
													</label>
													<p
														class="mt-0.5 max-w-text-reading text-muted-foreground text-xs"
														id={descriptionId(definition.id)}
													>
														{definition.description}
													</p>
												</div>

												<div class="flex min-w-0 flex-wrap items-center gap-2 md:justify-end">
													<Input
														aria-describedby={describedBy(definition.id)}
														aria-invalid={
															feedback()?.shortcutId === definition.id &&
															feedback()?.tone === "error"
																? "true"
																: undefined
														}
														class={cn(
															"w-40 cursor-pointer select-none text-center font-mono text-xs",
															isActive() &&
																"border-primary ring-1 ring-primary",
														)}
														id={inputId(definition.id)}
														onClick={() => startRecording(definition.id)}
														onKeyDown={(event) => {
															if (
																!isActive() &&
																(event.key === "Enter" || event.key === " ")
															) {
																event.preventDefault();
																startRecording(definition.id);
															}
														}}
														readonly
														value={
															isActive()
																? t("shortcutSettingsPanel.pressShortcut")
																: displayBinding(currentBinding())
														}
													/>
													<Button
														aria-describedby={descriptionId(definition.id)}
														aria-pressed={isActive()}
														onClick={() => toggleRecording(definition.id)}
														size="sm"
														type="button"
														variant={isActive() ? "secondary" : "outline"}
													>
														{isActive()
															? t("actions.cancel")
															: t("shortcutSettingsPanel.record")}
													</Button>
													<Button
														disabled={
															optionalPreferences === undefined ||
															isDefaultBinding(definition)
														}
														onClick={() => resetBinding(definition.id)}
														size="sm"
														type="button"
														variant="ghost"
													>
														{t("shortcutSettingsPanel.reset")}
													</Button>
												</div>
											</li>
										);
									}}
								</For>
							</ul>
						</section>
					)}
				</For>
			</div>
		</section>
	);
}
