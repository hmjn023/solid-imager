import {
	ResourceConflictError,
	ResourceNotFoundError,
	UnexpectedError,
} from "@solid-imager/core/errors";
import type { MediaTag } from "@solid-imager/core/media";
import type {
	NewTag,
	Tag,
	TagRepository as TagRepositoryDef,
	UpdateTag,
} from "@solid-imager/core/tags";
import { eq, type InferSelectModel, inArray, sql } from "drizzle-orm";
import { mediaTags, tagNameRedirects, tags } from "../schema";
import type { DrizzleExecutor } from "../types";
import { lockTagNames, resolveTagNameRedirects } from "./tag-migration";

type DbTag = InferSelectModel<typeof tags>;
const DeadlockRetryLimit = 3;
const DeadlockRetryBaseDelayMs = 25;

function mapTag(dbTag: DbTag): Tag {
	return {
		id: dbTag.id,
		name: dbTag.name,
		description: dbTag.description,
		attribute: dbTag.attribute,
		color: dbTag.color,
		source: dbTag.source,
		authorId: dbTag.authorId,
		createdAt: dbTag.createdAt,
		updatedAt: dbTag.updatedAt,
	};
}

type MediaTagResult = {
	id: string;
	name: string;
	description: string | null;
	attribute: string | null;
	color: string | null;
	source: string;
	authorId: string | null;
	createdAt: Date;
	updatedAt: Date;
	type: "positive" | "negative";
	confidence: number | null;
};

function mapMediaTag(row: MediaTagResult): MediaTag {
	return {
		id: row.id,
		name: row.name,
		description: row.description,
		attribute: row.attribute,
		color: row.color,
		source: row.source,
		authorId: row.authorId,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		type: row.type,
		confidence: row.confidence,
	};
}

async function assertAvailableTagName(db: DrizzleExecutor, name: string) {
	await lockTagNames(db, true);
	const [redirect] = await db
		.select({ name: tagNameRedirects.name })
		.from(tagNameRedirects)
		.where(eq(tagNameRedirects.name, name));
	if (redirect)
		throw new ResourceConflictError(
			`Tag '${name}' was migrated to another tag`,
		);
}

export async function resolveTagAssignments(
	exec: DrizzleExecutor,
	tagsToInsert: Parameters<TagRepositoryDef["addTagsToMedia"]>[1],
	source: string,
) {
	return (await resolveAssignments(exec, [tagsToInsert], source))[0];
}
type TagList = Parameters<TagRepositoryDef["addTagsToMedia"]>[1];
async function resolveAssignments(
	exec: DrizzleExecutor,
	lists: TagList[],
	source: string,
) {
	const all = lists.flat();
	if (!all.length) return lists.map(() => []);
	await lockTagNames(exec, true);
	const redirects = await resolveTagNameRedirects(
		exec,
		all.map((t) => t.name),
	);
	const resolved = lists.map((tagsToInsert) => {
		const assignments = new Map<string, (typeof tagsToInsert)[number]>();
		for (const tag of tagsToInsert) {
			const name = redirects.get(tag.name)?.name ?? tag.name;
			const key = `${tag.type}:${name}`;
			if (name === tag.name || !assignments.has(key)) {
				assignments.set(key, { ...tag, name });
			}
		}
		return [...assignments.values()];
	});
	const tagAttributes = new Map<string, string | null>();
	for (const list of resolved) {
		// Within an image the last attribute wins. Across images retain the first non-null value, as sequential upserts do.
		for (const [name, attribute] of new Map(
			list.map((tag) => [tag.name, tag.attribute ?? null]),
		))
			tagAttributes.set(name, tagAttributes.get(name) ?? attribute);
	}
	const uniqueTagNames = [...tagAttributes.keys()].sort(compareTagNames);

	await exec
		.insert(tags)
		.values(
			uniqueTagNames.map((name) => ({
				name,
				source,
				attribute: tagAttributes.get(name) ?? null,
			})),
		)
		.onConflictDoUpdate({
			target: tags.name,
			set: {
				attribute: sql`COALESCE(${tags.attribute}, excluded.attribute)`,
			},
		});

	const allTags = await exec
		.select()
		.from(tags)
		.where(inArray(tags.name, uniqueTagNames));

	const allTagsMap = new Map(allTags.map((t) => [t.name, t]));
	return resolved.map((list) =>
		list.map((tagToInsert) => {
			const foundTag = allTagsMap.get(tagToInsert.name);
			if (!foundTag)
				throw new Error(`Tag ${tagToInsert.name} not found after insertion`);
			return {
				tagId: foundTag.id,
				tagType: tagToInsert.type,
				confidence: tagToInsert.confidence ?? null,
			};
		}),
	);
}

