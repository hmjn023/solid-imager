import "../../ark.config";
import { type } from "arktype";
import { expect, it } from "vitest";
import { searchGroupSchema, type SearchGroup } from "./criteria";

const forest = {
	type: "criterion",
	target: "tag",
	operator: "equals",
	value: "forest",
	negate: false,
} as const;

const combined = {
	type: "group",
	operator: "and",
	children: [forest, { ...forest, value: "portrait" }],
	negate: false,
} satisfies SearchGroup;

it("parses normalized groups and homogeneous lists while stripping extra keys", () => {
	for (const value of ["portrait", true, 0, null, ["a", "b"], [0, 1], []]) {
		const input = { ...combined, children: [forest, { ...forest, value }] };
		expect(searchGroupSchema.assert(input)).toStrictEqual(
			searchGroupSchema.assert({ ...input, extra: true }),
		);
	}
});

it("keeps defaults, nested groups and key stripping", () => {
	const input = {
		type: "group",
		operator: "or",
		children: [
			combined,
			{ type: "criterion", target: "tag", value: "forest", extra: true },
		],
	};
	expect(searchGroupSchema.assert(input)).toStrictEqual({
		type: "group",
		operator: "or",
		negate: false,
		children: [combined, forest],
	});
	const extra = { ...combined, children: [{ ...forest, extra: true }] };
	expect(searchGroupSchema.assert(extra).children).toStrictEqual([forest]);
});

it("rejects malformed criteria and keeps paths inside the children array", () => {
	for (const [field, value] of Object.entries({
		target: "unknown",
		operator: "invalid",
		value: [1, "mixed"],
		negate: "false",
	})) {
		const input = {
			...combined,
			children: [forest, { ...forest, [field]: value }],
		};
		const result = searchGroupSchema(input);
		expect(result instanceof type.errors).toBe(true);
		if (result instanceof type.errors) {
			expect(result.issues.map((issue) => [...issue.path])).toContainEqual([
				"children",
				1,
				field,
			]);
		}
	}
});
