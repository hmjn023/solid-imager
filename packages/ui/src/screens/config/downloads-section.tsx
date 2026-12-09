import { t } from "@solid-imager/i18n";
import {
	Switch,
	SwitchControl,
	SwitchLabel,
	SwitchThumb,
} from "../../primitives/switch";
import { TextFieldInput } from "../../primitives/text-field";
import { ConfigField } from "./config-fields";
import {
	CONFIG_SECTION_CLASS,
	type ConfigForm,
	parseNumberInput,
} from "./config-form";

export function DownloadsConfigSection(props: { form: ConfigForm }) {
	return (
		<fieldset class={CONFIG_SECTION_CLASS}>
			<legend class="mb-4 block font-semibold text-base text-foreground">
				{t("configScreen.downloads")}
			</legend>

			<props.form.Field name="downloads.rateLimitEnabled">
				{(field) => (
					<div class="flex items-center space-x-2">
						<Switch
							checked={field().state.value ?? false}
							onChange={field().handleChange}
						>
							<SwitchControl>
								<SwitchThumb />
							</SwitchControl>
							<SwitchLabel>{t("configScreen.enableRateLimiting")}</SwitchLabel>
						</Switch>
					</div>
				)}
			</props.form.Field>

			<props.form.Field name="downloads.requestIntervalMs">
				{(field) => (
					<ConfigField
						errors={field().state.meta.errors}
						label={t("configScreen.requestIntervalMs")}
						name={field().name}
					>
						<TextFieldInput
							max="60000"
							min="0"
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
		</fieldset>
	);
}
