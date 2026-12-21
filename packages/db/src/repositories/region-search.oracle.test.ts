/// <reference types="node" />

import type { MediaSearchRequest } from "@solid-imager/core/media";
import type { SearchCriterion, SearchGroup } from "@solid-imager/core/search";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { TransactionRollbackError } from "drizzle-orm";
import * as fc from "fast-check";
import { afterAll, beforeAll } from "vitest";
import {
	authors,
	characters,
	ips,
	mediaAuthors,
	mediaCharacters,
	mediaIps,
	mediaProjects,
	mediaRegions,
	medias,
	mediaSources,
	mediaTags,
	projects,
	regionLinks,
	tagNameRedirects,
	tags,
} from "../schema";
import { createTestDatabase } from "../tests/test-database";
import { createMediaRepository } from "./media-repository";

type RelationTarget = "tag" | "character" | "ip" | "project" | "author";
type RegionKind = "full" | "manual" | "person";
type RegionState = "candidate" | "registered" | "excluded";
type LinkOrigin = "manual" | "ai" | "rejected";
type RelationOperator = "equals" | "in" | "notIn";

const SOURCE_ID = "11111111-1111-4111-8111-000000000001";

const ENTITY_NAMES = {
	tag: ["forest", "sky", "portrait"] as const,
	character: ["alice", "bob"] as const,
	ip: ["saga", "nova"] as const,
	project: ["alpha", "beta"] as const,
	author: ["mika", "ren"] as const,
};

const TAG_REDIRECTS: Readonly<
	Record<string, (typeof ENTITY_NAMES.tag)[number]>
> = {
	old_forest: "forest",
	old_sky: "sky",
};

const OLD_NAMES_BY_TAG: Readonly<Record<string, readonly string[]>> = {
	forest: ["old_forest"],
	sky: ["old_sky"],
	portrait: [],
};

const TAG_SEARCH_NAMES = [
	...ENTITY_NAMES.tag,
	"old_forest",
	"old_sky",
	"absent",
] as const;

const ENTITY_IDS = {
	tag: {
		forest: "31111111-1111-4111-8111-000000000001",
		sky: "31111111-1111-4111-8111-000000000002",
		portrait: "31111111-1111-4111-8111-000000000003",
	},
	character: {
		alice: "32222222-2222-4222-8222-000000000001",
		bob: "32222222-2222-4222-8222-000000000002",
	},
	ip: {
		saga: "33333333-3333-4333-8333-000000000001",
		nova: "33333333-3333-4333-8333-000000000002",
	},
	project: {
		alpha: "34444444-4444-4444-8444-000000000001",
		beta: "34444444-4444-4444-8444-000000000002",
	},
	author: {
		mika: "35555555-5555-4555-8555-000000000001",
		ren: "35555555-5555-4555-8555-000000000002",
	},
};

function mediaId(index: number) {
	return `22222222-2222-4222-8222-${String(index + 1).padStart(12, "0")}`;
}

function regionId(mediaIndex: number, regionIndex: number) {
	return `44444444-4444-4444-8444-${String(mediaIndex + 1).padStart(6, "0")}${String(regionIndex + 1).padStart(6, "0")}`;
}

function date(day: number) {
	return new Date(Date.UTC(2026, 0, day + 10));
}

const originChoiceArbitrary = fc.constantFrom<LinkOrigin | null>(
	null,
	"manual",
	"ai",
	"rejected",
);

const regionLinksArbitrary = fc.record({
	tag: fc.record({
		forest: originChoiceArbitrary,
		sky: originChoiceArbitrary,
		portrait: originChoiceArbitrary,
	}),
	character: fc.record({
		alice: originChoiceArbitrary,
		bob: originChoiceArbitrary,
	}),
	ip: fc.record({
		saga: originChoiceArbitrary,
		nova: originChoiceArbitrary,
	}),
	project: fc.record({
		alpha: originChoiceArbitrary,
		beta: originChoiceArbitrary,
	}),
	author: fc.record({
		mika: originChoiceArbitrary,
		ren: originChoiceArbitrary,
	}),
});

function regionArbitrary(kindArbitrary: fc.Arbitrary<RegionKind>) {
	return fc.record({
		kind: kindArbitrary,
		state: fc.constantFrom<RegionState>("candidate", "registered", "excluded"),
		stale: fc.boolean(),
		links: regionLinksArbitrary,
	});
}

