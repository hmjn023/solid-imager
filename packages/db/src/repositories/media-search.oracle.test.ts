/// <reference types="node" />

import {
	mediaSearchResponseSchema,
	type MediaSearchCursor,
	type MediaSearchRequest,
} from "@solid-imager/core/media";
import type { SearchCriterion, SearchGroup } from "@solid-imager/core/search";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { sql, TransactionRollbackError } from "drizzle-orm";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import { mediaDetails, medias, mediaSources, mediaTags, tags } from "../schema";
import { createMigratedOracleDatabase } from "../tests/migrated-oracle-database";
import { createMediaRepository } from "./media-repository";

const sourceIds = {
	first: "11111111-1111-4111-8111-000000000001",
	second: "11111111-1111-4111-8111-000000000002",
};
const tagNames = ["forest", "portrait"] as const;
const tagIds = {
	forest: "33333333-3333-4333-8333-000000000001",
	portrait: "33333333-3333-4333-8333-000000000002",
};

const rowArbitrary = fc.record({
	source: fc.constantFrom("first", "second"),
	fileName: fc.constantFrom("a.jpg", "b.jpg", "c.jpg"),
	fileSize: fc.constantFrom(null, 0, 1, 3, 5),
	description: fc.constantFrom(null, "RED", "blue", "literal _%"),
	width: fc.integer({ min: 0, max: 3 }),
	height: fc.integer({ min: 0, max: 3 }),
	createdDay: fc.integer({ min: 0, max: 3 }),
	modifiedDay: fc.integer({ min: 0, max: 3 }),
	indexedDay: fc.integer({ min: 0, max: 3 }),
	tags: fc.subarray([...tagNames]),
	details: fc.option(
		fc.record({
			rating: fc.constantFrom(null, 0, 1, 3, 5),
			favorite: fc.constantFrom(null, false, true),
			viewCount: fc.constantFrom(null, 0, 1, 3, 5),
		}),
		{ nil: null },
	),
});

type Row = typeof rowArbitrary extends fc.Arbitrary<infer T> ? T : never;

const numericTarget = fc.constantFrom(
	"width",
	"height",
	"fileSize",
	"rating",
	"viewCount",
);
const criterionArbitrary: fc.Arbitrary<SearchCriterion> = fc.oneof(
	fc.record({
		type: fc.constant("criterion"),
		target: numericTarget,
		operator: fc.constantFrom("equals", "gt", "gte", "lt", "lte"),
		value: fc.constantFrom(0, 1, 3, 5),
		negate: fc.boolean(),
	}),
	fc.record({
		type: fc.constant("criterion"),
		target: numericTarget,
		operator: fc.constantFrom("equals", "isEmpty", "isNotEmpty"),
		value: fc.constant(null),
		negate: fc.boolean(),
	}),
	fc.record({
		type: fc.constant("criterion"),
		target: fc.constant("favorite"),
		operator: fc.constant("equals"),
		value: fc.boolean(),
		negate: fc.boolean(),
	}),
	fc.record({
		type: fc.constant("criterion"),
		target: fc.constant("description"),
		operator: fc.constant("contains"),
		value: fc.constantFrom("red", "blue", "_%", "absent"),
		negate: fc.boolean(),
	}),
	fc.record({
		type: fc.constant("criterion"),
		target: fc.constant("tag"),
		operator: fc.constant("equals"),
		value: fc.constantFrom(...tagNames, "absent"),
		negate: fc.boolean(),
	}),
);

function groups(depth: number): fc.Arbitrary<SearchGroup> {
	return fc.record({
		type: fc.constant("group"),
		operator: fc.constantFrom("and", "or"),
		children: fc.array(
			depth === 0
				? criterionArbitrary
				: fc.oneof(criterionArbitrary, groups(depth - 1)),
			{ maxLength: 3 },
		),
		negate: fc.boolean(),
	});
}

const histories = fc.record({
	rows: fc.array(rowArbitrary, { maxLength: 8 }),
	condition: fc.option(groups(2), { nil: null }),
	source: fc.constantFrom(null, "first", "second"),
	sort: fc.constantFrom(
		null,
		"date",
		"modifiedAt",
		"indexedAt",
		"name",
		"size",
		"resolution",
		"rating",
		"viewCount",
	),
	order: fc.constantFrom("asc", "desc"),
	limit: fc.constantFrom(null, 1, 2, 3),
	offset: fc.integer({ min: 0, max: 7 }),
});
type History = typeof histories extends fc.Arbitrary<infer T> ? T : never;

