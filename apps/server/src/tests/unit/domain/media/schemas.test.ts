import { downloadItemSchema } from "@solid-imager/core/media";
import { type } from "arktype";
import { describe, expect, it } from "vitest";

describe("downloadItemSchema", () => {
	it("should validate a valid download item", () => {
		const validItem = {
			targetUrl: "https://example.com/image.jpg",
			sourceUrls: [
				"https://example.com/tweet",
				"https://example.com/image.jpg",
			],
			description: "Test description",
			authors: [
				{ name: "Test Author", accountId: "@test", platform: "twitter" },
			],
			tags: [{ name: "tag1", type: "positive" }],
			cookies: [{ name: "session", value: "123" }],
			userAgent: "Mozilla/5.0",
		};

		const result = downloadItemSchema(validItem);
		expect(result instanceof type.errors).toBe(false);
	});

	it("rejects an unsupported author platform", () => {
		const result = downloadItemSchema({
			targetUrl: "https://example.com/image.jpg",
			authors: [
				{
					name: "Test Author",
					accountId: "test",
					platform: "unsupported",
				},
			],
		});

		expect(result instanceof type.errors).toBe(true);
	});

	it("should allow missing targetUrl (for restore scenarios)", () => {
		const backupItem = {
			sourceUrls: ["https://example.com/tweet"],
			filePath: "images/123.jpg",
		};

		const result = downloadItemSchema(backupItem);
		expect(result instanceof type.errors).toBe(false);
	});

	it("should fail if targetUrl is not a valid URL", () => {
		const invalidItem = {
			targetUrl: "not-a-url",
		};

		const result = downloadItemSchema(invalidItem);
		expect(result instanceof type.errors).toBe(true);
		if (result instanceof type.errors) {
			expect(result.issues[0].message).toContain("Invalid target URL");
		}
	});

	it("should validate optional fields", () => {
		const minimalItem = {
			targetUrl: "https://example.com/image.png",
		};
		const result = downloadItemSchema(minimalItem);
		expect(result instanceof type.errors).toBe(false);
	});
});
