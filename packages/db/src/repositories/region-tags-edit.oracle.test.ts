import { ResourceConflictError } from "@solid-imager/core/errors";
import {
	regionKinds,
	type RegionChange,
	type RegionTarget,
} from "@solid-imager/core/tagging";
import { canonicalTagName } from "@solid-imager/core/tags";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import * as fc from "fast-check";
import { afterAll, beforeAll } from "vitest";
import {
	categories,
	characters,
	collections,
	ips,
	mediaRegions,
	mediaSources,
	mediaTags,
	medias,
	projects,
	regionLinks,
	tagDictionaryTags,
	tagNameRedirects,
	tags,
	users,
} from "../schema";
import { createTestDatabase } from "../tests/test-database";
import { changeRegion, listRegions, type RegionSource } from "./regions";

const SOURCE_ID = "11111111-1111-4111-8111-000000000010";
const USER_ID = "11111111-1111-4111-8111-000000000011";
const MEDIA_ID = "22222222-2222-4222-8222-000000000010";
const PHANTOM_TAG_ID = "33333333-3333-4333-8333-999999999999";

const NON_TAG_KINDS = [
	"character",
	"ip",
	"category",
	"project",
	"collection",
] as const;
type NonTagKind = (typeof NON_TAG_KINDS)[number];

const TARGET_FIXTURES: Record<NonTagKind, { id: string; name: string }> = {
	character: {
		id: "44444444-4444-4444-8444-000000000001",
		name: "alice",
	},
	ip: {
		id: "44444444-4444-4444-8444-000000000002",
		name: "wonderland",
	},
	category: {
		id: "44444444-4444-4444-8444-000000000003",
		name: "portrait",
	},
	project: {
		id: "44444444-4444-4444-8444-000000000004",
		name: "spring_set",
	},
	collection: {
		id: "44444444-4444-4444-8444-000000000005",
		name: "favorites",
	},
};