function mediaId(index: number) {
	return `22222222-2222-4222-8222-${String(index + 1).padStart(12, "0")}`;
}

function pages(history: History) {
	return [
		{ checkpoint: "requested page", offset: history.offset },
		{
			checkpoint: "following page",
			offset: history.offset + (history.limit ?? 100),
		},
		{ checkpoint: "past the end", offset: history.rows.length + 1 },
	];
}

type Truth = boolean | null;

function fieldValue(row: Row, target: SearchCriterion["target"]) {
	switch (target) {
		case "fileSize":
		case "width":
		case "height":
		case "description":
			return row[target];
		case "rating":
		case "viewCount":
			return row.details?.[target] ?? 0;
		case "favorite":
			return row.details?.favorite ?? false;
		default:
			throw new Error(`Unexpected model target: ${target}`);
	}
}

function compareField(
	row: Row,
	{ target, operator, value }: SearchCriterion,
): Truth {
	if (target === "tag") return row.tags.some((name) => name === value);
	const actual = fieldValue(row, target);
	if (operator === "isEmpty" || (operator === "equals" && value === null))
		return actual === null;
	if (operator === "isNotEmpty") return actual !== null;
	if (actual === null) return null;
	if (operator === "equals") return actual === value;
	if (operator === "contains")
		return String(actual).toLowerCase().includes(String(value).toLowerCase());

	if (typeof actual === "number" && typeof value === "number") {
		const difference = actual - value;
		switch (operator) {
			case "gt":
				return difference > 0;
			case "gte":
				return difference >= 0;
			case "lt":
				return difference < 0;
			case "lte":
				return difference <= 0;
		}
	}
	throw new Error(`Unexpected model operator: ${operator}`);
}

function evaluate(
	row: Row,
	node: SearchGroup | SearchCriterion,
): Truth | undefined {
	let truth: Truth;
	if (node.type === "criterion") {
		truth = compareField(row, node);
	} else {
		const truths = node.children.flatMap((child) => {
			const value = evaluate(row, child);
			return value === undefined ? [] : [value];
		});
		// An empty group is omitted. SQL UNKNOWN, in contrast, survives NOT.
		if (truths.length === 0) return undefined;
		const any = node.operator === "or";
		truth = truths.includes(any) ? any : truths.includes(null) ? null : !any;
	}
	return truth !== null && node.negate ? !truth : truth;
}

function sortKey(row: Row, sort: History["sort"]) {
	switch (sort) {
		case "modifiedAt":
			return row.modifiedDay;
		case "indexedAt":
			return row.indexedDay;
		case "name":
			return row.fileName;
		case "size":
			return row.fileSize;
		case "resolution":
			return row.width * row.height;
		case "rating":
		case "viewCount":
			return row.details?.[sort] ?? 0;
		default:
			return row.createdDay;
	}
}

function compareKeys(
	left: string | number | null,
	right: string | number | null,
) {
	if (left === right) return 0;
	// PostgreSQL treats NULL as larger than all non-NULL values by default.
	if (left === null) return 1;
	if (right === null) return -1;
	return left < right ? -1 : 1;
}

function model(history: History) {
	const direction = history.order === "asc" ? 1 : -1;
	const matches = history.rows
		.map((row, index) => ({ id: mediaId(index), row }))
		.filter(({ row }) => {
			if (history.source !== null && row.source !== history.source)
				return false;
			const truth = history.condition
				? evaluate(row, history.condition)
				: undefined;
			return truth === undefined || truth === true;
		})
		.sort(
			(left, right) =>
				direction *
				(compareKeys(
					sortKey(left.row, history.sort),
					sortKey(right.row, history.sort),
				) || compareKeys(left.id, right.id)),
		);
	return pages(history).map(({ checkpoint, offset }) => ({
		checkpoint,
		value: {
			rows: matches
				.slice(offset, offset + (history.limit ?? 100))
				.map(({ id, row }) => ({
					id,
					mediaSourceId: sourceIds[row.source],
					fileSize: row.fileSize,
				})),
			total: matches.length,
		},
	}));
}

type MigratedDatabase = Awaited<
	ReturnType<typeof createMigratedOracleDatabase>
>;
let client: MigratedDatabase["client"];
let database: MigratedDatabase["database"];

