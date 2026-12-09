import { t } from "@solid-imager/i18n";
import {
	Switch,
	SwitchControl,
	SwitchLabel,
	SwitchThumb,
} from "../../primitives/switch";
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

export function JobsConfigSection(props: { form: ConfigForm }) {
	return (
		<fieldset class={CONFIG_SECTION_CLASS}>
			<legend class="mb-4 block font-semibold text-base text-foreground">
				{t("configScreen.jobProcessing")}
			</legend>

			<props.form.Field name="jobs.concurrency">
				{(field) => (
					<ConfigField
						errors={field().state.meta.errors}
						label={t("configScreen.concurrency")}
						name={field().name}
						description={
							<TextFieldDescription class="text-xs leading-4">
								{t("configScreen.numberOfConcurrentDownloadsProcessings")}
							</TextFieldDescription>
						}
					>
						<TextFieldInput
							min={1}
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

			<props.form.Field name="jobs.aiConcurrency">
				{(field) => (
					<ConfigField
						errors={field().state.meta.errors}
						label={t("configScreen.aIConcurrency")}
						name={field().name}
						description={
							<TextFieldDescription class="text-xs leading-4">
								{t("configScreen.numberOfConcurrentAITaggingJobs")}
							</TextFieldDescription>
						}
					>
						<TextFieldInput
							min={1}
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

			<props.form.Field name="jobs.pollIntervalMs">
				{(field) => (
					<ConfigField
						errors={field().state.meta.errors}
						label={t("configScreen.pollIntervalMs")}
						name={field().name}
					>
						<TextFieldInput
							min={100}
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

			<props.form.Field name="jobs.enableAutoTagging">
				{(field) => (
					<div class="flex items-center space-x-2">
						<Switch
							checked={field().state.value ?? false}
							onChange={field().handleChange}
						>
							<SwitchControl>
								<SwitchThumb />
							</SwitchControl>
							<SwitchLabel>{t("configScreen.enableAutoTagging")}</SwitchLabel>
						</Switch>
					</div>
				)}
			</props.form.Field>

			<props.form.Field name="jobs.enableAutoCcipExtraction">
				{(field) => (
					<div class="flex items-center space-x-2">
						<Switch
							checked={field().state.value ?? false}
							onChange={field().handleChange}
						>
							<SwitchControl>
								<SwitchThumb />
							</SwitchControl>
							<SwitchLabel>
								{t("configScreen.enableAutoCCIPExtraction")}
							</SwitchLabel>
						</Switch>
					</div>
				)}
			</props.form.Field>

			<props.form.Field name="jobs.enableAutoEmbeddingExtraction">
				{(field) => (
					<Switch
						checked={field().state.value ?? false}
						onChange={field().handleChange}
					>
						<SwitchControl>
							<SwitchThumb />
						</SwitchControl>
						<SwitchLabel>
							{t("configScreen.enableAutoEmbeddingGemma2Extraction")}
						</SwitchLabel>
					</Switch>
				)}
			</props.form.Field>
		</fieldset>
	);
}
