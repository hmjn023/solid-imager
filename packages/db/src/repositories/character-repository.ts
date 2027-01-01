import type {
	Character,
	NewCharacter,
	UpdateCharacter,
	CharacterRepository,
} from "@solid-imager/core/characters";
import {
	ResourceConflictError,
	ResourceNotFoundError,
	UnexpectedError,
} from "@solid-imager/core/errors";
import {
	DEFAULT_PROVENANCE,
	dedupeByProvenance,
	normalizeProvenance,
	shouldOverwriteProvenance,
} from "@solid-imager/core/shared";
import { and, eq, type InferSelectModel, inArray, sql } from "drizzle-orm";
import { characterIps, characters, ips, mediaCharacters } from "../schema";
import type { DrizzleExecutor } from "../types";
import { provenanceOverwriteSql } from "./provenance";

export function createCharacterRepository(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
): CharacterRepository {
	return {
		async findAll(): Promise<Character[]> {
			try {
				const results = await getExecutor().query.characters.findMany({
					with: {
						ips: true,
					},
				});
				return results;
			} catch (error) {
				throw new UnexpectedError("Failed to select characters", error);
			}
		},

		async findById(id: string, tx?: unknown): Promise<Character | null> {
			try {
				const result = await getExecutor(tx).query.characters.findFirst({
					where: { id },
					with: {
						ips: true,
					},
				});
				return result ?? null;
			} catch (error) {
				throw new UnexpectedError(
					`Failed to select character by ID: ${id}`,
					error,
				);
			}
		},

		async findByName(name: string, tx?: unknown): Promise<Character | null> {
			try {
				const result = await getExecutor(tx).query.characters.findFirst({
					where: { name },
					with: {
						ips: true,
					},
				});
				return result ?? null;
			} catch (error) {
				throw new UnexpectedError(
					`Failed to select character by name: ${name}`,
					error,
				);
			}
		},

		async findByNames(names: string[], tx?: unknown): Promise<Character[]> {
			if (names.length === 0) {
				return [];
			}
			try {
				const results = await getExecutor(tx).query.characters.findMany({
					where: { name: { in: names } },
					with: {
						ips: true,
					},
				});
				return results;
			} catch (error) {
				throw new UnexpectedError(
					"Failed to select characters by names",
					error,
				);
			}
		},

		async create(character: NewCharacter, tx?: unknown): Promise<Character> {
			try {
				const client = getExecutor(tx);
				const { ipIds, ...charData } = character;

				const [insertedChar] = await client
					.insert(characters)
					.values({
						...charData,
						description: charData.description ?? "",
					})
					.returning();

				if (ipIds && ipIds.length > 0) {
					const normalizedSource = normalizeProvenance(character.source);
					await client
						.insert(characterIps)
						.values(
							ipIds.map((ipId) => ({
								characterId: insertedChar.id,
								ipId,
								source: normalizedSource,
							})),
						)
						.onConflictDoNothing();
				}

				// Build result from returned row + IP fetch (avoiding re-fetch)
				let ipsResult: Array<typeof ips.$inferSelect> = [];
				if (ipIds && ipIds.length > 0) {
					ipsResult = await client
						.select()
						.from(ips)
						.where(inArray(ips.id, ipIds));
				}

				const mappedIps = ipsResult.map((ip) => ({ id: ip.id, name: ip.name }));
				return { ...insertedChar, ips: mappedIps };
			} catch (error: unknown) {
				if (
					error &&
					typeof error === "object" &&
					"code" in error &&
					(error as { code: string }).code === "23505"
				) {
					throw new ResourceConflictError(
						"Character with this name already exists",
					);
				}
				throw new UnexpectedError("Failed to insert character", error);
			}
		},

		async update(
			id: string,
			character: UpdateCharacter,
			tx?: unknown,
		): Promise<Character> {
			try {
				const operation = async (client: DrizzleExecutor) => {
					const { ipIds, ...charData } = character;

					const updatedData = await _validateAndUpdateCharacter({
						id,
						charData,
						ipIds,
						client,
						tx: tx ?? client,
					});
					await _updateCharacterIps(id, ipIds, character.source, client);

					if (!updatedData) {
						// No character data changed — fetch existing
						const existing = await this.findById(id, tx ?? client);
						if (!existing) {
							throw new ResourceNotFoundError("Character", id);
						}
						return existing;
					}

					// Build result from returned row + IP fetch (avoiding re-fetch)
					let ipsResult: Array<typeof ips.$inferSelect> = [];
					if (ipIds && ipIds.length > 0) {
						ipsResult = await client
							.select()
							.from(ips)
							.where(inArray(ips.id, ipIds));
					} else if (ipIds === undefined) {
						// IPs not specified — fetch existing associations via subquery
						const ipIdsSubquery = client
							.select({ ipId: characterIps.ipId })
							.from(characterIps)
							.where(eq(characterIps.characterId, id));
						const existingIps = await client
							.select()
							.from(ips)
							.where(inArray(ips.id, ipIdsSubquery));
						ipsResult = existingIps;
					}

					const mappedIps = ipsResult.map((ip) => ({
						id: ip.id,
						name: ip.name,
					}));
					return { ...updatedData, ips: mappedIps };
				};

				if (tx) {
					return await operation(getExecutor(tx));
				}
				return await getExecutor().transaction((innerTx) => operation(innerTx));
			} catch (error) {
				if (error instanceof ResourceNotFoundError) {
					throw error;
				}
				if (
					error &&
					typeof error === "object" &&
					"code" in error &&
					(error as { code: string }).code === "23505"
				) {
					throw new ResourceConflictError(
						"Character with this name already exists",
					);
				}
				throw new UnexpectedError(
					`Failed to update character with ID: ${id}`,
					error,
				);
			}
		},

		async updateIpsBulk(
			updates: Array<{ id: string; ipIds: string[]; source?: string }>,
			source?: string,
			tx?: unknown,
		): Promise<void> {
			if (updates.length === 0) {
				return;
			}
			try {
				const client = getExecutor(tx);
				const defaultSource = normalizeProvenance(source);

				const rawIpLinks: Array<{
					characterId: string;
					ipId: string;
					source: string;
				}> = [];
				for (const { id, ipIds, source: itemSource } of updates) {
					const resolvedSource = normalizeProvenance(
						itemSource ?? defaultSource,
					);
					for (const ipId of ipIds) {
						rawIpLinks.push({
							characterId: id,
							ipId,
							source: resolvedSource,
						});
					}
				}

				const allIpLinks = dedupeByProvenance(
					rawIpLinks,
					(link) => `${link.characterId}\0${link.ipId}`,
					(link) => link.source,
				);

				if (allIpLinks.length > 0) {
					await client
						.insert(characterIps)
						.values(allIpLinks)
						.onConflictDoUpdate({
							target: [characterIps.characterId, characterIps.ipId],
							set: {
								source: sql`excluded.source`,
							},
							setWhere: provenanceOverwriteSql(characterIps.source),
						});
				}
			} catch (error) {
				throw new UnexpectedError("Failed to bulk update character IPs", error);
			}
		},

		async delete(id: string, tx?: unknown): Promise<void> {
			try {
				const client = getExecutor(tx);
				const result = await client
					.delete(characters)
					.where(eq(characters.id, id))
					.returning();

				if (result.length === 0) {
					throw new ResourceNotFoundError("Character", id);
				}
			} catch (error) {
				if (error instanceof ResourceNotFoundError) {
					throw error;
				}
				throw new UnexpectedError(
					`Failed to delete character with ID: ${id}`,
					error,
				);
			}
		},

		async findByMediaId(mediaId: string, tx?: unknown): Promise<Character[]> {
			try {
				const client = getExecutor(tx);
				// Use query builder to get relations
				const results = await client.query.mediaCharacters.findMany({
					where: { mediaId },
					with: {
						character: {
							with: {
								ips: true,
							},
						},
					},
				});

				return results.map((r) => r.character);
			} catch (error) {
				throw new UnexpectedError(
					`Failed to find characters for media: ${mediaId}`,
					error,
				);
			}
		},

		async getMediaCharacters(
			mediaId: string,
			tx?: unknown,
		): Promise<
			(Character & { confidence: number | null; associationSource: string })[]
		> {
			try {
				const client = getExecutor(tx);
				const results = await client.query.mediaCharacters.findMany({
					where: { mediaId },
					with: {
						character: {
							with: {
								ips: true,
							},
						},
					},
				});

				return results.map((r) => ({
					...r.character,
					confidence: r.confidence,
					associationSource: r.source,
				}));
			} catch (error) {
				throw new UnexpectedError(
					`Failed to find media characters for media: ${mediaId}`,
					error,
				);
			}
		},

		async addToMedia(
			mediaId: string,
			characterId: string,
			confidence?: number,
			source = DEFAULT_PROVENANCE,
			tx?: unknown,
		): Promise<void> {
			try {
				const client = getExecutor(tx);
				const normalizedSource = normalizeProvenance(source);

				await client
					.insert(mediaCharacters)
					.values({
						mediaId,
						characterId,
						confidence: confidence ?? null,
						source: normalizedSource,
					})
					.onConflictDoUpdate({
						target: [mediaCharacters.mediaId, mediaCharacters.characterId],
						set: {
							confidence: sql`excluded.confidence`,
							source: sql`excluded.source`,
						},
						setWhere: provenanceOverwriteSql(mediaCharacters.source),
					});
			} catch (error: unknown) {
				throw new UnexpectedError(
					`Failed to add character ${characterId} to media ${mediaId}`,
					error,
				);
			}
		},

		async removeFromMedia(
			mediaId: string,
			characterId: string,
			tx?: unknown,
		): Promise<void> {
			try {
				const client = getExecutor(tx);
				await client
					.delete(mediaCharacters)
					.where(
						and(
							eq(mediaCharacters.mediaId, mediaId),
							eq(mediaCharacters.characterId, characterId),
						),
					);
			} catch (error) {
				throw new UnexpectedError(
					`Failed to remove character ${characterId} from media ${mediaId}`,
					error,
				);
			}
		},

		async addToMediaBulk(
			mediaId: string,
			charactersData: { id: string; confidence?: number; source?: string }[],
			source = DEFAULT_PROVENANCE,
			tx?: unknown,
		): Promise<void> {
			const client = getExecutor(tx);
			if (charactersData.length === 0) {
				return;
			}

			const defaultSource = normalizeProvenance(source);
			const rows = dedupeByProvenance(
				charactersData.map((char) => ({
					mediaId,
					characterId: char.id,
					confidence: char.confidence ?? null,
					source: normalizeProvenance(char.source ?? defaultSource),
				})),
				(row) => row.characterId,
				(row) => row.source,
			);

			try {
				await client
					.insert(mediaCharacters)
					.values(rows)
					.onConflictDoUpdate({
						target: [mediaCharacters.mediaId, mediaCharacters.characterId],
						set: {
							confidence: sql`excluded.confidence`,
							source: sql`excluded.source`,
						},
						setWhere: provenanceOverwriteSql(mediaCharacters.source),
					});
			} catch (error) {
				throw new UnexpectedError(
					`Failed to bulk add characters to media ${mediaId}`,
					error,
				);
			}
		},

		async findOrCreateBulk(
			charactersData: Array<{
				name: string;
				ipIds?: string[];
				source?: string;
			}>,
			source?: string,
			tx?: unknown,
		): Promise<Character[]> {
			if (charactersData.length === 0) {
				return [];
			}
			const client = getExecutor(tx);
			const defaultSource = normalizeProvenance(source);

			const initialSources = new Map<string, string>();
			for (const charData of charactersData) {
				const trimmedName = charData.name.trim();
				if (trimmedName.length === 0) continue;
				const charSource = normalizeProvenance(
					charData.source ?? defaultSource,
				);
				const existingSource = initialSources.get(trimmedName);
				if (
					!existingSource ||
					shouldOverwriteProvenance(existingSource, charSource)
				) {
					initialSources.set(trimmedName, charSource);
				}
			}

			const names = [...initialSources.keys()];
			if (names.length === 0) {
				return [];
			}

			// ON CONFLICT DO UPDATE with name=excluded.name returns both new and existing
			// records in one query without clobbering existing master characters.source.
			const insertedRows = await client
				.insert(characters)
				.values(
					names.map((name) => ({
						name,
						source: initialSources.get(name) ?? defaultSource,
						description: "",
					})),
				)
				.onConflictDoUpdate({
					target: [characters.name],
					set: { name: sql`excluded.name` },
				})
				.returning();

			const characterIds = insertedRows.map((r) => r.id);
			const idByName = new Map(insertedRows.map((r) => [r.name, r.id]));

			// Build and upsert IP links before re-fetching characters so returned ips are up to date.
			const rawIpLinks: Array<{
				characterId: string;
				ipId: string;
				source: string;
			}> = [];
			for (const charData of charactersData) {
				const trimmedName = charData.name.trim();
				if (charData.ipIds && charData.ipIds.length > 0) {
					const charId = idByName.get(trimmedName);
					if (charId) {
						const linkSource = normalizeProvenance(
							charData.source ?? defaultSource,
						);
						for (const ipId of charData.ipIds) {
							rawIpLinks.push({
								characterId: charId,
								ipId,
								source: linkSource,
							});
						}
					}
				}
			}

			const ipLinks = dedupeByProvenance(
				rawIpLinks,
				(link) => `${link.characterId}\0${link.ipId}`,
				(link) => link.source,
			);

			if (ipLinks.length > 0) {
				await client
					.insert(characterIps)
					.values(ipLinks)
					.onConflictDoUpdate({
						target: [characterIps.characterId, characterIps.ipId],
						set: {
							source: sql`excluded.source`,
						},
						setWhere: provenanceOverwriteSql(characterIps.source),
					});
			}

			return await client.query.characters.findMany({
				where: { id: { in: characterIds } },
				with: {
					ips: true,
				},
			});
		},
	};
}