beforeAll(async () => {
	({ client, database } = await createMigratedOracleDatabase());
	await database.insert(mediaSources).values(
		Object.entries(sourceIds).map(([name, id]) => ({
			id,
			name,
			type: "local" as const,
			connectionInfo: { path: `/${name}` },
		})),
	);
	await database
		.insert(tags)
		.values(tagNames.map((name) => ({ id: tagIds[name], name })));
}, 60_000);

afterAll(async () => {
	await client?.close();
});

function date(day: number) {
	return new Date(Date.UTC(2026, 0, day + 1));
}

const originalRow: Row = {
	source: "first",
	fileName: "a.jpg",
	fileSize: 3,
	description: null,
	width: 2,
	height: 2,
	createdDay: 0,
	modifiedDay: 0,
	indexedDay: 0,
	tags: [],
	details: null,
};

const sizeTies: History = {
	rows: [
		originalRow,
		originalRow,
		originalRow,
		{ ...originalRow, fileSize: null },
		{ ...originalRow, fileSize: 0 },
	],
	condition: null,
	source: null,
	sort: "size",
	order: "asc",
	limit: 2,
	offset: 0,
};

function group(
	operator: SearchGroup["operator"],
	children: SearchGroup["children"],
	negate = false,
): SearchGroup {
	return { type: "group", operator, children, negate };
}

function criterion(
	target: SearchCriterion["target"],
	operator: SearchCriterion["operator"],
	value: SearchCriterion["value"],
): SearchCriterion {
	return { type: "criterion", target, operator, value, negate: false };
}

const mixedRows: Row[] = [
	{ ...originalRow, fileSize: null, tags: ["forest"] },
	{ ...originalRow, fileSize: 0, tags: ["forest", "portrait"] },
	{
		...originalRow,
		fileSize: 0,
		details: { rating: null, favorite: null, viewCount: null },
	},
	{
		...originalRow,
		fileSize: 0,
		details: { rating: 3, favorite: false, viewCount: 1 },
	},
	{
		...originalRow,
		fileSize: 0,
		details: { rating: 0, favorite: true, viewCount: 0 },
	},
	{ ...originalRow, fileSize: null, source: "second", tags: ["forest"] },
];

const nested: History = {
	...sizeTies,
	rows: mixedRows,
	source: "first",
	sort: "rating",
	condition: group("and", [
		group("or", [
			group("and", [
				criterion("fileSize", "isEmpty", null),
				criterion("tag", "equals", "forest"),
			]),
			group("and", [
				criterion("fileSize", "equals", 0),
				criterion("width", "gte", 1),
			]),
		]),
		group(
			"or",
			[criterion("favorite", "equals", true), criterion("rating", "gt", 0)],
			true,
		),
		group("and", [
			{ ...criterion("tag", "equals", "portrait"), negate: true },
			group("and", [], true),
		]),
	]),
};

it("keeps every cursor page in offset order across NULLs, ties and sub-millisecond dates", async () => {
	await expect(
		database.transaction(async (tx) => {
			await tx.insert(medias).values(
				[null, 15, 15, 20].map((fileSize, index) => ({
					id: mediaId(index),
					mediaSourceId: sourceIds.first,
					fileName: "tied".repeat(1100) + ".png",
					filePath: `cursor-test-${index}.png`,
					mediaType: "image" as const,
					width: 1,
					height: 1,
					fileSize,
					createdAt: sql`timestamp '2025-01-01T00:00:00' + ${index % 2} * interval '1 microsecond'`,
				})),
			);
			const repository = createMediaRepository(() => tx);
			for (const sort of [
				"date",
				"name",
				"size",
				"resolution",
				"rating",
				"viewCount",
			] as const) {
				for (const order of ["asc", "desc"] as const) {
					const expected = await repository.search(sourceIds.first, {
						sort,
						order,
						limit: 4,
						offset: 0,
					});
					let cursor: MediaSearchCursor | undefined;
					const received: string[] = [];
					for (let page = 0; page < 5; page++) {
						const result = mediaSearchResponseSchema.parse(
							await repository.search(sourceIds.first, {
								sort,
								order,
								limit: 1,
								offset: 0,
								pagination: "cursor",
								cursor,
							}),
						);
						expect(result.total).toBe(expected.total);
						received.push(...result.media.map(({ id }) => id));
						if (!result.nextCursor) {
							expect(result.nextCursor).toBeNull();
							break;
						}
						cursor = result.nextCursor;
					}
					expect(received).toEqual(expected.media.map(({ id }) => id));
				}
			}
			tx.rollback();
		}),
	).rejects.toBeInstanceOf(TransactionRollbackError);
});

