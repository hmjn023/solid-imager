import { expect, it } from "vitest";
import {
	authorListOutput,
	authorMediaPageOutput,
	authorChangeOutput,
} from "../authors/author-output";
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
import {
	characterListOutput,
	ipListOutput,
	projectListOutput,
	tagListOutput,
	mediaTagListOutput,
} from "./entity-output";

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
	for (const extra of [
		{},
		{ ips: undefined },
		{ ips: [{ id, name: "ip", source: "strip" }], mediaCount: 0 },
	]) {
		const rows = [{ ...named, ...extra }];
		expect(characterListOutput.assert(rows)).toStrictEqual(
			characterSchema.array().parse(rows),
		);
	}
	const ips = [{ ...named, source: "manual", mediaCount: undefined }];
	expect(ipListOutput.assert(ips)).toStrictEqual(ipSchema.array().parse(ips));
	for (const archivedAt of [null, named.updatedAt]) {
		const projects = [{ ...named, archivedAt, mediaCount: 10 }];
		expect(projectListOutput.assert(projects)).toStrictEqual(
			projectSchema.array().parse(projects),
		);
	}
	for (const mediaCount of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1])
		expect(() =>
			characterListOutput.assert([{ ...named, mediaCount }]),
		).toThrow();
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
	expect(tagListOutput.assert(records)).toStrictEqual(
		tagResponseSchema.array().parse(records),
	);
	expect(() => tagListOutput.assert([tag])).toThrow();
	expect(mediaTagListOutput.assert([tag])).toStrictEqual(
		tagSchema.array().parse([tag]),
	);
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
	expect(authorMediaPageOutput.assert(page)).toStrictEqual(
		authorMediaPageSchema.parse(page),
	);
	expect(authorListOutput.assert([author])).toStrictEqual(
		authorSchema.array().parse([author]),
	);
	expect(() =>
		authorListOutput.assert([
			{ ...author, accounts: [{ ...account, profileUrl: "bad" }] },
		]),
	).toThrow();
	const result = { changedCount: 1, extra: true };
	expect(authorChangeOutput.assert(result)).toStrictEqual(
		authorChangeResultSchema.parse(result),
	);
});
