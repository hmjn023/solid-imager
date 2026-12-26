import { createTranslator, getLocale, type Locale } from "@solid-imager/i18n";

type ValidationIssue = {
	message: string;
	code: string;
	expected: string;
	rule?: unknown;
};

export function isValidationIssue(value: unknown): value is ValidationIssue {
	return (
		typeof value === "object" &&
		value !== null &&
		"message" in value &&
		typeof value.message === "string" &&
		"expected" in value &&
		typeof value.expected === "string" &&
		"code" in value &&
		typeof value.code === "string"
	);
}

let clientValidationLocale: Locale | undefined;

/** Configure client-side validation without changing the shared SSR process's locale. */
export function configureClientValidationLocale(locale: Locale): void {
	if (typeof document === "undefined") return;
	clientValidationLocale = locale;
}

/** Returns the active validation locale without mutating shared SSR state. */
export function getClientValidationLocale(): Locale {
	if (typeof document === "undefined") return getLocale();
	return clientValidationLocale ?? getLocale();
}

function isDefaultArkMessage(issue: ValidationIssue): boolean {
	return (
		issue.message === `must be ${issue.expected}` ||
		issue.message === `must be ${issue.expected} (was missing)`
	);
}

/** Formats an ArkType issue in the target locale while preserving custom localized messages. */
export function formatValidationIssue(
	issue: ValidationIssue,
	locale: Locale = getClientValidationLocale(),
): string {
	if (!isDefaultArkMessage(issue) || locale === "en") {
		return issue.message;
	}
	const translate = createTranslator(locale);
	if (issue.code === "predicate" && issue.expected === "a URL string") {
		return translate("formSchemas.enterAValidURL");
	}
	if (typeof issue.rule === "number") {
		const params = { value0: issue.rule };
		switch (issue.code) {
			case "min":
				return translate("formSchemas.minimum", params);
			case "max":
				return translate("formSchemas.maximum", params);
			case "minLength":
				return translate("formSchemas.minimumLength", params);
			case "maxLength":
				return translate("formSchemas.maximumLength", params);
			case "divisor":
				if (issue.rule === 1) return translate("formSchemas.integer");
				break;
		}
	}
	if (issue.code === "required") return translate("formSchemas.required");
	return translate("formSchemas.invalid");
}
