import { afterEach, describe, expect, it, vi } from "vitest";
import * as ark from "@solid-imager/core/validation";
import { configureClientValidationLocale } from "./validation-locale";

const originalConfig = ark.getLocale();
afterEach(() => {
	ark.setLocale(originalConfig);
	vi.unstubAllGlobals();
});

describe("validation language", () => {
	it("keeps SSR validation configuration request-independent", () => {
		const initial = ark.getLocale();
		configureClientValidationLocale("ja");
		expect(ark.getLocale()).toBe(initial);
	});

	it("formats the same client-side constraint in the selected language", () => {
		vi.stubGlobal("document", {});
		const schema = ark.number().min(1);
		configureClientValidationLocale("ja");
		const japanese = schema.safeParse(0).error?.issues[0].message ?? "";
		expect(japanese).toMatch(/[ぁ-んァ-ヶ一-龠]/);
		configureClientValidationLocale("en");
		const english = schema.safeParse(0).error?.issues[0].message ?? "";
		expect(english).toMatch(/[A-Za-z]/);
		expect(english).not.toMatch(/[ぁ-んァ-ヶ一-龠]/);
	});
});