async function _validateAndUpdateCharacter(options: {
	id: string;
	charData: Partial<UpdateCharacter>;
	ipIds: string[] | undefined;
	client: DrizzleExecutor;
	tx?: unknown;
}): Promise<InferSelectModel<typeof characters> | null> {
	const { id, charData, ipIds, client } = options;
	if (Object.keys(charData).length > 0 || ipIds !== undefined) {
		if (Object.keys(charData).length === 0) {
			// Only IPs changing — simple existence check
			const [existing] = await client
				.select()
				.from(characters)
				.where(eq(characters.id, id))
				.limit(1);
			if (!existing) {
				throw new ResourceNotFoundError("Character", id);
			}
			return existing;
		}

		if (Object.keys(charData).length > 0) {
			const result = await client
				.update(characters)
				.set({
					...charData,
					updatedAt: new Date(),
				})
				.where(eq(characters.id, id))
				.returning();

			if (result.length === 0) {
				throw new ResourceNotFoundError("Character", id);
			}
			return result[0];
		}
	}
	return null;
}

async function _updateCharacterIps(
	id: string,
	ipIds: string[] | undefined,
	source: string | undefined,
	client: DrizzleExecutor,
): Promise<void> {
	if (ipIds !== undefined) {
		await client.delete(characterIps).where(eq(characterIps.characterId, id));

		if (ipIds.length > 0) {
			await client.insert(characterIps).values(
				ipIds.map((ipId) => ({
					characterId: id,
					ipId,
					source: source || "manual",
				})),
			);
		}
	}
}
