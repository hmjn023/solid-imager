import { expect, it } from "vitest";
import { mediaToolInputs } from "../src/domain/media/tool-schemas";

it("exports WebMCP search without server pagination or executable defaults", () => {
	const webMediaSearchInput = mediaToolInputs.search_media.omit(
		"limit",
		"offset",
	);
	const schema = webMediaSearchInput["~standard"].jsonSchema.input({
		target: "draft-2020-12",
	});
	expect(schema).toMatchObject({
		additionalProperties: false,
		properties: { tags: { type: "array", maxItems: 20 } },
	});
	expect(webMediaSearchInput.allows({ limit: 1 })).toBe(false);
	expect(webMediaSearchInput.assert({})).toEqual({ query: "" });
	expect(mediaToolInputs.search_media.assert({})).toEqual({
		query: "",
		limit: 20,
		offset: 0,
	});
	for (const input of [webMediaSearchInput, mediaToolInputs.search_media]) {
		expect(input.assert({ tags: [" foo "] }).tags).toEqual(["foo"]);
		expect(() => input.assert({ tags: [" "] })).toThrow();
		expect(input.allows({ tags: Array(21).fill("foo") })).toBe(false);
	}
});
