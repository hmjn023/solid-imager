import { t } from "@solid-imager/i18n";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "../../primitives/select";
import { ConfigField } from "./config-fields";
import {
	CONFIG_SECTION_CLASS,
	type ConfigForm,
	getLogLevelOptions,
	type LogLevelOption,
} from "./config-form";

export function LoggingConfigSection(props: { form: ConfigForm }) {
	return (
		<fieldset class={CONFIG_SECTION_CLASS}>
			<legend class="mb-4 block font-semibold text-base text-foreground">
				{t("configScreen.logging")}
			</legend>
			<props.form.Field name="logging.level">
				{(field) => {
					const options = getLogLevelOptions();
					const selectedOption = () =>
						options.find((option) => option.value === field().state.value) ??
						null;
					return (
						<ConfigField
							label={t("configScreen.logLevel")}
							errors={field().state.meta.errors}
							name={field().name}
						>
							<Select<LogLevelOption>
								disallowEmptySelection
								itemComponent={(itemProps) => (
									<SelectItem item={itemProps.item}>
										{itemProps.item.rawValue.label}
									</SelectItem>
								)}
								onChange={(option) => {
									if (option) {
										field().handleChange(option.value);
									}
								}}
								options={options}
								optionTextValue="label"
								optionValue="value"
								value={selectedOption()}
							>
								<SelectTrigger class="w-full text-base sm:text-sm">
									<SelectValue<LogLevelOption>>
										{(state) => state.selectedOption()?.label ?? ""}
									</SelectValue>
								</SelectTrigger>
								<SelectContent />
							</Select>
						</ConfigField>
					);
				}}
			</props.form.Field>
		</fieldset>
	);
}
