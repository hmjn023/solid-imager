import { expect, it } from "vitest";
import { searchGroupSchema, type SearchGroup } from "./criteria";
import { flatGroup } from "./flat-group";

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

it("matches recursive parsing for normalized groups and homogeneous lists", () => {
	for (const value of ["portrait", true, 0, null, ["a", "b"], [0, 1], []]) {
		const input = { ...combined, children: [forest, { ...forest, value }] };
		expect(flatGroup.allows(input)).toBe(true);
		// An extra key forces the recursive parser and is stripped from its result.
		expect(searchGroupSchema.parse(input)).toStrictEqual(
			searchGroupSchema.parse({ ...input, extra: true }),
		);
	}
});

it("keeps defaults, nested groups and key stripping on the recursive path", () => {
	const input = {
		type: "group",
		operator: "or",
		children: [
			combined,
			{ type: "criterion", target: "tag", value: "forest", extra: true },
		],
	};
	expect(flatGroup.allows(input)).toBe(false);
	expect(searchGroupSchema.parse(input)).toStrictEqual({
		type: "group",
		operator: "or",
		negate: false,
		children: [combined, forest],
	});
	const extra = { ...combined, children: [{ ...forest, extra: true }] };
	expect(flatGroup.allows(extra)).toBe(false);
	expect(searchGroupSchema.parse(extra).children).toStrictEqual([forest]);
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
		expect(flatGroup.allows(input)).toBe(false);
		const result = searchGroupSchema.safeParse(input);
		expect(result.error?.issues.map((issue) => issue.path)).toContainEqual([
			"children",
			1,
			field,
		]);
	}
});
