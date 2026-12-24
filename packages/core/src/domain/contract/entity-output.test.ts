import { expect, it } from "vitest";
import {
	authorSchema,
	authorMediaPageSchema,
	authorChangeResultSchema,
} from "../authors/schemas";
import { characterSchema } from "../characters/schemas";
import { ipSchema } from "../ips/schemas";
import { projectSchema } from "../projects/schemas";
import { tagResponseSchema } from "../tags/schemas";
import { tagSchema } from "../media/schemas";

const id = "0192d9ad-90b7-7bf3-b101-e923456789ab";
const named = {
	id,
	name: "example",
	description: null,
	createdAt: 12345,
	updatedAt: "2026-02-03T04:05:06Z",
	extra: "strip",
};

it("keeps counts, default IPs and nullable project dates compatible", () => {
	const characterList = characterSchema.array();
	for (const extra of [
		{},
		{ ips: undefined },
		{ ips: [{ id, name: "ip", source: "strip" }], mediaCount: 0 },
	]) {
		const rows = [{ ...named, ...extra }];
		const parsed = characterList.assert(rows);
		expect(parsed[0]).not.toHaveProperty("extra");
		expect(parsed[0].createdAt).toStrictEqual(new Date(12345));
		expect(parsed[0].updatedAt).toStrictEqual(new Date(named.updatedAt));
		if (Array.isArray(extra.ips)) {
			expect(parsed[0].ips).toStrictEqual([{ id, name: "ip" }]);
		}
	}
	const ips = [{ ...named, source: "manual", mediaCount: undefined }];
	const parsedIps = ipSchema.array().assert(ips);
	expect(parsedIps[0]).not.toHaveProperty("extra");
	for (const archivedAt of [null, named.updatedAt]) {
		const projects = [{ ...named, archivedAt, mediaCount: 10 }];
		const parsedProjects = projectSchema.array().assert(projects);
		expect(parsedProjects[0]).not.toHaveProperty("extra");
		expect(parsedProjects[0].archivedAt).toStrictEqual(
			archivedAt === null ? null : new Date(archivedAt),
		);
	}
	for (const mediaCount of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1])
		expect(() => characterList.assert([{ ...named, mediaCount }])).toThrow();
});

it("distinguishes tag records and media assignments", () => {
	const tag = {
		...named,
		attribute: null,
		color: null,
		source: "manual",
		type: "positive",
		confidence: 0.9,
	};
	const records = [{ ...tag, authorId: null }];
	const parsedRecords = tagResponseSchema.array().assert(records);
	expect(parsedRecords[0]).not.toHaveProperty("extra");
	expect(parsedRecords[0].authorId).toBeNull();
	expect(() => tagResponseSchema.array().assert([tag])).toThrow();
	const parsedMediaTags = tagSchema.array().assert([tag]);
	expect(parsedMediaTags[0]).not.toHaveProperty("extra");
});

it("preserves nested author accounts and rejects invalid profile URLs", () => {
	const account = {
		...named,
		authorId: id,
		platform: "pixiv",
		accountId: "1",
		remoteId: null,
		displayName: null,
		profileUrl: " https://example.com ",
		observedAt: null,
	};
	const author = { ...named, accountId: null, accounts: [account] };
	const page = {
		items: [
			{
				id,
				mediaSourceId: id,
				fileName: "a",
				modifiedAt: 1,
				authors: [author],
				sourceUrls: [],
			},
		],
		total: 1,
	};
	const parsedPage = authorMediaPageSchema.assert(page);
	expect(parsedPage.items[0].authors[0].accounts?.[0].profileUrl).toBe(
		"https://example.com",
	);
	const parsedAuthors = authorSchema.array().assert([author]);
	expect(parsedAuthors[0]).not.toHaveProperty("extra");
	expect(() =>
		authorSchema
			.array()
			.assert([{ ...author, accounts: [{ ...account, profileUrl: "bad" }] }]),
	).toThrow();
	const result = { changedCount: 1, extra: true };
	expect(authorChangeResultSchema.assert(result)).toStrictEqual({
		changedCount: 1,
	});
});