const mediaRowArbitrary = fc.record({
	modifiedDay: fc.integer({ min: 1, max: 3 }),
	direct: fc.record({
		tag: fc.subarray([...ENTITY_NAMES.tag]),
		character: fc.subarray([...ENTITY_NAMES.character]),
		ip: fc.subarray([...ENTITY_NAMES.ip]),
		project: fc.subarray([...ENTITY_NAMES.project]),
		author: fc.subarray([...ENTITY_NAMES.author]),
	}),
	// Schema enforces at most one `full` region per media via uq_media_regions_full_media_id.
	fullRegion: fc.option(regionArbitrary(fc.constant<RegionKind>("full")), {
		nil: null,
	}),
	cropRegions: fc.array(
		regionArbitrary(fc.constantFrom<RegionKind>("manual", "person")),
		{ maxLength: 3 },
	),
});

type MediaRow =
	typeof mediaRowArbitrary extends fc.Arbitrary<infer T> ? T : never;
type RegionRow = MediaRow["cropRegions"][number];

function regionsOf(row: MediaRow): RegionRow[] {
	return row.fullRegion
		? [row.fullRegion, ...row.cropRegions]
		: row.cropRegions;
}

function searchPoolFor(target: RelationTarget): readonly string[] {
	return target === "tag"
		? TAG_SEARCH_NAMES
		: [...ENTITY_NAMES[target], "absent"];
}

function criterionForTarget(
	target: RelationTarget,
): fc.Arbitrary<SearchCriterion> {
	const pool = searchPoolFor(target);
	return fc.oneof(
		fc.record({
			type: fc.constant("criterion" as const),
			target: fc.constant(target),
			operator: fc.constant("equals" as const),
			value: fc.constantFrom(...pool),
			negate: fc.boolean(),
		}),
		fc.record({
			type: fc.constant("criterion" as const),
			target: fc.constant(target),
			operator: fc.constantFrom<RelationOperator>("in", "notIn"),
			value: fc.subarray([...pool], { maxLength: 3 }),
			negate: fc.boolean(),
		}),
	);
}

const criterionArbitrary: fc.Arbitrary<SearchCriterion> = fc.oneof(
	criterionForTarget("tag"),
	criterionForTarget("character"),
	criterionForTarget("ip"),
	criterionForTarget("project"),
	criterionForTarget("author"),
);

function groupArbitrary(depth: number): fc.Arbitrary<SearchGroup> {
	return fc.record({
		type: fc.constant("group" as const),
		operator: fc.constantFrom<"and" | "or">("and", "or"),
		children: fc.array(
			depth === 0
				? criterionArbitrary
				: fc.oneof(criterionArbitrary, groupArbitrary(depth - 1)),
			{ maxLength: depth === 0 ? 3 : 5 },
		),
		negate: fc.boolean(),
	});
}

const histories = fc.record({
	rows: fc.array(mediaRowArbitrary, { minLength: 1, maxLength: 8 }),
	condition: groupArbitrary(1),
});

type History = typeof histories extends fc.Arbitrary<infer T> ? T : never;

// DB-level ordinary search (MediaRepository.search) checks region staleness via
// media_regions.source_modified_at = medias.modified_at; detail-view regionSource
// additionally verifies file metadata via sourceRevision (outside this DB-only law).
function isEligibleRegion(region: RegionRow): boolean {
	return (
		region.kind !== "full" && region.state === "registered" && !region.stale
	);
}

function entityMatchesCriterion(
	target: RelationTarget,
	canonicalName: string,
	operator: SearchCriterion["operator"],
	value: SearchCriterion["value"],
): boolean {
	const aliases =
		target === "tag" ? (OLD_NAMES_BY_TAG[canonicalName] ?? []) : [];
	if (operator === "equals") {
		if (typeof value !== "string") return false;
		return canonicalName === value || aliases.includes(value);
	}
	if (operator === "in") {
		if (!Array.isArray(value)) return false;
		const names = value.filter(
			(item): item is string => typeof item === "string",
		);
		return (
			names.includes(canonicalName) ||
			aliases.some((alias) => names.includes(alias))
		);
	}
	if (operator === "notIn") {
		if (!Array.isArray(value)) return false;
		const names = value.filter(
			(item): item is string => typeof item === "string",
		);
		return (
			!names.includes(canonicalName) &&
			!aliases.some((alias) => names.includes(alias))
		);
	}
	throw new Error(`Unexpected operator: ${operator}`);
}

