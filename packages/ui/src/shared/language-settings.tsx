import { changeLocale, getLocale, type Locale, t } from "@solid-imager/i18n";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "../primitives/select";
import { toast } from "../primitives/toast";

const LOCALES: Locale[] = ["ja", "en"];
const languageName = (locale: Locale) =>
	t(locale === "ja" ? "locale.japanese" : "locale.english");

/** A device preference, separate from server configuration. */
export function LanguageSettings(props: { disabled?: boolean }) {
	const chooseLanguage = (locale: Locale | null) => {
		if (props.disabled || !locale || locale === getLocale()) return;
		try {
			changeLocale(locale);
		} catch {
			toast.error(t("locale.saveFailed"));
		}
	};
	return (
		<fieldset class="min-w-0 space-y-5 border-border border-b pb-8">
			<legend class="mb-4 block font-semibold text-base text-foreground">
				{t("locale.category")}
			</legend>
			<p class="text-muted-foreground text-sm">{t("locale.description")}</p>
			<div class="space-y-2">
				<Select<Locale>
					class="grid gap-2"
					options={LOCALES}
					disabled={props.disabled}
					value={getLocale()}
					onChange={chooseLanguage}
					itemComponent={(props) => (
						<SelectItem item={props.item}>
							<span lang={props.item.rawValue}>
								{languageName(props.item.rawValue)}
							</span>
						</SelectItem>
					)}
				>
					<SelectLabel id="display-language-label">
						{t("locale.title")}
					</SelectLabel>
					<SelectTrigger
						id="display-language"
						aria-labelledby="display-language-label"
						aria-describedby="display-language-hint"
						class="min-h-11 w-full sm:min-h-9 sm:max-w-72"
					>
						<SelectValue<Locale>>
							{(state) => (
								<span lang={state.selectedOption()}>
									{languageName(state.selectedOption())}
								</span>
							)}
						</SelectValue>
					</SelectTrigger>
					<SelectContent />
				</Select>
				<p id="display-language-hint" class="text-muted-foreground text-xs">
					{t(props.disabled ? "locale.saveChangesFirst" : "locale.hint")}
				</p>
			</div>
		</fieldset>
	);
}