const lawId = "media-search-pages";

oracleProperty({
	id: lawId,
	law: {
		statement:
			"Search returns the requested slice of the complete ordered, source-filtered match set. Nested predicates obey SQL Boolean and NULL semantics, absent activity defaults to zero or false, and equal primary sort keys use the media ID in the requested direction. Total counts all matches, including for empty pages.",
		authority:
			"The SearchGroup contract, media search request and response schemas, and the repository's offset pagination and activity defaults.",
		limits:
			"Ordinary media search on an unchanged fixture. The model covers named tag membership, numeric fields, favorite and ASCII description matching. Tag aliases and other relations, timestamp predicates, collation differences, and concurrent database writes are outside this law.",
	},
	owns: ["src/repositories/media-repository.ts#makeExecuteSearch"],
	histories: {
		arbitrary: histories,
		runs: 36,
		fixedSeeds: [61917],
		fixed: [
			{ name: "ascending NULL and size ties across pages", history: sizeTies },
			{
				name: "descending NULL and size ties across pages",
				history: { ...sizeTies, order: "desc" },
			},
			{
				name: "the simple date query breaks ties too",
				history: { ...sizeTies, sort: null, source: "first" },
			},
			{
				name: "nested filters scope missing and present details",
				history: nested,
			},
			{
				name: "negating a numeric comparison still excludes NULL",
				history: {
					...nested,
					source: null,
					condition: group("and", [criterion("fileSize", "gt", 0)], true),
				},
			},
		],
	},
	model,
	driver: async (history, observe) => {
		try {
			await database.transaction(async (tx) => {
				const rows = history.rows.map((row, index) => ({
					id: mediaId(index),
					mediaSourceId: sourceIds[row.source],
					filePath: `folder-${index}/${row.fileName}`,
					fileName: row.fileName,
					fileSize: row.fileSize,
					description: row.description,
					mediaType: "image" as const,
					width: row.width,
					height: row.height,
					createdAt: date(row.createdDay),
					modifiedAt: date(row.modifiedDay),
					indexedAt: date(row.indexedDay),
				}));
				// Row order cannot accidentally supply the ascending ID order.
				if (rows.length) await tx.insert(medias).values(rows.reverse());
				const details = history.rows.flatMap((row, index) =>
					row.details ? [{ ...row.details, mediaId: mediaId(index) }] : [],
				);
				if (details.length) await tx.insert(mediaDetails).values(details);
				const associations = history.rows.flatMap((row, index) =>
					row.tags.map((name) => ({
						mediaId: mediaId(index),
						tagId: tagIds[name],
					})),
				);
				if (associations.length)
					await tx.insert(mediaTags).values(associations);

				const repository = createMediaRepository(() => tx);
				for (const { checkpoint, offset } of pages(history)) {
					const params: MediaSearchRequest = {
						condition: history.condition ?? undefined,
						sort: history.sort ?? undefined,
						order: history.order,
						limit: history.limit ?? undefined,
						offset,
					};
					try {
						const result = history.source
							? await repository.search(sourceIds[history.source], params)
							: await repository.globalSearch(params);
						observe(checkpoint, {
							rows: result.media.map(({ id, mediaSourceId, fileSize }) => ({
								id,
								mediaSourceId,
								fileSize,
							})),
							total: result.total,
						});
					} catch (error) {
						observe(checkpoint, { error: String(error) });
						break;
					}
				}
				tx.rollback();
			});
		} catch (error) {
			if (!(error instanceof TransactionRollbackError)) throw error;
		}
	},
	check: (_history, trace, expected) => {
		for (const [index, page] of expected.entries()) {
			const failure = differs(page.checkpoint, lawId, trace[index], page);
			if (failure) return failure;
		}
		return pass;
	},
	calibrations: [
		{
			name: "a count of the first page is not a count of all matches",
			law: lawId,
			history: { fixed: "ascending NULL and size ties across pages" },
			corrupt: (trace) =>
				trace.map((entry) =>
					entry.checkpoint === "requested page" &&
					entry.value &&
					typeof entry.value === "object"
						? { ...entry, value: { ...entry.value, total: 2 } }
						: entry,
				),
		},
	],
});
