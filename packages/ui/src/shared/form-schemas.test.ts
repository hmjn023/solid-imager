import { type } from "arktype";
import { describe, expect, test } from "vitest";
import {
	createSourceFormSchema,
	type SourceFormValues,
	uploadFormSchema,
} from "./form-schemas";

const validSourceValues: SourceFormValues = {
	name: "Pictures",
	description: "",
	type: "local",
	path: "/media/pictures",
	host: "",
	port: 22,
	username: "",
	password: "",
	remotePath: "",
	bucket: "",
	region: "",
	accessKeyId: "",
	secretAccessKey: "",
	prefix: "",
};

describe("source form schema", () => {
	test("derives conditional local and SFTP field errors", () => {
		const schema = createSourceFormSchema(true);
		expect(
			schema({ ...validSourceValues, path: "" }) instanceof type.errors,
		).toBe(true);
		expect(
			schema({
				...validSourceValues,
				type: "sftp",
				path: "",
			}) instanceof type.errors,
		).toBe(true);
		expect(schema(validSourceValues) instanceof type.errors).toBe(false);
	});

	test("requires S3 secrets only when creating a source", () => {
		const s3Values: SourceFormValues = {
			...validSourceValues,
			type: "s3",
			path: "",
			bucket: "images",
			region: "us-east-1",
		};
		expect(createSourceFormSchema(true)(s3Values) instanceof type.errors).toBe(
			true,
		);
		expect(createSourceFormSchema(false)(s3Values) instanceof type.errors).toBe(
			false,
		);
	});

	test("validates the port only for SFTP sources", () => {
		const localValues = { ...validSourceValues, port: Number.NaN };
		expect(
			createSourceFormSchema(true)(localValues) instanceof type.errors,
		).toBe(false);
		expect(
			createSourceFormSchema(true)({
				...localValues,
				type: "sftp",
				host: "example.com",
				username: "user",
				remotePath: "/photos",
			}) instanceof type.errors,
		).toBe(true);
	});

	test("reports all SFTP connection errors even when name fails its min-length constraint", () => {
		const result = createSourceFormSchema(true)({
			...validSourceValues,
			name: "",
			type: "sftp",
			host: "",
			port: 0,
			username: "",
			remotePath: "",
		});
		expect(result instanceof type.errors).toBe(true);
		if (result instanceof type.errors) {
			expect(result.issues.map((issue) => issue.path)).toEqual([
				["name"],
				["port"],
				["host"],
				["username"],
				["remotePath"],
			]);
		}
	});
});

describe("upload form schema", () => {
	test("validates filename and optional URL through ArkType Standard Schema", () => {
		expect(
			uploadFormSchema({
				filename: "image.png",
				description: "",
				sourceUrl: "",
				conflictResolution: "skip",
			}) instanceof type.errors,
		).toBe(false);
		expect(
			uploadFormSchema({
				filename: "",
				description: "",
				sourceUrl: "not-a-url",
				conflictResolution: "skip",
			}) instanceof type.errors,
		).toBe(true);
	});
});
