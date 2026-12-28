import { bindJsonb } from "../jsonb";
import {
	generationPresetData,
	type GenerationPresetData,
	type GenerationPresetRepository,
} from "@solid-imager/core/generation-presets";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { characters, generationPresets as presets, medias } from "../schema";
import type { DrizzleExecutor } from "../types";

function columns({
	name,
	kind,
	characterId,
	...settings
}: GenerationPresetData) {
	return {
		name,
		kind,
		characterId: characterId ?? null,
		settings: bindJsonb(settings),
	};
}

export function createGenerationPresetRepository(
	getExecutor: () => DrizzleExecutor,
): GenerationPresetRepository {
	async function hydrate(rows: (typeof presets.$inferSelect)[]) {
		const items = rows.map(({ id, name, kind, characterId, settings }) => {
			if (!settings || typeof settings !== "object" || Array.isArray(settings))
				throw new Error("Invalid generation preset settings");
			const data = generationPresetData.assert({
				...settings,
				name,
				kind,
				...(characterId ? { characterId } : {}),
			});
			return { id, ...data };
		});
		const mediaIds = new Set<string>();
		const characterIds = new Set<string>();
		for (const item of items) {
			if (item.characterId) characterIds.add(item.characterId);
			if (item.thumbnail) mediaIds.add(item.thumbnail.mediaId);
			for (const ref of item.references) mediaIds.add(ref.mediaId);
		}
		const db = getExecutor();
		const foundMedia = mediaIds.size
			? await db
					.select({ id: medias.id, source: medias.mediaSourceId })
					.from(medias)
					.where(
						and(
							inArray(medias.id, [...mediaIds]),
							ne(medias.status, "deleted"),
						),
					)
			: [];
		const foundCharacters = characterIds.size
			? await db
					.select({ id: characters.id })
					.from(characters)
					.where(inArray(characters.id, [...characterIds]))
			: [];
		const sources = new Map(foundMedia.map((row) => [row.id, row.source]));
		const existing = new Set(foundCharacters.map((row) => row.id));
		return items.map((item) => {
			const refs = item.thumbnail
				? [item.thumbnail, ...item.references]
				: item.references;
			const distinct = new Map(
				refs.map((ref) => [ref.sourceId + "/" + ref.mediaId, ref]),
			);
			return {
				...item,
				missingCharacter: !!item.characterId && !existing.has(item.characterId),
				missingReferences: [...distinct.values()].filter(
					(ref) =>
						sources.get(ref.mediaId.toLowerCase()) !==
						ref.sourceId.toLowerCase(),
				),
			};
		});
	}
	return {
		async list({ kind, name, characterId }) {
			const rows = await getExecutor()
				.select()
				.from(presets)
				.where(
					and(
						kind ? eq(presets.kind, kind) : undefined,
						characterId ? eq(presets.characterId, characterId) : undefined,
						name
							? sql`strpos(lower(${presets.name}),lower(${name})) > 0`
							: undefined,
					),
				)
				.orderBy(asc(presets.name), asc(presets.id));
			return hydrate(rows);
		},
		async get(id) {
			const rows = await getExecutor()
				.select()
				.from(presets)
				.where(eq(presets.id, id));
			return (await hydrate(rows))[0] ?? null;
		},
		async create(data) {
			const rows = await getExecutor()
				.insert(presets)
				.values(columns(data))
				.returning();
			return (await hydrate(rows))[0];
		},
		async update(id, data) {
			const rows = await getExecutor()
				.update(presets)
				.set(columns(data))
				.where(eq(presets.id, id))
				.returning();
			return (await hydrate(rows))[0] ?? null;
		},
		async delete(id) {
			const rows = await getExecutor()
				.delete(presets)
				.where(eq(presets.id, id))
				.returning({ id: presets.id });
			return rows.length > 0;
		},
	};
}