function activeLinksForTarget(
	links: RegionRow["links"],
	target: RelationTarget,
): { name: string; origin: LinkOrigin }[] {
	return Object.entries(links[target]).flatMap(([name, origin]) =>
		origin === null ? [] : [{ name, origin }],
	);
}

function linkedNamesForTarget(row: MediaRow, target: RelationTarget): string[] {
	const directNames = row.direct[target];
	const regionNames = regionsOf(row)
		.filter(isEligibleRegion)
		.flatMap((region) =>
			activeLinksForTarget(region.links, target)
				.filter((link) => link.origin !== "rejected")
				.map((link) => link.name),
		);
	return [...directNames, ...regionNames];
}

function evaluateCriterion(row: MediaRow, node: SearchCriterion): boolean {
	const target = node.target;
	if (
		target !== "tag" &&
		target !== "character" &&
		target !== "ip" &&
		target !== "project" &&
		target !== "author"
	) {
		throw new Error(`Unexpected target: ${target}`);
	}
	const matched = linkedNamesForTarget(row, target).some((name) =>
		entityMatchesCriterion(target, name, node.operator, node.value),
	);
	return node.negate ? !matched : matched;
}

function evaluate(
	row: MediaRow,
	node: SearchGroup | SearchCriterion,
): boolean | undefined {
	if (node.type === "criterion") {
		return evaluateCriterion(row, node);
	}
	const values = node.children.flatMap((child) => {
		const value = evaluate(row, child);
		return value === undefined ? [] : [value];
	});
	// Empty groups are omitted, matching makeBuildSearchQuery.
	if (values.length === 0) return undefined;
	const combined =
		node.operator === "and" ? values.every(Boolean) : values.some(Boolean);
	return node.negate ? !combined : combined;
}

const CHECKPOINT = "region-aware search";

function compareIds(left: string, right: string): number {
	if (left === right) return 0;
	return left < right ? -1 : 1;
}

function mutateTraceIds<T extends { checkpoint: string; value?: unknown }>(
	trace: readonly T[],
	transform: (ids: string[]) => string[],
): T[] {
	return trace.map((entry) => {
		if (
			entry.checkpoint === CHECKPOINT &&
			entry.value &&
			typeof entry.value === "object" &&
			"ids" in entry.value &&
			Array.isArray(entry.value.ids) &&
			entry.value.ids.every((item): item is string => typeof item === "string")
		) {
			const ids = transform(entry.value.ids);
			return { ...entry, value: { ids, total: ids.length } };
		}
		return entry;
	});
}

function model(history: History) {
	const ids = history.rows
		.map((row, index) => ({ id: mediaId(index), row }))
		.filter(({ row }) => {
			const truth = evaluate(row, history.condition);
			return truth === undefined || truth;
		})
		.map(({ id }) => id)
		.sort(compareIds);
	return [{ checkpoint: CHECKPOINT, value: { ids, total: ids.length } }];
}

function emptyDirect(): MediaRow["direct"] {
	return { tag: [], character: [], ip: [], project: [], author: [] };
}

function emptyLinks(): RegionRow["links"] {
	return {
		tag: { forest: null, sky: null, portrait: null },
		character: { alice: null, bob: null },
		ip: { saga: null, nova: null },
		project: { alpha: null, beta: null },
		author: { mika: null, ren: null },
	};
}

function withLinks(overrides: {
	tag?: Partial<RegionRow["links"]["tag"]>;
	character?: Partial<RegionRow["links"]["character"]>;
	ip?: Partial<RegionRow["links"]["ip"]>;
	project?: Partial<RegionRow["links"]["project"]>;
	author?: Partial<RegionRow["links"]["author"]>;
}): RegionRow["links"] {
	const base = emptyLinks();
	return {
		tag: { ...base.tag, ...overrides.tag },
		character: { ...base.character, ...overrides.character },
		ip: { ...base.ip, ...overrides.ip },
		project: { ...base.project, ...overrides.project },
		author: { ...base.author, ...overrides.author },
	};
}

function baseRow(): MediaRow {
	return {
		modifiedDay: 2,
		direct: emptyDirect(),
		fullRegion: null,
		cropRegions: [],
	};
}

