import { afterEach, describe, expect, it, vi } from "vitest";
import * as ark from "@solid-imager/core/validation";
import { configureClientValidationLocale } from "./validation-locale";

const originalConfig = ark.getLocale();
afterEach(() => {
	ark.setLocale(originalConfig);
	vi.unstubAllGlobals();
});

const JA_PATTERN = /[ぁ-んァ-ヶ一-龠]/;
const EN_PATTERN = /[A-Za-z]/;

describe("validation language", () => {
	it("keeps SSR validation configuration request-independent", () => {
		const initial = ark.getLocale();
		configureClientValidationLocale("ja");
		expect(ark.getLocale()).toBe(initial);
	});

	it("formats constraints and default type, enum, uuid, and required errors in the selected language", () => {
		vi.stubGlobal("document", {});
		const cases: {
			label: string;
			schema: ark.Schema<unknown, unknown>;
			invalid: unknown;
		}[] = [
			{ label: "number constraint", schema: ark.number().min(1), invalid: 0 },
			{ label: "number type", schema: ark.number(), invalid: "abc" },
			{ label: "enum", schema: ark.enum(["a", "b"]), invalid: "c" },
			{ label: "uuid", schema: ark.uuid(), invalid: "not-a-uuid" },
			{
				label: "required field",
				schema: ark.object({ name: ark.string() }),
				invalid: {},
			},
		];

		for (const testCase of cases) {
			configureClientValidationLocale("ja");
			const japanese =
				testCase.schema.safeParse(testCase.invalid).error?.issues[0]?.message ??
				"";
			expect(japanese, `${testCase.label} (ja)`).toMatch(JA_PATTERN);

			configureClientValidationLocale("en");
			const english =
				testCase.schema.safeParse(testCase.invalid).error?.issues[0]?.message ??
				"";
			expect(english, `${testCase.label} (en)`).toMatch(EN_PATTERN);
			expect(english, `${testCase.label} (en)`).not.toMatch(JA_PATTERN);
		}
	});

	it("evaluates dynamic custom message callbacks at validation time across uuid, url, email, and rules", () => {
		vi.stubGlobal("document", {});
		configureClientValidationLocale("en");
		const schemas: {
			label: string;
			schema: ark.Schema<unknown, unknown>;
			invalid: unknown;
		}[] = [
			{
				label: "uuid",
				schema: ark.uuid(() => `locale:${ark.getLocale()}`),
				invalid: "bad",
			},
			{
				label: "url",
				schema: ark.url(() => `locale:${ark.getLocale()}`),
				invalid: "bad",
			},
			{
				label: "email",
				schema: ark.email(() => `locale:${ark.getLocale()}`),
				invalid: "bad",
			},
			{
				label: "min rule",
				schema: ark.string().min(5, () => `locale:${ark.getLocale()}`),
				invalid: "abc",
			},
		];

		configureClientValidationLocale("ja");
		for (const item of schemas) {
			expect(
				item.schema.safeParse(item.invalid).error?.issues[0]?.message,
				`${item.label} (ja)`,
			).toBe("locale:ja");
		}
		configureClientValidationLocale("en");
		for (const item of schemas) {
			expect(
				item.schema.safeParse(item.invalid).error?.issues[0]?.message,
				`${item.label} (en)`,
			).toBe("locale:en");
		}
	});
});