const SEEDED_BOX = { x: 0.125, y: 0.125, width: 0.5, height: 0.5 };
const BOX_CHOICES = [
	{ x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
	{ x: 0, y: 0, width: 0.25, height: 0.75 },
	{ x: 0.5, y: 0.125, width: 0.375, height: 0.625 },
] as const;

const TAG_ENTRY_BY_NAME = {
	alpha: { name: "alpha", fromDictionary: false },
	beta: { name: "beta", fromDictionary: false },
	gamma: { name: "gamma", fromDictionary: false },
	fresh_tag: { name: "fresh_tag", fromDictionary: false },
	old_alias: { name: "old_alias", fromDictionary: false },
	redirect_target: { name: "redirect_target", fromDictionary: false },
	blue_eyes: { name: "blue_eyes", fromDictionary: true },
	dict_tag: { name: "dict_tag", fromDictionary: true },
} as const;
type TagEntryKey = keyof typeof TAG_ENTRY_BY_NAME;
const TAG_ENTRY_KEYS: TagEntryKey[] = [
	"alpha",
	"beta",
	"gamma",
	"fresh_tag",
	"old_alias",
	"redirect_target",
	"blue_eyes",
	"dict_tag",
];

const REDIRECT_MAP: Record<string, string> = {
	old_alias: "redirect_target",
};

const DICTIONARY_TAGS = ["blue_eyes", "dict_tag"] as const;
const SEEDED_TAGS = ["alpha", "beta", "gamma", "redirect_target", "blue eyes"];
const AI_TAG_CONFIDENCE = 0.75;
const AI_MEDIA_TAG_CONFIDENCE = 0.5;

type TagEntry = { name: string; fromDictionary: boolean };

type Step =
	| {
			action: "tags";
			staleRevision: boolean;
			staleExpected: boolean;
			entries: TagEntryKey[];
	  }
	| {
			action: "metadata";
			staleRevision: boolean;
			metadata: {
				label: string;
				description: string;
				favorite: boolean;
				rating: number;
			};
	  }
	| {
			action: "link";
			staleRevision: boolean;
			kind: NonTagKind;
			remove: boolean;
	  }
	| {
			action: "view";
			staleRevision: boolean;
	  }
	| {
			action: "edit";
			staleRevision: boolean;
			boxIndex: number;
			reason: string;
	  }
	| {
			action: "promote";
			staleRevision: boolean;
	  };

type History = {
	steps: Step[];
};

const stepArbitrary: fc.Arbitrary<Step> = fc.oneof(
	fc.record({
		action: fc.constant("tags" as const),
		staleRevision: fc.boolean(),
		staleExpected: fc.boolean(),
		entries: fc.subarray(TAG_ENTRY_KEYS),
	}),
	fc.record({
		action: fc.constant("metadata" as const),
		staleRevision: fc.boolean(),
		metadata: fc.record({
			label: fc.constantFrom("", "headshot", "closeup", "wrong"),
			description: fc.constantFrom("", "note a", "note b", "should fail"),
			favorite: fc.boolean(),
			rating: fc.integer({ min: 0, max: 5 }),
		}),
	}),
	fc.record({
		action: fc.constant("link" as const),
		staleRevision: fc.boolean(),
		kind: fc.constantFrom(...NON_TAG_KINDS),
		remove: fc.boolean(),
	}),
	fc.record({
		action: fc.constant("view" as const),
		staleRevision: fc.boolean(),
	}),
	fc.record({
		action: fc.constant("edit" as const),
		staleRevision: fc.boolean(),
		boxIndex: fc.integer({ min: 0, max: BOX_CHOICES.length - 1 }),
		reason: fc.constantFrom("reframe", "tighten", "stale"),
	}),
	fc.record({
		action: fc.constant("promote" as const),
		staleRevision: fc.boolean(),
	}),
);

const historyArbitrary: fc.Arbitrary<History> = fc.record({
	steps: fc.array(stepArbitrary, { minLength: 4, maxLength: 8 }),
});

type Outcome = "ok" | "stale_revision" | "tag_conflict";

type ModelLink = {
	kind: RegionTarget["kind"];
	name: string;
	origin: "ai" | "manual" | "rejected";
	confidence: number | null;
};

type ModelMediaTag = {
	source: "AI" | "manual";
	confidence: number | null;
};

type ModelState = {
	revision: number;
	label: string;
	description: string;
	favorite: boolean;
	rating: number;
	hasViewedAt: boolean;
	box: { x: number; y: number; width: number; height: number };
	manualReason: string | null;
	knownTags: Set<string>;
	links: Map<string, ModelLink>;
	mediaTags: Map<string, ModelMediaTag>;
};

type ObservedLink = {
	kind: RegionTarget["kind"];
	name: string;
	origin: "ai" | "manual";
	confidence: number | null;
};

type ObservedMediaTag = {
	name: string;
	source: string;
	confidence: number | null;
};

type StepObservation = {
	outcome: Outcome;
	revision: number;
	label: string;
	description: string;
	favorite: boolean;
	rating: number;
	hasViewedAt: boolean;
	box: { x: number; y: number; width: number; height: number };
	manualReason: string | null;
	links: ObservedLink[];
	rejectedTags: string[];
	mediaTags: ObservedMediaTag[];
};

function linkKey(kind: RegionTarget["kind"], name: string) {
	return `${kind}:${name}`;
}

function compareText(left: string, right: string) {
	return left < right ? -1 : left > right ? 1 : 0;
}

function sortObservedLinks<
	T extends { kind: RegionTarget["kind"]; name: string },
>(links: T[]): T[] {
	return [...links].sort(
		(left, right) =>
			regionKinds.indexOf(left.kind) - regionKinds.indexOf(right.kind) ||
			compareText(left.name, right.name),
	);
}

function sortMediaTags(items: ObservedMediaTag[]) {
	return [...items].sort((left, right) => compareText(left.name, right.name));
}

function initialModelState(): ModelState {
	const links = new Map<string, ModelLink>();
	links.set(linkKey("tag", "alpha"), {
		kind: "tag",
		name: "alpha",
		origin: "ai",
		confidence: AI_TAG_CONFIDENCE,
	});
	links.set(linkKey("tag", "beta"), {
		kind: "tag",
		name: "beta",
		origin: "manual",
		confidence: null,
	});

	const mediaTagMap = new Map<string, ModelMediaTag>();
	mediaTagMap.set("alpha", {
		source: "AI",
		confidence: AI_MEDIA_TAG_CONFIDENCE,
	});
	mediaTagMap.set("beta", { source: "manual", confidence: null });

	return {
		revision: 1,
		label: "",
		description: "",
		favorite: false,
		rating: 0,
		hasViewedAt: false,
		box: { ...SEEDED_BOX },
		manualReason: "seed",
		knownTags: new Set(SEEDED_TAGS),
		links,
		mediaTags: mediaTagMap,
	};
}

function resolveTagEntries(keys: TagEntryKey[]): TagEntry[] {
	return keys.map((key) => TAG_ENTRY_BY_NAME[key]);
}

function resolveModelTagNames(knownTags: Set<string>, keys: TagEntryKey[]) {
	const entries = resolveTagEntries(keys);
	if (entries.length === 0) return new Set<string>();
	const requested = [...new Set(entries.map(({ name }) => name))];
	const selected = new Set(
		entries
			.filter(({ fromDictionary }) => fromDictionary)
			.map(({ name }) => name),
	);
	const dictionarySet = new Set<string>(DICTIONARY_TAGS);
	for (const name of selected) {
		if (!dictionarySet.has(name)) {
			throw new ResourceConflictError("Dictionary tag missing in model");
		}
	}
	const equivalents = new Map<string, string | null>();
	for (const name of selected) {
		if (knownTags.has(name) || name in REDIRECT_MAP) continue;
		for (const existing of knownTags) {
			if (canonicalTagName(existing) === name) {
				equivalents.set(name, equivalents.has(name) ? null : existing);
			}
		}
	}
	return new Set(
		requested.map(
			(name) => REDIRECT_MAP[name] ?? equivalents.get(name) ?? name,
		),
	);
}

function snapshotModel(state: ModelState, outcome: Outcome): StepObservation {
	const activeLinks: ObservedLink[] = [];
	const rejectedTags: string[] = [];
	for (const link of state.links.values()) {
		if (link.origin === "rejected") {
			if (link.kind === "tag") rejectedTags.push(link.name);
		} else {
			activeLinks.push({
				kind: link.kind,
				name: link.name,
				origin: link.origin,
				confidence: link.confidence,
			});
		}
	}
	const mediaTagList: ObservedMediaTag[] = [...state.mediaTags.entries()].map(
		([name, tag]) => ({
			name,
			source: tag.source,
			confidence: tag.confidence,
		}),
	);
	return {
		outcome,
		revision: state.revision,
		label: state.label,
		description: state.description,
		favorite: state.favorite,
		rating: state.rating,
		hasViewedAt: state.hasViewedAt,
		box: state.box,
		manualReason: state.manualReason,
		links: sortObservedLinks(activeLinks),
		rejectedTags: [...rejectedTags].sort(compareText),
		mediaTags: sortMediaTags(mediaTagList),
	};
}

function model(history: History) {
	const state = initialModelState();
	return history.steps.map((step, index) => {
		let outcome: Outcome = "ok";
		if (step.staleRevision) {
			outcome = "stale_revision";
		} else {
			switch (step.action) {
				case "tags": {
					if (step.staleExpected) {
						outcome = "tag_conflict";
						break;
					}
					const resolved = resolveModelTagNames(state.knownTags, step.entries);
					const currentTagNames = new Set<string>();
					for (const link of state.links.values()) {
						if (link.kind === "tag" && link.origin !== "rejected") {
							currentTagNames.add(link.name);
						}
					}
					for (const name of currentTagNames) {
						if (!resolved.has(name)) {
							state.links.set(linkKey("tag", name), {
								kind: "tag",
								name,
								origin: "rejected",
								confidence: null,
							});
						}
					}
					for (const name of resolved) {
						if (!currentTagNames.has(name)) {
							state.knownTags.add(name);
							state.links.set(linkKey("tag", name), {
								kind: "tag",
								name,
								origin: "manual",
								confidence: null,
							});
						}
					}
					state.revision += 1;
					break;
				}
				case "metadata":
					state.label = step.metadata.label;
					state.description = step.metadata.description;
					state.favorite = step.metadata.favorite;
					state.rating = step.metadata.rating;
					state.revision += 1;
					break;
				case "link": {
					const target = TARGET_FIXTURES[step.kind];
					state.links.set(linkKey(step.kind, target.name), {
						kind: step.kind,
						name: target.name,
						origin: step.remove ? "rejected" : "manual",
						confidence: null,
					});
					state.revision += 1;
					break;
				}
				case "view":
					state.hasViewedAt = true;
					break;
				case "edit":
					state.box = { ...BOX_CHOICES[step.boxIndex] };
					state.manualReason = step.reason;
					for (const [key, link] of state.links) {
						if (link.origin === "ai") state.links.delete(key);
					}
					state.revision += 1;
					break;
				case "promote":
					for (const link of state.links.values()) {
						if (link.kind !== "tag" || link.origin === "rejected") continue;
						const existing = state.mediaTags.get(link.name);
						if (!existing || existing.source === "AI") {
							state.mediaTags.set(link.name, {
								source: "manual",
								confidence: null,
							});
						}
					}
					state.revision += 1;
					break;
			}
		}
		return {
			checkpoint: `step-${index}-${step.action}`,
			value: snapshotModel(state, outcome),
		};
	});
}

function staleRevisionValue(current: number) {
	return current > 1 ? current - 1 : current + 1;
}

const FIXED_STALE_REVISION: History = {
	steps: [
		{
			action: "tags",
			staleRevision: true,
			staleExpected: false,
			entries: ["fresh_tag"],
		},
		{
			action: "metadata",
			staleRevision: true,
			metadata: {
				label: "wrong",
				description: "should fail",
				favorite: true,
				rating: 5,
			},
		},
		{
			action: "link",
			staleRevision: true,
			kind: "character",
			remove: false,
		},
		{
			action: "view",
			staleRevision: true,
		},
		{
			action: "edit",
			staleRevision: true,
			boxIndex: 0,
			reason: "stale",
		},
		{
			action: "promote",
			staleRevision: true,
		},
	],
};

const FIXED_TAG_REJECT_AND_READD: History = {
	steps: [
		{
			action: "tags",
			staleRevision: false,
			staleExpected: false,
			entries: ["alpha", "beta", "fresh_tag", "old_alias", "dict_tag"],
		},
		{
			action: "tags",
			staleRevision: false,
			staleExpected: true,
			entries: [],
		},
		{
			action: "tags",
			staleRevision: false,
			staleExpected: false,
			entries: ["beta", "fresh_tag"],
		},
		{
			action: "tags",
			staleRevision: false,
			staleExpected: false,
			entries: ["alpha", "beta", "fresh_tag"],
		},
	],
};

const FIXED_METADATA_VIEW_EDIT: History = {
	steps: [
		{
			action: "metadata",
			staleRevision: false,
			metadata: {
				label: "headshot",
				description: "note a",
				favorite: true,
				rating: 4,
			},
		},
		{
			action: "view",
			staleRevision: false,
		},
		{
			action: "edit",
			staleRevision: false,
			boxIndex: 1,
			reason: "tighten",
		},
		{
			action: "metadata",
			staleRevision: false,
			metadata: {
				label: "closeup",
				description: "note b",
				favorite: false,
				rating: 2,
			},
		},
	],
};

const FIXED_LINKS_AND_PROMOTE: History = {
	steps: [
		{
			action: "link",
			staleRevision: false,
			kind: "ip",
			remove: false,
		},
		{
			action: "link",
			staleRevision: false,
			kind: "character",
			remove: false,
		},
		{
			action: "link",
			staleRevision: false,
			kind: "project",
			remove: false,
		},
		{
			action: "link",
			staleRevision: false,
			kind: "category",
			remove: false,
		},
		{
			action: "link",
			staleRevision: false,
			kind: "collection",
			remove: false,
		},
		{
			action: "link",
			staleRevision: false,
			kind: "ip",
			remove: true,
		},
		{
			action: "tags",
			staleRevision: false,
			staleExpected: false,
			entries: ["alpha", "gamma"],
		},
		{
			action: "promote",
			staleRevision: false,
		},
	],
};

const FIXED_REDIRECT_AND_CANONICAL: History = {
	steps: [
		{
			action: "tags",
			staleRevision: false,
			staleExpected: false,
			entries: ["alpha", "beta", "old_alias", "blue_eyes"],
		},
		{
			action: "tags",
			staleRevision: false,
			staleExpected: false,
			entries: ["alpha", "redirect_target", "blue_eyes"],
		},
		{
			action: "promote",
			staleRevision: false,
		},
		{
			action: "view",
			staleRevision: false,
		},
	],
};

let fixture: Awaited<ReturnType<typeof createTestDatabase>>;
let source: RegionSource;

beforeAll(async () => {
	fixture = await createTestDatabase();
	const db = fixture.database;
	await db.insert(mediaSources).values({
		id: SOURCE_ID,
		name: "region-oracle-source",
		type: "local",
		connectionInfo: { path: "/region-oracle" },
	});
	await db.insert(users).values({
		id: USER_ID,
		name: "region-oracle-user",
		email: "region-oracle@example.com",
		password: "not-a-real-password",
	});
	const [media] = await db
		.insert(medias)
		.values({
			id: MEDIA_ID,
			mediaSourceId: SOURCE_ID,
			filePath: "sample.png",
			fileName: "sample.png",
			mediaType: "image",
			width: 100,
			height: 100,
		})
		.returning();
	const [{ exactModifiedAt }] = await db
		.select({ exactModifiedAt: sql<string>`${medias.modifiedAt}::text` })
		.from(medias)
		.where(eq(medias.id, MEDIA_ID));
	source = {
		mediaId: media.id,
		mediaSourceId: media.mediaSourceId,
		filePath: media.filePath,
		modifiedAt: media.modifiedAt,
		exactModifiedAt,
		width: media.width,
		height: media.height,
		revision: "rev-oracle-v1",
	};
	await db.insert(characters).values(TARGET_FIXTURES.character);
	await db.insert(ips).values(TARGET_FIXTURES.ip);
	await db.insert(categories).values(TARGET_FIXTURES.category);
	await db.insert(projects).values(TARGET_FIXTURES.project);
	await db
		.insert(collections)
		.values({ ...TARGET_FIXTURES.collection, userId: USER_ID });
}, 60_000);

afterAll(async () => {
	await fixture?.client.close();
});

async function resetRunState() {
	const db = fixture.database;
	await db.delete(mediaTags);
	await db.delete(regionLinks);
	await db.delete(mediaRegions);
	await db.delete(tagNameRedirects);
	await db.delete(tagDictionaryTags);
	await db.delete(tags);

	const insertedTags = await db
		.insert(tags)
		.values(SEEDED_TAGS.map((name) => ({ name })))
		.returning({ id: tags.id, name: tags.name });
	const tagIds = new Map(insertedTags.map((row) => [row.name, row.id]));
	const requireTagId = (name: string) => {
		const id = tagIds.get(name);
		if (!id) throw new Error(`Missing seeded tag: ${name}`);
		return id;
	};

	await db.insert(tagNameRedirects).values({
		name: "old_alias",
		tagId: requireTagId("redirect_target"),
	});
	await db.insert(tagDictionaryTags).values(
		DICTIONARY_TAGS.map((name) => ({
			name,
			category: 0 as const,
			postCount: 10,
			japanese: null,
			aliases: [],
			searchText: name,
		})),
	);

	const created = await changeRegion(db, source, {
		action: "add",
		mediaId: MEDIA_ID,
		box: SEEDED_BOX,
		reason: "seed",
	});
	const region = created[0];
	if (!region) throw new Error("Expected seeded region");

	await db.insert(regionLinks).values([
		{
			regionId: region.id,
			tagId: requireTagId("alpha"),
			origin: "ai",
			confidence: AI_TAG_CONFIDENCE,
		},
		{
			regionId: region.id,
			tagId: requireTagId("beta"),
			origin: "manual",
			confidence: null,
		},
	]);
	await db.insert(mediaTags).values([
		{
			mediaId: MEDIA_ID,
			tagId: requireTagId("alpha"),
			tagType: "positive",
			source: "AI",
			confidence: AI_MEDIA_TAG_CONFIDENCE,
		},
		{
			mediaId: MEDIA_ID,
			tagId: requireTagId("beta"),
			tagType: "positive",
			source: "manual",
			confidence: null,
		},
	]);

	return region.id;
}

async function observeRegion(
	regionId: string,
	outcome: Outcome,
): Promise<StepObservation> {
	const db = fixture.database;
	const regions = await listRegions(db, source);
	const region = regions.find((row) => row.id === regionId);
	if (!region) throw new Error(`Missing region: ${regionId}`);

	const rejectedRows = await db
		.select({ name: tags.name })
		.from(regionLinks)
		.innerJoin(tags, eq(tags.id, regionLinks.tagId))
		.where(
			sql`${regionLinks.regionId} = ${regionId} AND ${regionLinks.origin} = 'rejected'`,
		);

	const mediaTagRows = await db
		.select({
			name: tags.name,
			source: mediaTags.source,
			confidence: mediaTags.confidence,
		})
		.from(mediaTags)
		.innerJoin(tags, eq(tags.id, mediaTags.tagId))
		.where(eq(mediaTags.mediaId, MEDIA_ID));

	return {
		outcome,
		revision: region.revision,
		label: region.label,
		description: region.description,
		favorite: region.favorite,
		rating: region.rating,
		hasViewedAt: region.viewedAt !== null,
		box: region.box,
		manualReason: region.manualReason,
		links: sortObservedLinks(
			region.links.map(({ kind, name, origin, confidence }) => ({
				kind,
				name,
				origin,
				confidence,
			})),
		),
		rejectedTags: rejectedRows.map((row) => row.name).sort(compareText),
		mediaTags: sortMediaTags(mediaTagRows),
	};
}

function buildChange(
	step: Step,
	regionId: string,
	revision: number,
	activeTags: { id: string; name: string }[],
): RegionChange {
	const targetRevision = step.staleRevision
		? staleRevisionValue(revision)
		: revision;
	switch (step.action) {
		case "tags": {
			const expected = step.staleExpected
				? activeTags.length > 0
					? activeTags.slice(1)
					: [{ id: PHANTOM_TAG_ID, name: "phantom_tag" }]
				: activeTags;
			return {
				action: "tags",
				mediaId: MEDIA_ID,
				id: regionId,
				revision: targetRevision,
				expected,
				entries: resolveTagEntries(step.entries),
			};
		}
		case "metadata":
			return {
				action: "metadata",
				mediaId: MEDIA_ID,
				id: regionId,
				revision: targetRevision,
				metadata: step.metadata,
			};
		case "link":
			return {
				action: "link",
				mediaId: MEDIA_ID,
				id: regionId,
				revision: targetRevision,
				kind: step.kind,
				targetId: TARGET_FIXTURES[step.kind].id,
				remove: step.remove,
			};
		case "view":
			return {
				action: "view",
				mediaId: MEDIA_ID,
				id: regionId,
				revision: targetRevision,
			};
		case "edit":
			return {
				action: "edit",
				mediaId: MEDIA_ID,
				id: regionId,
				revision: targetRevision,
				box: BOX_CHOICES[step.boxIndex],
				reason: step.reason,
			};
		case "promote":
			return {
				action: "promote",
				mediaId: MEDIA_ID,
				id: regionId,
				revision: targetRevision,
			};
	}
}

function isStepObservation(value: unknown): value is StepObservation {
	return (
		typeof value === "object" &&
		value !== null &&
		"revision" in value &&
		"links" in value &&
		"mediaTags" in value
	);
}

const LAW_ID = "region-tags-edit-state-machine";

oracleProperty({
	id: LAW_ID,
	law: {
		statement:
			"Region mutations enforce optimistic revision locking and tag expected-set conflict checks without mutating stored state on failure. Bulk positive tag editing resolves redirects and canonical dictionary entries, retains unchanged AI tags with original confidence, marks removed tags as rejected without exposing them in listRegions, and flips re-added rejected tags back to manual with null confidence. Metadata, link, edit, and promote advance revision while view updates viewedAt without advancing revision. Edit removes AI links while preserving manual and rejected links, and promote upgrades only active tag links into positive manual media tags.",
		authority: "PR #977, changeRegion/listRegions, and resolveTagNames",
		limits:
			"Single registered manual region on PGlite with sequential commands; concurrent transactions, image file re-verification, and vector invalidation rows are outside this law.",
	},
	owns: ["src/repositories/regions.ts"],
	histories: {
		arbitrary: historyArbitrary,
		runs: 12,
		fixedSeeds: [977],
		fixed: [
			{ name: "stale-revision", history: FIXED_STALE_REVISION },
			{ name: "tag-reject-and-readd", history: FIXED_TAG_REJECT_AND_READD },
			{ name: "metadata-view-edit", history: FIXED_METADATA_VIEW_EDIT },
			{ name: "links-and-promote", history: FIXED_LINKS_AND_PROMOTE },
			{
				name: "redirect-and-canonical-dict",
				history: FIXED_REDIRECT_AND_CANONICAL,
			},
		],
	},
	model,
	driver: async (history, observe) => {
		const regionId = await resetRunState();
		for (const [index, step] of history.steps.entries()) {
			const beforeList = await listRegions(fixture.database, source);
			const before = beforeList.find((row) => row.id === regionId);
			if (!before) throw new Error(`Missing region before step ${index}`);
			const activeTags = before.links
				.filter((link) => link.kind === "tag")
				.map(({ id, name }) => ({ id, name }));
			const input = buildChange(step, regionId, before.revision, activeTags);
			let outcome: Outcome = "ok";
			try {
				await changeRegion(fixture.database, source, input);
			} catch (error) {
				if (error instanceof ResourceConflictError) {
					outcome = "tag_conflict";
				} else if (error instanceof Error && error.message === "Stale region") {
					outcome = "stale_revision";
				} else {
					throw error;
				}
			}
			observe(
				`step-${index}-${step.action}`,
				await observeRegion(regionId, outcome),
			);
		}
	},
	check: (_history, trace, expected) => {
		for (const [index, step] of expected.entries()) {
			const failure = differs(step.checkpoint, LAW_ID, trace[index], step);
			if (failure) return failure;
		}
		return pass;
	},
	calibrations: [
		{
			name: "view increments revision",
			law: LAW_ID,
			history: { fixed: "metadata-view-edit" },
			corrupt: (trace) =>
				trace.map((entry) =>
					entry.checkpoint === "step-1-view" && isStepObservation(entry.value)
						? {
								...entry,
								value: { ...entry.value, revision: entry.value.revision + 1 },
							}
						: entry,
				),
		},
		{
			name: "rejected link leaked by listRegions",
			law: LAW_ID,
			history: { fixed: "tag-reject-and-readd" },
			corrupt: (trace) =>
				trace.map((entry) =>
					entry.checkpoint === "step-2-tags" && isStepObservation(entry.value)
						? {
								...entry,
								value: {
									...entry.value,
									links: [
										...entry.value.links,
										{
											kind: "tag" as const,
											name: "alpha",
											origin: "manual" as const,
											confidence: null,
										},
									],
								},
							}
						: entry,
				),
		},
		{
			name: "stale revision silently accepted",
			law: LAW_ID,
			history: { fixed: "stale-revision" },
			corrupt: (trace) =>
				trace.map((entry) =>
					entry.checkpoint === "step-1-metadata" &&
					isStepObservation(entry.value)
						? { ...entry, value: { ...entry.value, outcome: "ok" as const } }
						: entry,
				),
		},
		{
			name: "re-added rejected AI tag retains AI origin",
			law: LAW_ID,
			history: { fixed: "tag-reject-and-readd" },
			corrupt: (trace) =>
				trace.map((entry) =>
					entry.checkpoint === "step-3-tags" && isStepObservation(entry.value)
						? {
								...entry,
								value: {
									...entry.value,
									links: entry.value.links.map((link) =>
										link.kind === "tag" && link.name === "alpha"
											? {
													...link,
													origin: "ai" as const,
													confidence: AI_TAG_CONFIDENCE,
												}
											: link,
									),
								},
							}
						: entry,
				),
		},
		{
			name: "promote leaks rejected tag into mediaTags",
			law: LAW_ID,
			history: { fixed: "links-and-promote" },
			corrupt: (trace) =>
				trace.map((entry) =>
					entry.checkpoint === "step-7-promote" &&
					isStepObservation(entry.value)
						? {
								...entry,
								value: {
									...entry.value,
									mediaTags: sortMediaTags([
										...entry.value.mediaTags,
										{
											name: "rejected_ghost",
											source: "manual",
											confidence: null,
										},
									]),
								},
							}
						: entry,
				),
		},
	],
});
