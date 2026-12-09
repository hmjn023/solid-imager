import { t } from "@solid-imager/i18n";
import {
	Switch,
	SwitchControl,
	SwitchDescription,
	SwitchLabel,
	SwitchThumb,
} from "../../primitives/switch";
import { TextFieldDescription } from "../../primitives/text-field";
import { CommaSeparatedTextarea, ConfigField } from "./config-fields";
import { CONFIG_SECTION_CLASS, type ConfigForm } from "./config-form";

export function MediaConfigSection(props: { form: ConfigForm }) {
	return (
		<>
			<fieldset class={CONFIG_SECTION_CLASS}>
				<legend class="mb-4 block font-semibold text-base text-foreground">
					{t("tagDictionary.title")}
				</legend>
				<props.form.Field name="tagDictionary.fetchMissingWiki">
					{(field) => (
						<Switch
							class="space-y-2"
							checked={field().state.value ?? false}
							onChange={field().handleChange}
						>
							<div class="flex items-center gap-2">
								<SwitchControl>
									<SwitchThumb />
								</SwitchControl>
								<SwitchLabel class="leading-normal">
									{t("tagDictionary.fetchMissingWiki")}
								</SwitchLabel>
							</div>
							<SwitchDescription class="text-sm text-muted-foreground">
								{t("tagDictionary.fetchMissingWikiDescription")}
							</SwitchDescription>
						</Switch>
					)}
				</props.form.Field>
			</fieldset>

			<fieldset class={CONFIG_SECTION_CLASS}>
				<legend class="mb-4 block font-semibold text-base text-foreground">
					{t("configScreen.mediaExtensions")}
				</legend>

				<div class="grid grid-cols-1 gap-4 lg:grid-cols-3">
					<props.form.Field name="media.supportedExtensions.image">
						{(field) => (
							<ConfigField
								errors={field().state.meta.errors}
								label={t("configScreen.imageExtensions")}
								name={field().name}
								description={
									<TextFieldDescription class="text-xs leading-4">
										{t("configScreen.commaSeparated")}
									</TextFieldDescription>
								}
							>
								<CommaSeparatedTextarea
									onBlur={field().handleBlur}
									onChange={field().handleChange}
									placeholder={t("configScreen.jpgPng")}
									value={field().state.value}
								/>
							</ConfigField>
						)}
					</props.form.Field>
					<props.form.Field name="media.supportedExtensions.video">
						{(field) => (
							<ConfigField
								errors={field().state.meta.errors}
								label={t("configScreen.videoExtensions")}
								name={field().name}
							>
								<CommaSeparatedTextarea
									onBlur={field().handleBlur}
									onChange={field().handleChange}
									placeholder={t("configScreen.mp4Webm")}
									value={field().state.value}
								/>
							</ConfigField>
						)}
					</props.form.Field>
					<props.form.Field name="media.supportedExtensions.audio">
						{(field) => (
							<ConfigField
								errors={field().state.meta.errors}
								label={t("configScreen.audioExtensions")}
								name={field().name}
							>
								<CommaSeparatedTextarea
									onBlur={field().handleBlur}
									onChange={field().handleChange}
									placeholder={t("configScreen.mp3Wav")}
									value={field().state.value}
								/>
							</ConfigField>
						)}
					</props.form.Field>
				</div>

				<h3 class="mt-6 mb-2 font-semibold text-sm text-foreground">
					{t("configScreen.tagExtractionComfyUI")}
				</h3>
				<props.form.Field name="media.tagExtraction.comfyui.positiveNodeTypes">
					{(field) => (
						<ConfigField
							errors={field().state.meta.errors}
							label={t("configScreen.positiveNodeTypes")}
							name={field().name}
						>
							<CommaSeparatedTextarea
								onBlur={field().handleBlur}
								onChange={field().handleChange}
								value={field().state.value}
							/>
						</ConfigField>
					)}
				</props.form.Field>

				<props.form.Field name="media.tagExtraction.comfyui.negativeKeywords">
					{(field) => (
						<ConfigField
							errors={field().state.meta.errors}
							label={t("configScreen.negativeKeywords")}
							name={field().name}
						>
							<CommaSeparatedTextarea
								onBlur={field().handleBlur}
								onChange={field().handleChange}
								value={field().state.value}
							/>
						</ConfigField>
					)}
				</props.form.Field>

				<props.form.Field name="media.tagExtraction.comfyui.negativeTags">
					{(field) => (
						<ConfigField
							errors={field().state.meta.errors}
							label={t("configScreen.negativeTags")}
							name={field().name}
						>
							<CommaSeparatedTextarea
								onBlur={field().handleBlur}
								onChange={field().handleChange}
								value={field().state.value}
							/>
						</ConfigField>
					)}
				</props.form.Field>
			</fieldset>
		</>
	);
}
