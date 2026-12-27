import type { AppConfig } from "@solid-imager/core/config";
import type { AiHealthResponse } from "@solid-imager/core/tagging";
import { t } from "@solid-imager/i18n";
import { type Accessor, Show } from "solid-js";
import { Button } from "../../primitives/button";
import { getFormErrorMessage } from "../../primitives/form-message";
import { InferenceDeviceFields } from "../../shared/inference-device-fields";
import {
	TextFieldDescription,
	TextFieldInput,
} from "../../primitives/text-field";
import { ConfigField } from "./config-fields";
import {
	CONFIG_SECTION_CLASS,
	type ConfigForm,
	parseNumberInput,
} from "./config-form";

export function AiConfigSection(props: {
	localModels?: () => import("@solidjs/web").JSX.Element;
	form: ConfigForm;
	aiHealth: Accessor<AiHealthResponse | null>;
	aiHealthError: Accessor<string | null>;
	isCheckingAiHealth: Accessor<boolean>;
	baselineAi: Accessor<AppConfig["ai"]>;
	onCheckAiHealth: () => Promise<void>;
}) {
	return (
		<fieldset class={CONFIG_SECTION_CLASS}>
			<legend class="mb-4 block font-semibold text-base text-foreground">
				{t("configScreen.aIService")}
			</legend>
			<div class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted px-3 py-2.5">
				<div aria-atomic="true" aria-live="polite">
					<div class="font-medium text-sm">
						{t("configScreen.connectionStatus")}
					</div>
					<Show
						fallback={
							<div
								class={
									props.aiHealthError()
										? "text-destructive text-xs"
										: "text-muted-foreground text-xs"
								}
							>
								{props.aiHealthError() ?? t("configScreen.notCheckedYet")}
							</div>
						}
						when={props.aiHealth()}
					>
						{(health) => (
							<div
								class={
									health().status === "available"
										? "text-primary text-xs"
										: "text-destructive text-xs"
								}
							>
								{health().status === "available"
									? t("configScreen.valueServiceAvailable", {
											value0: String(
												health().mode === "remote"
													? t("configScreen.remote")
													: t("labels.local"),
											),
										})
									: (health().message ??
										t("configScreen.aIServiceUnavailable"))}
								<Show when={health().latencyMs !== null}>
									<span class="ml-2 text-muted-foreground">
										{t("configScreen.valueMs", {
											value0: String(health().latencyMs),
										})}
									</span>
								</Show>
							</div>
						)}
					</Show>
					<props.form.Subscribe
						selector={(state) =>
							JSON.stringify(state.values.ai) !==
							JSON.stringify(props.baselineAi())
						}
					>
						{(aiDirty) => (
							<Show when={aiDirty()}>
								<p class="mt-1 text-muted-foreground text-xs">
									{t("configScreen.healthCheckUsesSavedSettings")}
								</p>
							</Show>
						)}
					</props.form.Subscribe>
				</div>
				<Button
					aria-busy={props.isCheckingAiHealth() ? "true" : "false"}
					class="min-h-11 sm:min-h-9"
					disabled={props.isCheckingAiHealth()}
					onClick={() => void props.onCheckAiHealth()}
					size="sm"
					type="button"
					variant="outline"
				>
					{props.isCheckingAiHealth()
						? t("status.checking")
						: t("configScreen.checkNow")}
				</Button>
			</div>
			<Show when={!props.localModels} fallback={props.localModels?.()}>
				<props.form.Field name="ai.baseUrl">
					{(field) => (
						<ConfigField
							errors={field().state.meta.errors}
							label={t("configScreen.remoteAIServerURLORPC")}
							name={field().name}
							description={
								<>
									<TextFieldDescription class="text-xs leading-4">
										{t("configScreen.remoteAiUrlHelp")}
									</TextFieldDescription>
									<TextFieldDescription class="text-xs leading-4">
										{t("configScreen.remoteAiUrlExample", {
											url: "http://power-machine:3000",
										})}
									</TextFieldDescription>
								</>
							}
						>
							<TextFieldInput
								onBlur={field().handleBlur}
								onInput={(e) => field().handleChange(e.target.value)}
								value={field().state.value ?? ""}
							/>
						</ConfigField>
					)}
				</props.form.Field>
				<props.form.Field name="ai.timeoutMs">
					{(field) => (
						<ConfigField
							errors={field().state.meta.errors}
							label={t("configScreen.timeoutMs")}
							name={field().name}
						>
							<TextFieldInput
								min={1000}
								onBlur={field().handleBlur}
								onInput={(e) => {
									field().handleChange(parseNumberInput(e.target.value));
								}}
								type="number"
								value={field().state.value ?? ""}
							/>
						</ConfigField>
					)}
				</props.form.Field>
				<props.form.Field name="ai.provider">
					{(providerField) => (
						<props.form.Field name="ai.device">
							{(deviceField) => (
								<InferenceDeviceFields
									device={deviceField().state.value}
									deviceError={getFormErrorMessage(
										deviceField().state.meta.errors[0],
									)}
									onDeviceChange={(device) =>
										deviceField().handleChange(device || undefined)
									}
									onProviderChange={(provider) =>
										providerField().handleChange(provider)
									}
									provider={providerField().state.value ?? "auto"}
									providerError={getFormErrorMessage(
										providerField().state.meta.errors[0],
									)}
									idPrefix="ai-inference"
								/>
							)}
						</props.form.Field>
					)}
				</props.form.Field>
			</Show>
		</fieldset>
	);
}