async function insertMediaTags(
	exec: DrizzleExecutor,
	items: { mediaId: string; tags: TagList }[],
	source: string,
) {
	const assignments = await resolveAssignments(
		exec,
		items.map((item) => item.tags),
		source,
	);
	const mediaTagsToInsert = assignments
		.flatMap((list, index) =>
			list.map((item) => ({ ...item, mediaId: items[index].mediaId, source })),
		)
		.sort(
			(a, b) =>
				compareTagNames(a.tagId, b.tagId) ||
				compareTagNames(a.mediaId, b.mediaId),
		);
	if (mediaTagsToInsert.length > 0) {
		let sourceUpdateSql = sql`excluded.source`;
		let confidenceUpdateSql = sql`excluded.confidence`;

		if (source === "AI") {
			sourceUpdateSql = sql`CASE WHEN media_tags.source = 'AI' THEN excluded.source ELSE media_tags.source END`;
			confidenceUpdateSql = sql`CASE WHEN media_tags.source = 'AI' THEN excluded.confidence ELSE media_tags.confidence END`;
		} else if (source === "manual") {
			sourceUpdateSql = sql`CASE WHEN media_tags.source IN ('AI', 'manual') THEN excluded.source ELSE media_tags.source END`;
			confidenceUpdateSql = sql`CASE WHEN media_tags.source IN ('AI', 'manual') THEN excluded.confidence ELSE media_tags.confidence END`;
		}

		await exec
			.insert(mediaTags)
			.values(mediaTagsToInsert)
			.onConflictDoUpdate({
				target: [mediaTags.mediaId, mediaTags.tagId, mediaTags.tagType],
				set: {
					confidence: confidenceUpdateSql,
					source: sourceUpdateSql,
				},
			});
	}
}