function eligibleRegion(
	kind: "manual" | "person",
	links: Parameters<typeof withLinks>[0],
): RegionRow {
	return {
		kind,
		state: "registered",
		stale: false,
		links: withLinks(links),
	};
}

const allTargetsViaRegions: History = {
	rows: [
		{
			...baseRow(),
			cropRegions: [eligibleRegion("manual", { tag: { sky: "ai" } })],
		},
		{
			...baseRow(),
			cropRegions: [eligibleRegion("person", { character: { bob: "manual" } })],
		},
		{
			...baseRow(),
			cropRegions: [eligibleRegion("manual", { ip: { nova: "ai" } })],
		},
		{
			...baseRow(),
			cropRegions: [eligibleRegion("person", { project: { beta: "manual" } })],
		},
		{
			...baseRow(),
			cropRegions: [eligibleRegion("manual", { author: { ren: "ai" } })],
		},
		baseRow(),
	],
	condition: {
		type: "group",
		operator: "or",
		negate: false,
		children: [
			{
				type: "criterion",
				target: "tag",
				operator: "equals",
				value: "old_sky",
				negate: false,
			},
			{
				type: "criterion",
				target: "character",
				operator: "equals",
				value: "bob",
				negate: false,
			},
			{
				type: "criterion",
				target: "ip",
				operator: "equals",
				value: "nova",
				negate: false,
			},
			{
				type: "criterion",
				target: "project",
				operator: "equals",
				value: "beta",
				negate: false,
			},
			{
				type: "criterion",
				target: "author",
				operator: "equals",
				value: "ren",
				negate: false,
			},
		],
	},
};

const overlappingTagMatches: History = {
	rows: [
		{
			...baseRow(),
			direct: { ...emptyDirect(), tag: ["forest"] },
			cropRegions: [
				eligibleRegion("manual", { tag: { forest: "manual", sky: "ai" } }),
				eligibleRegion("person", { tag: { sky: "manual" } }),
			],
		},
		{
			...baseRow(),
			direct: { ...emptyDirect(), tag: ["sky"] },
			cropRegions: [eligibleRegion("manual", { tag: { forest: "ai" } })],
		},
		{ ...baseRow(), direct: { ...emptyDirect(), tag: ["forest"] } },
	],
	condition: {
		type: "group",
		operator: "and",
		negate: false,
		children: [
			{
				type: "criterion",
				target: "tag",
				operator: "equals",
				value: "old_forest",
				negate: false,
			},
			{
				type: "criterion",
				target: "tag",
				operator: "equals",
				value: "old_sky",
				negate: false,
			},
		],
	},
};

const ineligibleRegionsExcluded: History = {
	rows: [
		{
			...baseRow(),
			fullRegion: {
				kind: "full",
				state: "registered",
				stale: false,
				links: withLinks({ tag: { sky: "manual" } }),
			},
		},
		{
			...baseRow(),
			cropRegions: [
				{
					kind: "manual",
					state: "candidate",
					stale: false,
					links: withLinks({ tag: { sky: "manual" } }),
				},
			],
		},
		{
			...baseRow(),
			cropRegions: [
				{
					kind: "person",
					state: "excluded",
					stale: false,
					links: withLinks({ tag: { sky: "manual" } }),
				},
			],
		},
		{
			...baseRow(),
			cropRegions: [
				{
					kind: "manual",
					state: "registered",
					stale: true,
					links: withLinks({ tag: { sky: "manual" } }),
				},
			],
		},
		{
			...baseRow(),
			cropRegions: [
				{
					kind: "manual",
					state: "registered",
					stale: false,
					links: withLinks({ tag: { sky: "rejected" } }),
				},
			],
		},
		{
			...baseRow(),
			cropRegions: [eligibleRegion("person", { tag: { sky: "ai" } })],
		},
	],
	condition: {
		type: "group",
		operator: "and",
		negate: false,
		children: [
			{
				type: "criterion",
				target: "tag",
				operator: "equals",
				value: "sky",
				negate: false,
			},
		],
	},
};

const negateExcludesDirectAndRegion: History = {
	rows: [
		{ ...baseRow(), direct: { ...emptyDirect(), character: ["alice"] } },
		{
			...baseRow(),
			cropRegions: [
				eligibleRegion("manual", { character: { alice: "manual" } }),
			],
		},
		{
			...baseRow(),
			cropRegions: [
				{
					kind: "manual",
					state: "candidate",
					stale: false,
					links: withLinks({ character: { alice: "manual" } }),
				},
			],
		},
		{
			...baseRow(),
			cropRegions: [
				eligibleRegion("person", { character: { alice: "rejected" } }),
			],
		},
		baseRow(),
	],
	condition: {
		type: "group",
		operator: "and",
		negate: false,
		children: [
			{
				type: "criterion",
				target: "character",
				operator: "equals",
				value: "alice",
				negate: true,
			},
		],
	},
};

