import {
	createTranslator,
	getLocale,
	type Locale,
	type StaticMessageKey,
} from "@solid-imager/i18n";
import type { ArkError } from "arktype";

const VALIDATION_CODE_KEYS: Partial<
	Record<ArkError["code"], StaticMessageKey>
> = {
	required: "configScreen.hasValidationErrors",
	domain: "configScreen.hasValidationErrors",
	proto: "configScreen.hasValidationErrors",
	unit: "configScreen.hasValidationErrors",
	discriminant: "configScreen.hasValidationErrors",
	min: "configScreen.hasValidationErrors",
	max: "configScreen.hasValidationErrors",
	minLength: "configScreen.hasValidationErrors",
	maxLength: "configScreen.hasValidationErrors",
	pattern: "configScreen.hasValidationErrors",
	divisor: "configScreen.hasValidationErrors",
	undeclared: "configScreen.hasValidationErrors",
	predicate: "configScreen.hasValidationErrors",
};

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

function isDefaultArkMessage(issue: ArkError): boolean {
	return (
		issue.message === `must be ${issue.expected}` ||
		issue.message === `must be ${issue.expected} (was missing)`
	);
}

/** Formats an ArkType issue in the target locale while preserving custom localized messages. */
export function formatValidationIssue(
	issue: ArkError,
	locale: Locale = getClientValidationLocale(),
): string {
	if (!isDefaultArkMessage(issue) || locale === "en") {
		return issue.message;
	}
	const translate = createTranslator(locale);
	if (issue.code === "predicate" && issue.expected === "a URL string") {
		return translate("formSchemas.enterAValidURL");
	}
	const key =
		VALIDATION_CODE_KEYS[issue.code] ?? "configScreen.hasValidationErrors";
	return translate(key);
}