export function createTagRepository(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
): TagRepositoryDef {
	return {
		async findAll(): Promise<Tag[]> {
			try {
				const results = await getExecutor().select().from(tags);
				return results.map(mapTag);
			} catch (error) {
				throw new UnexpectedError("Failed to select tags", error);
			}
		},

		async findById(id: string): Promise<Tag | null> {
			try {
				const result = await getExecutor()
					.select()
					.from(tags)
					.where(eq(tags.id, id));
				if (result.length === 0) {
					return null;
				}
				return mapTag(result[0]);
			} catch (error) {
				throw new UnexpectedError(`Failed to select tag by ID: ${id}`, error);
			}
		},

		async findByName(name: string): Promise<Tag | null> {
			try {
				const result = await getExecutor()
					.select()
					.from(tags)
					.where(eq(tags.name, name));
				if (result.length === 0) {
					return null;
				}
				return mapTag(result[0]);
			} catch (error) {
				throw new UnexpectedError(
					`Failed to select tag by name: ${name}`,
					error,
				);
			}
		},

		async create(tag: NewTag, tx?: unknown): Promise<Tag> {
			try {
				const execute = async (exec: DrizzleExecutor) => {
					await assertAvailableTagName(exec, tag.name);
					const [result] = await exec.insert(tags).values(tag).returning();
					return mapTag(result);
				};
				return tx
					? await execute(getExecutor(tx))
					: await getExecutor().transaction(execute);
			} catch (error: unknown) {
				if (error instanceof ResourceConflictError) throw error;
				if (
					error &&
					typeof error === "object" &&
					"code" in error &&
					(error as { code: string }).code === "23505"
				) {
					throw new ResourceConflictError(
						`Tag with name '${tag.name}' already exists`,
					);
				}
				throw new UnexpectedError("Failed to insert tag", error);
			}
		},

		async update(id: string, tag: UpdateTag, tx?: unknown): Promise<Tag> {
			try {
				const execute = async (exec: DrizzleExecutor) => {
					if (tag.name !== undefined)
						await assertAvailableTagName(exec, tag.name);
					const [result] = await exec
						.update(tags)
						.set(tag)
						.where(eq(tags.id, id))
						.returning();
					if (!result) throw new ResourceNotFoundError("Tag", id);
					return mapTag(result);
				};
				return tx
					? await execute(getExecutor(tx))
					: await getExecutor().transaction(execute);
			} catch (error) {
				if (
					error instanceof ResourceNotFoundError ||
					error instanceof ResourceConflictError
				) {
					throw error;
				}
				if (
					error &&
					typeof error === "object" &&
					"code" in error &&
					(error as { code: string }).code === "23505"
				) {
					throw new ResourceConflictError(
						`Tag with name '${tag.name}' already exists`,
					);
				}
				throw new UnexpectedError(`Failed to update tag with ID: ${id}`, error);
			}
		},

		async delete(id: string, tx?: unknown): Promise<void> {
			try {
				const result = await getExecutor(tx)
					.delete(tags)
					.where(eq(tags.id, id))
					.returning();

				if (result.length === 0) {
					throw new ResourceNotFoundError("Tag", id);
				}
			} catch (error) {
				if (error instanceof ResourceNotFoundError) {
					throw error;
				}
				throw new UnexpectedError(`Failed to delete tag with ID: ${id}`, error);
			}
		},

		async findByMediaId(mediaId: string, tx?: unknown): Promise<MediaTag[]> {
			try {
				const result = await getExecutor(tx)
					.select({
						id: tags.id,
						name: tags.name,
						description: tags.description,
						attribute: tags.attribute,
						color: tags.color,
						source: mediaTags.source,
						authorId: tags.authorId,
						createdAt: tags.createdAt,
						updatedAt: tags.updatedAt,
						type: mediaTags.tagType,
						confidence: mediaTags.confidence,
					})
					.from(mediaTags)
					.innerJoin(tags, eq(mediaTags.tagId, tags.id))
					.where(eq(mediaTags.mediaId, mediaId));

				return result.map(mapMediaTag);
			} catch (error) {
				throw new UnexpectedError(
					`Failed to retrieve tags for media ID: ${mediaId}`,
					error,
				);
			}
		},

		async addAiTagsMany(items, tx) {
			await insertMediaTags(getExecutor(tx), items, "AI");
		},
		async addTagsToMedia(
			mediaId: string,
			tagsToInsert: {
				name: string;
				type: "positive" | "negative";
				confidence?: number;
				attribute?: string;
			}[],
			source = "manual",
			tx?: unknown,
		): Promise<void> {
			try {
				const execute = async (exec: DrizzleExecutor) => {
					if (tagsToInsert.length === 0) return;
					await insertMediaTags(
						exec,
						[{ mediaId, tags: tagsToInsert }],
						source,
					);
				};

				if (tx) {
					await execute(getExecutor(tx));
				} else {
					await retryDeadlockedTransaction(() =>
						getExecutor().transaction((innerTx) => execute(innerTx)),
					);
				}
			} catch (error) {
				if (
					error &&
					typeof error === "object" &&
					"code" in error &&
					(error as { code: string }).code === "23505"
				) {
					throw new ResourceConflictError(
						"One or more media tags already exist",
					);
				}
				throw new UnexpectedError(
					`Failed to insert media tags for media ID: ${mediaId}`,
					error,
				);
			}
		},
	};
}

function compareTagNames(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

async function retryDeadlockedTransaction(
	run: () => Promise<void>,
): Promise<void> {
	for (let attempt = 1; attempt <= DeadlockRetryLimit; attempt++) {
		try {
			await run();
			return;
		} catch (error) {
			if (!isPostgresDeadlock(error) || attempt === DeadlockRetryLimit) {
				throw error;
			}
			await new Promise((resolve) => {
				setTimeout(resolve, DeadlockRetryBaseDelayMs * attempt);
			});
		}
	}
}

function isPostgresDeadlock(error: unknown): boolean {
	const pending: unknown[] = [error];
	const visited = new Set<object>();

	while (pending.length > 0) {
		const current = pending.pop();
		if (!current || typeof current !== "object" || visited.has(current)) {
			continue;
		}
		visited.add(current);

		if (
			("code" in current && current.code === "40P01") ||
			("message" in current &&
				typeof current.message === "string" &&
				current.message.includes("deadlock detected"))
		) {
			return true;
		}

		if ("cause" in current) {
			pending.push(current.cause);
		}
		if ("originalError" in current) {
			pending.push(current.originalError);
		}
	}

	return false;
}
