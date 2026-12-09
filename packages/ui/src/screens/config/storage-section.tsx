import { t } from "@solid-imager/i18n";
import { TextFieldInput } from "../../primitives/text-field";
import { ConfigField } from "./config-fields";
import {
	CONFIG_SECTION_CLASS,
	type ConfigForm,
	parseNumberInput,
} from "./config-form";

export function StorageConfigSection(props: { form: ConfigForm }) {
	return (
		<fieldset class={CONFIG_SECTION_CLASS}>
			<legend class="mb-4 block font-semibold text-base text-foreground">
				{t("configScreen.storage")}
			</legend>
			<props.form.Field name="storage.thumbnailDir">
				{(field) => (
					<ConfigField
						errors={field().state.meta.errors}
						label={t("configScreen.thumbnailDirectory")}
						name={field().name}
					>
						<TextFieldInput
							onBlur={field().handleBlur}
							onInput={(e) => field().handleChange(e.target.value)}
							value={field().state.value ?? ""}
						/>
					</ConfigField>
				)}
			</props.form.Field>

			<div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
				<props.form.Field name="storage.thumbnailSize">
					{(field) => (
						<ConfigField
							errors={field().state.meta.errors}
							label={t("configScreen.thumbnailSizePx")}
							name={field().name}
						>
							<TextFieldInput
								max={4096}
								min={64}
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
				<props.form.Field name="storage.thumbnailQuality">
					{(field) => (
						<ConfigField
							errors={field().state.meta.errors}
							label={t("configScreen.thumbnailQuality1100")}
							name={field().name}
						>
							<TextFieldInput
								max={100}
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
			</div>
		</fieldset>
	);
}
