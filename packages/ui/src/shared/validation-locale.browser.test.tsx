import "@solid-imager/core/ark-config";
import { type } from "arktype";
import { expect, it } from "vitest";
import { getFormErrorMessage } from "../primitives/form-message";
import { configureClientValidationLocale } from "./validation-locale";

it("shows the actual constraint in the shared form error message", () => {
	configureClientValidationLocale("ja");
	for (const [result, expected] of [
		[type("number >= 1")(0), "1 以上"],
		[type("number <= 10")(11), "10 以下"],
		[type("string <= 2")("abc"), "2 文字以内"],
	] as const) {
		expect(result).toBeInstanceOf(type.errors);
		if (result instanceof type.errors)
			expect(getFormErrorMessage(result.issues[0])).toContain(expected);
	}
	expect(getFormErrorMessage(new Error("custom"))).toBe("custom");
});
