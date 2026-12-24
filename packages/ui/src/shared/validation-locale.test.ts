import "@solid-imager/core/ark-config";
import { configureRequestLocale, type Locale } from "@solid-imager/i18n";
import { type } from "arktype";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSourceFormSchema, uploadFormSchema } from "./form-schemas";
import {
	configureClientValidationLocale,
	formatValidationIssue,
	getClientValidationLocale,
} from "./validation-locale";

let requestLocale: Locale | undefined;
configureRequestLocale(() => requestLocale);

afterEach(() => {
	requestLocale = undefined;
	vi.unstubAllGlobals();
});

const JA_PATTERN = /[ぁ-んァ-ヶ一-龠]/;
const EN_PATTERN = /[A-Za-z]/;

const numberMinSchema = type("number >= 1");
const numberMaxSchema = type("number <= 10");
const numberDomainSchema = type("number");
const dateProtoSchema = type("Date");
const enumSchema = type("'a' | 'b'");
const uuidSchema = type("string.uuid");
const urlSchema = type("string.url");
const minLengthSchema = type("string >= 5");
const maxLengthSchema = type("string <= 2");
const integerDivisorSchema = type("number.integer");
const strictObjectSchema = type({ "+": "reject", name: "string" });
const requiredFieldSchema = type({ name: "string" });

describe("validation language", () => {
	it("keeps SSR validation configuration request-independent", () => {
		requestLocale = "ja";
		configureClientValidationLocale("en");
		expect(getClientValidationLocale()).toBe("ja");

		requestLocale = "en";
		expect(getClientValidationLocale()).toBe("en");
	});

	it("formats ArkType error codes in both Japanese and English", () => {
		vi.stubGlobal("document", {});
		const cases: {
			label: string;
			run: () => unknown;
		}[] = [
			{ label: "min", run: () => numberMinSchema(0) },
			{ label: "max", run: () => numberMaxSchema(11) },
			{ label: "domain", run: () => numberDomainSchema("abc") },
			{ label: "proto", run: () => dateProtoSchema("abc") },
			{ label: "discriminant", run: () => enumSchema("c") },
			{ label: "pattern (uuid)", run: () => uuidSchema("not-a-uuid") },
			{ label: "predicate (url)", run: () => urlSchema("not-a-url") },
			{ label: "minLength", run: () => minLengthSchema("abc") },
			{ label: "maxLength", run: () => maxLengthSchema("abc") },
			{ label: "divisor", run: () => integerDivisorSchema(1.5) },
			{
				label: "undeclared",
				run: () => strictObjectSchema({ name: "ok", extra: 1 }),
			},
			{ label: "required", run: () => requiredFieldSchema({}) },
		];

		for (const testCase of cases) {
			const out = testCase.run();
			expect(out instanceof type.errors, testCase.label).toBe(true);
			if (!(out instanceof type.errors)) continue;
			const issue = out.issues[0];

			configureClientValidationLocale("ja");
			const japanese = formatValidationIssue(issue);
			expect(japanese, `${testCase.label} (ja)`).toMatch(JA_PATTERN);

			configureClientValidationLocale("en");
			const english = formatValidationIssue(issue);
			expect(english, `${testCase.label} (en)`).toMatch(EN_PATTERN);
			expect(english, `${testCase.label} (en)`).not.toMatch(JA_PATTERN);
		}
	});

	it("evaluates dynamic t(...) form messages at validation time", () => {
		const invalidSource = {
			name: "",
			description: "",
			type: "sftp" as const,
			path: "",
			host: "",
			port: 0,
			username: "",
			password: "",
			remotePath: "",
			bucket: "",
			region: "",
			accessKeyId: "",
			secretAccessKey: "",
			prefix: "",
		};
		const invalidUpload = {
			filename: "image.png",
			description: "",
			sourceUrl: "not-a-url",
			conflictResolution: "skip" as const,
		};

		requestLocale = "ja";
		const sourceJa = createSourceFormSchema(true)(invalidSource);
		const uploadJa = uploadFormSchema(invalidUpload);
		expect(sourceJa instanceof type.errors).toBe(true);
		expect(uploadJa instanceof type.errors).toBe(true);
		if (sourceJa instanceof type.errors && uploadJa instanceof type.errors) {
			expect(formatValidationIssue(sourceJa.issues[0], "ja")).toMatch(
				JA_PATTERN,
			);
			expect(formatValidationIssue(uploadJa.issues[0], "ja")).toMatch(
				JA_PATTERN,
			);
		}

		requestLocale = "en";
		const sourceEn = createSourceFormSchema(true)(invalidSource);
		const uploadEn = uploadFormSchema(invalidUpload);
		expect(sourceEn instanceof type.errors).toBe(true);
		expect(uploadEn instanceof type.errors).toBe(true);
		if (sourceEn instanceof type.errors && uploadEn instanceof type.errors) {
			const sourceMsg = formatValidationIssue(sourceEn.issues[0], "en");
			const uploadMsg = formatValidationIssue(uploadEn.issues[0], "en");
			expect(sourceMsg).toMatch(EN_PATTERN);
			expect(sourceMsg).not.toMatch(JA_PATTERN);
			expect(uploadMsg).toMatch(EN_PATTERN);
			expect(uploadMsg).not.toMatch(JA_PATTERN);
		}
	});
});