const tagNotInWithRedirects: History = {
	rows: [
		{ ...baseRow(), direct: { ...emptyDirect(), tag: ["forest"] } },
		{
			...baseRow(),
			cropRegions: [eligibleRegion("manual", { tag: { sky: "ai" } })],
		},
		{
			...baseRow(),
			cropRegions: [
				eligibleRegion("person", {
					tag: { sky: "manual", portrait: "ai" },
				}),
			],
		},
		{
			...baseRow(),
			cropRegions: [eligibleRegion("manual", { tag: { portrait: "manual" } })],
		},
		baseRow(),
	],
	condition: {
		type: "group",
		operator: "and",
		negate: false,
		children: [
			{
				type: "criterion",
				target: "tag",
				operator: "notIn",
				value: ["old_forest", "old_sky"],
				negate: false,
			},
		],
	},
};

const staleRegionModifiedAtBoundary: History = {
	rows: [
		{
			...baseRow(),
			modifiedDay: 2,
			cropRegions: [
				{
					kind: "manual",
					state: "registered",
					stale: true,
					links: withLinks({ tag: { sky: "manual" } }),
				},
			],
		},
		{
			...baseRow(),
			modifiedDay: 2,
			cropRegions: [
				{
					kind: "manual",
					state: "registered",
					stale: false,
					links: withLinks({ tag: { sky: "manual" } }),
				},
			],
		},
	],
	condition: {
		type: "group",
		operator: "and",
		negate: false,
		children: [
			{
				type: "criterion",
				target: "tag",
				operator: "equals",
				value: "sky",
				negate: false,
			},
		],
	},
};

type MigratedDatabase = Awaited<ReturnType<typeof createTestDatabase>>;
let client: MigratedDatabase["client"];
let database: MigratedDatabase["database"];

beforeAll(async () => {
	({ client, database } = await createTestDatabase());
	await database.insert(mediaSources).values({
		id: SOURCE_ID,
		name: "region-oracle-source",
		type: "local",
		connectionInfo: { path: "/region-oracle" },
	});
	await database
		.insert(tags)
		.values(
			ENTITY_NAMES.tag.map((name) => ({ id: ENTITY_IDS.tag[name], name })),
		);
	await database.insert(tagNameRedirects).values(
		Object.entries(TAG_REDIRECTS).map(([oldName, currentName]) => ({
			name: oldName,
			tagId: ENTITY_IDS.tag[currentName],
		})),
	);
	await database.insert(characters).values(
		ENTITY_NAMES.character.map((name) => ({
			id: ENTITY_IDS.character[name],
			name,
		})),
	);
	await database
		.insert(ips)
		.values(ENTITY_NAMES.ip.map((name) => ({ id: ENTITY_IDS.ip[name], name })));
	await database.insert(projects).values(
		ENTITY_NAMES.project.map((name) => ({
			id: ENTITY_IDS.project[name],
			name,
		})),
	);
	await database.insert(authors).values(
		ENTITY_NAMES.author.map((name) => ({
			id: ENTITY_IDS.author[name],
			name,
		})),
	);
}, 60_000);

afterAll(async () => {
	await client?.close();
});

const LAW_ID = "region-aware-media-search";

