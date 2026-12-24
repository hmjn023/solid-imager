/// <reference types="node" />

import {
	mediaSearchResponseSchema,
	type MediaSearchCursor,
	type MediaSearchRequest,
} from "@solid-imager/core/media";
import type { SearchCriterion, SearchGroup } from "@solid-imager/core/search";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { sql, TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import * as fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import { relations } from "../relations";
import {
	mediaDetails,
	mediaGenerationInfo,
	mediaRegions,
	medias,
	mediaSources,
	mediaTags,
	regionLinks,
	tagNameRedirects,
	tags,
} from "../schema";
import { createTestDatabase } from "../tests/test-database";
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
		target: fc.constantFrom("description", "keyword"),
		operator: fc.constant("contains"),
		value: fc.constantFrom("red", "blue", "_%", "absent", "A.JPG"),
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
	if (target === "keyword") {
		// Generated paths always contain the file name, and these fixtures have no prompt.
		return [row.fileName, row.description].some((text) =>
			text?.toLowerCase().includes(String(value).toLowerCase()),
		);
	}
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

type MigratedDatabase = Awaited<ReturnType<typeof createTestDatabase>>;
let client: MigratedDatabase["client"];
let database: MigratedDatabase["database"];

beforeAll(async () => {
	({ client, database } = await createTestDatabase());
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
			await tx.insert(mediaTags).values(
				[0, 1, 2, 3].map((index) => ({
					mediaId: mediaId(index),
					tagId: tagIds.forest,
				})),
			);
			const condition = group("and", [criterion("tag", "equals", "forest")]);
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
					for (const filter of [undefined, condition]) {
						let cursor: MediaSearchCursor | undefined;
						const received: string[] = [];
						for (let page = 0; page < 5; page++) {
							const result = mediaSearchResponseSchema.assert(
								await repository.search(sourceIds.first, {
									sort,
									order,
									limit: 1,
									offset: 0,
									pagination: "cursor",
									condition: filter,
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
			}
			tx.rollback();
		}),
	).rejects.toBeInstanceOf(TransactionRollbackError);
});

function traceSearchDatabase() {
	const statements: string[] = [];
	const traced = drizzle({
		client,
		relations,
		logger: {
			logQuery(query) {
				statements.push(query);
			},
		},
	});
	return { traced, statements };
}

it("shares keyword matches across fields, totals and the first page", async () => {
	const { traced, statements } = traceSearchDatabase();
	await expect(
		traced.transaction(async (tx) => {
			await tx.insert(medias).values(
				["a.png", "b.png", "c.png", "d.png", "e.png"].map(
					(fileName, index) => ({
						id: mediaId(index),
						mediaSourceId: index === 3 ? sourceIds.second : sourceIds.first,
						fileName,
						filePath: index === 2 ? "hit/" + fileName : fileName,
						description: index === 0 || index === 3 ? "HIT" : null,
						mediaType: "image" as const,
						width: 1,
						height: 1,
					}),
				),
			);
			await tx
				.insert(mediaGenerationInfo)
				.values(
					[0, 1].map((index) => ({ mediaId: mediaId(index), prompt: "hit" })),
				);
			const repo = createMediaRepository(() => tx);
			const params: MediaSearchRequest = {
				condition: group("and", [criterion("keyword", "contains", "hit")]),
				sort: "name",
				order: "asc",
				pagination: "cursor",
				limit: 2,
				offset: 0,
			};
			statements.length = 0;
			const first = await repo.search(sourceIds.first, params);
			expect(statements).toHaveLength(1);
			expect(first).toMatchObject({
				total: 3,
				media: [{ id: mediaId(0) }, { id: mediaId(1) }],
				nextCursor: { total: 3, id: mediaId(1) },
			});
			statements.length = 0;
			expect(
				await repo.search(sourceIds.first, {
					...params,
					cursor: first.nextCursor ?? undefined,
				}),
			).toMatchObject({
				total: 3,
				media: [{ id: mediaId(2) }],
				nextCursor: null,
			});
			expect(statements).toHaveLength(1);
			expect(statements[0]).not.toMatch(/count\s*\(/i);
			expect(
				await repo.globalSearch({
					...params,
					pagination: undefined,
					offset: 10,
				}),
			).toMatchObject({ total: 4, media: [] });
			statements.length = 0;
			expect(
				await repo.globalSearch({
					...params,
					condition: group("and", [criterion("keyword", "contains", "absent")]),
				}),
			).toMatchObject({ total: 0, media: [], nextCursor: null });
			expect(statements).toHaveLength(1);
			tx.rollback();
		}),
	).rejects.toBeInstanceOf(TransactionRollbackError);
});

it("counts distinct exact tag matches across sources and cursor pages", async () => {
	const { traced, statements } = traceSearchDatabase();
	await expect(
		traced.transaction(async (tx) => {
			await tx.insert(medias).values(
				[sourceIds.first, sourceIds.first, sourceIds.second].map(
					(mediaSourceId, index) => ({
						id: mediaId(index),
						mediaSourceId,
						fileName: "tag.png",
						filePath: `tag-${index}.png`,
						mediaType: "image" as const,
						width: 1,
						height: 1,
					}),
				),
			);
			await tx.insert(mediaTags).values([
				{ mediaId: mediaId(0), tagId: tagIds.forest },
				{ mediaId: mediaId(0), tagId: tagIds.forest, tagType: "negative" },
				{ mediaId: mediaId(0), tagId: tagIds.portrait },
				{ mediaId: mediaId(1), tagId: tagIds.portrait },
				{ mediaId: mediaId(2), tagId: tagIds.forest, tagType: "negative" },
			]);
			const repo = createMediaRepository(() => tx);
			const forest = criterion("tag", "equals", "forest");
			const portrait = criterion("tag", "equals", "portrait");
			const params: MediaSearchRequest = {
				condition: group("or", [forest, portrait, forest]),
				sort: "name",
				order: "asc",
				pagination: "cursor",
				limit: 1,
				offset: 0,
			};
			// Both tag types on one media must count once, including repeated criteria.
			const single = { ...params, condition: group("and", [forest, forest]) };
			const tagged = await repo.globalSearch(single);
			expect(tagged.total).toBe(2);
			expect(statements.at(-1)).toContain("tag_media_counts");
			expect(tagged.nextCursor?.id).toBe(mediaId(0));
			expect(await repo.search(sourceIds.first, single)).toMatchObject({
				total: 1,
				media: [{ id: mediaId(0) }],
				nextCursor: null,
			});
			expect(
				await repo.globalSearch({
					...single,
					cursor: tagged.nextCursor ?? undefined,
				}),
			).toMatchObject({
				total: 2,
				media: [{ id: mediaId(2) }],
				nextCursor: null,
			});
			const beyondEnd = await repo.globalSearch({
				...params,
				pagination: undefined,
				offset: 3,
			});
			expect(beyondEnd).toMatchObject({ media: [], total: 3 });
			statements.length = 0;
			const first = await repo.globalSearch(params);
			expect(statements).toHaveLength(1);
			expect(first.total).toBe(3);
			expect(first.nextCursor?.id).toBe(mediaId(0));
			const second = await repo.globalSearch({
				...params,
				cursor: first.nextCursor ?? undefined,
			});
			expect(second.total).toBe(3);
			expect(second.media.map((row) => row.id)).toEqual([mediaId(1)]);
			expect((await repo.search(sourceIds.first, params)).total).toBe(2);
			expect(
				(
					await repo.globalSearch({
						...params,
						condition: group("and", [forest, portrait]),
					})
				).total,
			).toBe(1);
			expect(
				await repo.globalSearch({
					...params,
					condition: group("and", [criterion("tag", "equals", "absent")]),
				}),
			).toMatchObject({ media: [], total: 0, nextCursor: null });
			// Repeated terms do not introduce additional ranks. Two names can
			// also refer to the same ID and tie on their stored counts.
			await tx
				.insert(tagNameRedirects)
				.values({ name: "old_forest", tagId: tagIds.forest });
			const alias = criterion("tag", "equals", "old_forest");
			for (const terms of [
				[forest, portrait],
				[portrait, forest, portrait],
				[portrait, alias, forest],
			]) {
				statements.length = 0;
				const page = await repo.globalSearch({
					...params,
					condition: group("and", terms),
				});
				expect(page.total).toBe(1);
				expect(page.media.map((row) => row.id)).toEqual([mediaId(0)]);
				expect(statements).toHaveLength(1);
				expect(statements[0]).toContain("tag_media_counts");
			}
			expect(
				(
					await repo.globalSearch({
						...params,
						condition: group("and", [
							forest,
							portrait,
							criterion("tag", "equals", "missing"),
						]),
					})
				).total,
			).toBe(0);
			// The current name and redirect overlap on media 0. Summing the
			// two counters would report four matches instead of three.
			await tx
				.insert(tagNameRedirects)
				.values({ name: "forest", tagId: tagIds.portrait });
			expect((await repo.globalSearch(single)).total).toBe(3);
			expect(
				(
					await repo.globalSearch({
						...params,
						condition: group("and", [forest, portrait]),
					})
				).total,
			).toBe(2);
			tx.rollback();
		}),
	).rejects.toBeInstanceOf(TransactionRollbackError);
});

it("switches cursor plans without recounting or losing source and redirected region matches", async () => {
	const { traced, statements } = traceSearchDatabase();
	await expect(
		traced.transaction(async (tx) => {
			const modifiedAt = date(2);
			await tx.insert(medias).values(
				[
					sourceIds.first,
					sourceIds.second,
					sourceIds.first,
					sourceIds.first,
				].map((mediaSourceId, i) => ({
					id: mediaId(i),
					mediaSourceId,
					filePath: `cursor-${i}.png`,
					fileName: "tie.png",
					mediaType: "image" as const,
					width: 100,
					height: 100,
					modifiedAt,
				})),
			);
			await tx
				.insert(tagNameRedirects)
				.values({ name: "old_forest", tagId: tagIds.forest });
			await tx.insert(mediaTags).values([
				...[0, 1, 2, 3].map((i) => ({
					mediaId: mediaId(i),
					tagId: tagIds.portrait,
				})),
				...[0, 1].map((i) => ({ mediaId: mediaId(i), tagId: tagIds.forest })),
			]);
			const [region] = await tx
				.insert(mediaRegions)
				.values({
					mediaId: mediaId(2),
					kind: "manual",
					state: "registered",
					sourceModifiedAt: modifiedAt,
					x: 0.1,
					y: 0.1,
					width: 0.5,
					height: 0.5,
				})
				.returning({ id: mediaRegions.id });
			await tx.insert(regionLinks).values({
				regionId: region.id,
				tagId: tagIds.forest,
				origin: "manual",
			});
			const repo = createMediaRepository(() => tx);
			const oldName = criterion("tag", "equals", "old_forest");
			const portrait = criterion("tag", "equals", "portrait");
			const params: MediaSearchRequest = {
				condition: group("and", [oldName, portrait]),
				sort: "name",
				order: "asc",
				pagination: "cursor",
				limit: 1,
				offset: 0,
			};
			const first = await repo.search(sourceIds.first, params);
			expect(first.total).toBe(2);
			const cursor = first.nextCursor;
			if (!cursor) throw Error("Expected a cursor");
			expect(cursor.id).toBe(mediaId(0));
			// Vary only the cached estimate to exercise the boundary on identical data.
			for (const total of [2, 10_000, 10_001]) {
				statements.length = 0;
				const page = await repo.search(sourceIds.first, {
					...params,
					cursor: { ...cursor, total },
				});
				expect(page).toMatchObject({
					total,
					media: [{ id: mediaId(2) }],
					nextCursor: null,
				});
				expect(statements).toHaveLength(1);
				expect(statements[0]).not.toMatch(/count\s*\(/i);
				expect(statements[0].includes("matched_media")).toBe(total <= 10_000);
			}
			// A zero stored count can still match through a registered region.
			await tx.execute(
				sql`delete from media_tags where tag_id = ${tagIds.forest}`,
			);
			for (const terms of [
				[oldName, portrait],
				[portrait, oldName],
			]) {
				const page = await repo.globalSearch({
					...params,
					condition: group("and", terms),
				});
				expect(page.total).toBe(1);
				expect(page.media.map((row) => row.id)).toEqual([mediaId(2)]);
			}
			// A mixed condition still needs the general predicate builder.
			statements.length = 0;
			const mixed = await repo.search(sourceIds.first, {
				...params,
				condition: group("and", [
					oldName,
					criterion("fileName", "equals", "tie.png"),
				]),
				cursor,
			});
			expect(mixed.media.map((row) => row.id)).toEqual([mediaId(2)]);
			expect(statements[0]).not.toContain("matched_media");
			tx.rollback();
		}),
	).rejects.toBeInstanceOf(TransactionRollbackError);
});

it("keeps exact counts and region-only hits on a high-frequency first page", async () => {
	await expect(
		database.transaction(async (tx) => {
			await tx.execute(sql`
 with inserted as (
 insert into media(source_id,file_path,file_name,media_type,width,height,created_at)
 select ${sourceIds.first}, 'bulk-'||i, 'bulk.png', 'image',1,1, timestamp '2025-01-01'
 from generate_series(1,10000) i returning id
 )
 insert into media_tags(media_id,tag_id) select id,${tagIds.forest} from inserted`);
			const modifiedAt = date(1);
			await tx.insert(medias).values(
				[0, 1, 2].map((i) => ({
					id: mediaId(i),
					mediaSourceId: sourceIds.first,
					fileName: "new.png",
					filePath: `new-${i}`,
					mediaType: "image" as const,
					width: 10,
					height: 10,
					modifiedAt,
					createdAt: date(i + 2),
				})),
			);
			await tx.insert(mediaTags).values([
				{ mediaId: mediaId(0), tagId: tagIds.forest },
				{ mediaId: mediaId(0), tagId: tagIds.forest, tagType: "negative" },
				{ mediaId: mediaId(2), tagId: tagIds.portrait },
			]);
			await tx
				.insert(tagNameRedirects)
				.values({ name: "old_forest", tagId: tagIds.forest });
			const [region] = await tx
				.insert(mediaRegions)
				.values({
					mediaId: mediaId(1),
					kind: "manual",
					state: "registered",
					sourceModifiedAt: modifiedAt,
					x: 0.1,
					y: 0.1,
					width: 0.5,
					height: 0.5,
				})
				.returning({ id: mediaRegions.id });
			await tx.insert(regionLinks).values({
				regionId: region.id,
				tagId: tagIds.forest,
				origin: "manual",
			});
			const repo = createMediaRepository(() => tx);
			const params: MediaSearchRequest = {
				condition: group("and", [criterion("tag", "equals", "old_forest")]),
				sort: "date",
				order: "desc",
				pagination: "cursor",
				limit: 2,
				offset: 0,
			};
			const result = await repo.globalSearch(params);
			expect(result.total).toBe(10002);
			expect(result.media.map((row) => row.id)).toEqual([
				mediaId(1),
				mediaId(0),
			]);
			expect(result.nextCursor).toMatchObject({ id: mediaId(0), total: 10002 });
			// The same media now matches both directly and through its region.
			await tx.insert(mediaTags).values({
				mediaId: mediaId(1),
				tagId: tagIds.forest,
				tagType: "negative",
			});
			expect((await repo.globalSearch(params)).total).toBe(10002);
			tx.rollback();
		}),
	).rejects.toBeInstanceOf(TransactionRollbackError);
});

it("combines hot tag bitmaps without losing empty intersections, totals or cursor order", async () => {
	const { traced, statements } = traceSearchDatabase();
	await expect(
		traced.transaction(async (tx) => {
			await tx.execute(sql`
			with inserted as (
				insert into media(source_id,file_path,file_name,media_type,width,height)
				select ${sourceIds.first}, 'slot-'||i, lpad(i::text,5,'0'), 'image',1,1
				from generate_series(1,5000) i returning id,file_name
			)
			insert into media_tags(media_id,tag_id)
			select id, case when file_name::int <= 512 then ${tagIds.forest}::uuid
				else ${tagIds.portrait}::uuid end
			from inserted where file_name::int <= 512 or file_name::int > 4488`);
			const repo = createMediaRepository(() => tx);
			const terms = tagNames.map((name) => criterion("tag", "equals", name));
			const both: MediaSearchRequest = {
				condition: group("and", terms),
				pagination: "cursor",
				limit: 2,
				offset: 0,
				sort: "name",
				order: "asc",
			};
			const either = { ...both, condition: group("or", terms) };
			expect(await repo.globalSearch(both)).toMatchObject({
				total: 0,
				media: [],
				nextCursor: null,
			});
			expect(statements.at(-1)).toContain("bit_and");
			await tx.execute(sql`
			insert into media_tags(media_id,tag_id,tag_type)
			select id, ${tagIds.portrait}, 'negative' from media where file_name::int <= 3`);
			const first = await repo.globalSearch(both);
			expect(first.total).toBe(3);
			expect(first.media.map((row) => row.fileName)).toEqual([
				"00001",
				"00002",
			]);
			expect(first.nextCursor).toBeTruthy();
			const next = await repo.globalSearch({
				...both,
				cursor: first.nextCursor ?? undefined,
			});
			expect(next).toMatchObject({
				total: 3,
				media: [{ fileName: "00003" }],
				nextCursor: null,
			});
			expect((await repo.globalSearch(either)).total).toBe(1024);
			expect(statements.at(-1)).toContain("bit_or");
			expect((await repo.search(sourceIds.second, either)).total).toBe(0);
			expect(statements.at(-1)).not.toContain("bitmap_hits");
			await tx.execute(sql`delete from media where file_name='00002'`);
			expect((await repo.globalSearch(both)).total).toBe(2);
			expect((await repo.globalSearch(either)).total).toBe(1023);
			// A redirect can add a second tag ID to the same search name.
			await tx
				.insert(tagNameRedirects)
				.values({ name: "forest", tagId: tagIds.portrait });
			expect((await repo.globalSearch(both)).total).toBe(514);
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
			"Ordinary media search on an unchanged fixture. The model covers named tag membership, numeric fields, favorite and ASCII description and keyword matching. Tag aliases and other relations, timestamp predicates, collation differences, and concurrent database writes are outside this law.",
	},
	owns: ["src/repositories/media-repository.ts#makeExecuteSearch"],
	histories: {
		arbitrary: histories,
		runs: 36,
		fixedSeeds: [61917],
		fixed: [
			{
				name: "keyword across sorted pages",
				history: {
					...sizeTies,
					condition: group("and", [criterion("keyword", "contains", "A.JPG")]),
				},
			},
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
