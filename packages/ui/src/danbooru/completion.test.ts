import { describe, expect, it } from "vitest";
import { getDanbooruCompletion, selectDanbooruTag } from "./completion";

describe("Danbooru tag completion", () => {
	it("completes the active tag while keeping existing filters and exclusion", () => {
		const draft = "rating:g -blue";
		expect(getDanbooruCompletion(draft)).toMatchObject({
			query: "blue",
			prefix: "-",
		});
		expect(selectDanbooruTag(draft, draft.length, "blue_sky")).toEqual({
			tag: "-blue_sky",
			draft: "rating:g ",
			caret: 9,
		});
	});
	it("replaces a tag at the caret without deleting following tags", () => {
		expect(selectDanbooruTag("cat bl dog", 6, "blue_sky")).toEqual({
			tag: "blue_sky",
			draft: "cat dog",
			caret: 4,
		});
	});
	it("accepts pasted whitespace separators while editing a term", () => {
		const draft = "cat　-bl\tdog";
		expect(getDanbooruCompletion(draft, 7)).toMatchObject({
			query: "bl",
			prefix: "-",
		});
		expect(selectDanbooruTag(draft, 7, "blue_sky")).toEqual({
			tag: "-blue_sky",
			draft: "cat　dog",
			caret: 4,
		});
	});
	it("keeps an OR operator and avoids requesting metatag values", () => {
		expect(selectDanbooruTag("~bl", 3, "blue_sky")).toEqual({
			tag: "~blue_sky",
			draft: "",
			caret: 0,
		});
		expect(getDanbooruCompletion("cat rating:g").query).toBe("");
		expect(getDanbooruCompletion("cat ").query).toBe("");
	});
});
