import type { Locale } from "@solid-imager/i18n";
import * as ark from "@solid-imager/core/validation";

/** Configure client-side validation without changing the shared SSR process's locale. */
export function configureClientValidationLocale(locale: Locale): void {
	if (typeof document === "undefined") return;
	ark.setLocale(locale);
}