oracleProperty({
	id: LAW_ID,
	law: {
		statement:
			"For tag, character, ip, project, and author criteria, MediaRepository.search matches a media item iff it has a direct media_* link or a non-full, registered, non-stale (sourceModifiedAt = media.modifiedAt) region with a non-rejected link matching the criterion (including tagNameRedirects for tags). Negation excludes media matched by either direct links or eligible region links.",
		authority:
			"The SearchGroup contract and makeBuildRelationQuery in packages/db/src/repositories/media-repository.ts.",
		limits:
			"Ordinary single-source media search with equals, in, and notIn relation operators on an unchanged fixture. DB-level ordinary search (MediaRepository.search) checks region staleness via media_regions.source_modified_at = medias.modified_at, whereas detail-view regionSource additionally verifies file metadata via sourceRevision (which is outside this DB-only repository law). Non-relation targets, LIKE operators, pagination, cursor ordering, and concurrent writes are outside this law.",
	},
	owns: ["src/repositories/media-repository.ts"],
	histories: {
		arbitrary: histories,
		runs: 16,
		fixedSeeds: [97701],
		fixed: [
			{
				name: "single redirected tag counts overlapping direct and region links once",
				history: {
					rows: overlappingTagMatches.rows,
					condition: {
						type: "group",
						operator: "and",
						negate: false,
						children: [
							{
								type: "criterion",
								target: "tag",
								operator: "equals",
								value: "old_forest",
								negate: false,
							},
						],
					},
				},
			},
			{
				name: "AND across redirected tags counts overlapping direct and region links once",
				history: overlappingTagMatches,
			},
			{
				name: "eligible region links match all five relation targets including tag redirect",
				history: allTargetsViaRegions,
			},
			{
				name: "ineligible regions (full, candidate, excluded, stale, rejected) never match",
				history: ineligibleRegionsExcluded,
			},
			{
				name: "negate excludes media matched by either direct links or eligible region links",
				history: negateExcludesDirectAndRegion,
			},
			{
				name: "tag notIn treats old redirected names as excluded across direct and region links",
				history: tagNotInWithRedirects,
			},
			{
				name: "stale sourceModifiedAt excludes registered manual region while matching sourceModifiedAt is included",
				history: staleRegionModifiedAtBoundary,
			},
		],
	},
	model,
	driver: async (history, observe) => {
		try {
			await database.transaction(async (tx) => {
				const mediaValues = history.rows.map((row, index) => ({
					id: mediaId(index),
					mediaSourceId: SOURCE_ID,
					filePath: `region-oracle-${index}.png`,
					fileName: `region-oracle-${index}.png`,
					mediaType: "image" as const,
					width: 100,
					height: 100,
					createdAt: date(index),
					modifiedAt: date(row.modifiedDay),
					indexedAt: date(index),
				}));
				await tx.insert(medias).values(mediaValues);

				const directTagRows = history.rows.flatMap((row, index) =>
					row.direct.tag.map((name) => ({
						mediaId: mediaId(index),
						tagId: ENTITY_IDS.tag[name],
					})),
				);
				if (directTagRows.length)
					await tx.insert(mediaTags).values(directTagRows);

				const directCharacterRows = history.rows.flatMap((row, index) =>
					row.direct.character.map((name) => ({
						mediaId: mediaId(index),
						characterId: ENTITY_IDS.character[name],
					})),
				);
				if (directCharacterRows.length)
					await tx.insert(mediaCharacters).values(directCharacterRows);

				const directIpRows = history.rows.flatMap((row, index) =>
					row.direct.ip.map((name) => ({
						mediaId: mediaId(index),
						ipId: ENTITY_IDS.ip[name],
					})),
				);
				if (directIpRows.length) await tx.insert(mediaIps).values(directIpRows);

				const directProjectRows = history.rows.flatMap((row, index) =>
					row.direct.project.map((name) => ({
						mediaId: mediaId(index),
						projectId: ENTITY_IDS.project[name],
					})),
				);
				if (directProjectRows.length)
					await tx.insert(mediaProjects).values(directProjectRows);

				const directAuthorRows = history.rows.flatMap((row, index) =>
					row.direct.author.map((name) => ({
						mediaId: mediaId(index),
						authorId: ENTITY_IDS.author[name],
					})),
				);
				if (directAuthorRows.length)
					await tx.insert(mediaAuthors).values(directAuthorRows);

				const regionRows: (typeof mediaRegions.$inferInsert)[] = [];
				const linkRows: (typeof regionLinks.$inferInsert)[] = [];
				for (const [mediaIndex, row] of history.rows.entries()) {
					const regions = regionsOf(row);
					for (const [regionIndex, region] of regions.entries()) {
						const id = regionId(mediaIndex, regionIndex);
						const isFull = region.kind === "full";
						regionRows.push({
							id,
							mediaId: mediaId(mediaIndex),
							kind: region.kind,
							state: region.state,
							sourceModifiedAt: date(
								region.stale ? row.modifiedDay - 1 : row.modifiedDay,
							),
							x: isFull ? null : 0.1,
							y: isFull ? null : 0.1,
							width: isFull ? null : 0.5,
							height: isFull ? null : 0.5,
						});
						for (const name of ENTITY_NAMES.tag) {
							const origin = region.links.tag[name];
							if (origin !== null) {
								linkRows.push({
									regionId: id,
									tagId: ENTITY_IDS.tag[name],
									origin,
								});
							}
						}
						for (const name of ENTITY_NAMES.character) {
							const origin = region.links.character[name];
							if (origin !== null) {
								linkRows.push({
									regionId: id,
									characterId: ENTITY_IDS.character[name],
									origin,
								});
							}
						}
						for (const name of ENTITY_NAMES.ip) {
							const origin = region.links.ip[name];
							if (origin !== null) {
								linkRows.push({
									regionId: id,
									ipId: ENTITY_IDS.ip[name],
									origin,
								});
							}
						}
						for (const name of ENTITY_NAMES.project) {
							const origin = region.links.project[name];
							if (origin !== null) {
								linkRows.push({
									regionId: id,
									projectId: ENTITY_IDS.project[name],
									origin,
								});
							}
						}
						for (const name of ENTITY_NAMES.author) {
							const origin = region.links.author[name];
							if (origin !== null) {
								linkRows.push({
									regionId: id,
									authorId: ENTITY_IDS.author[name],
									origin,
								});
							}
						}
					}
				}
				if (regionRows.length) await tx.insert(mediaRegions).values(regionRows);
				if (linkRows.length) await tx.insert(regionLinks).values(linkRows);

				const repository = createMediaRepository(() => tx);
				const params: MediaSearchRequest = {
					condition: history.condition,
					order: "asc",
					limit: 100,
					offset: 0,
				};
				try {
					const result = await repository.search(SOURCE_ID, params);
					const ids = result.media.map(({ id }) => id).sort(compareIds);
					observe(CHECKPOINT, { ids, total: result.total });
				} catch (error) {
					observe(CHECKPOINT, { error: String(error) });
				}
				tx.rollback();
			});
		} catch (error) {
			if (!(error instanceof TransactionRollbackError)) throw error;
		}
	},
	check: (_history, trace, expected) => {
		const target = expected[0];
		const failure = differs(target.checkpoint, LAW_ID, trace[0], target);
		return failure ?? pass;
	},
	calibrations: [
		{
			name: "missing a redirected tag match on an eligible region is caught",
			law: LAW_ID,
			history: {
				fixed:
					"eligible region links match all five relation targets including tag redirect",
			},
			corrupt: (trace) =>
				mutateTraceIds(trace, (ids) => ids.filter((id) => id !== mediaId(0))),
		},
		{
			name: "leaking an ineligible region link is caught",
			law: LAW_ID,
			history: {
				fixed:
					"ineligible regions (full, candidate, excluded, stale, rejected) never match",
			},
			corrupt: (trace) =>
				mutateTraceIds(trace, (ids) => [...ids, mediaId(0)].sort(compareIds)),
		},
		{
			name: "negate failing to exclude an eligible region link is caught",
			law: LAW_ID,
			history: {
				fixed:
					"negate excludes media matched by either direct links or eligible region links",
			},
			corrupt: (trace) =>
				mutateTraceIds(trace, (ids) => [...ids, mediaId(1)].sort(compareIds)),
		},
		{
			name: "tag notIn ignoring redirected names on region links is caught",
			law: LAW_ID,
			history: {
				fixed:
					"tag notIn treats old redirected names as excluded across direct and region links",
			},
			corrupt: (trace) =>
				mutateTraceIds(trace, (ids) => [...ids, mediaId(1)].sort(compareIds)),
		},
		{
			name: "leaking a registered manual region with mismatched sourceModifiedAt is caught",
			law: LAW_ID,
			history: {
				fixed:
					"stale sourceModifiedAt excludes registered manual region while matching sourceModifiedAt is included",
			},
			corrupt: (trace) =>
				mutateTraceIds(trace, (ids) => [...ids, mediaId(0)].sort(compareIds)),
		},
		{
			name: "excluding a registered manual region with matching sourceModifiedAt is caught",
			law: LAW_ID,
			history: {
				fixed:
					"stale sourceModifiedAt excludes registered manual region while matching sourceModifiedAt is included",
			},
			corrupt: (trace) =>
				mutateTraceIds(trace, (ids) => ids.filter((id) => id !== mediaId(1))),
		},
	],
});
