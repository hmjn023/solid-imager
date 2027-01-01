import type {
	Character,
	NewCharacter,
	UpdateCharacter,
} from "../characters/schemas";
import type { Transaction } from "../interfaces/transaction-manager";

export type {
	Character,
	NewCharacter,
	UpdateCharacter,
} from "../characters/schemas";

export type CharacterRepository = {
	findAll(): Promise<Character[]>;
	findById(id: string, tx?: Transaction): Promise<Character | null>;
	findByName(name: string, tx?: Transaction): Promise<Character | null>;
	findByNames(names: string[], tx?: Transaction): Promise<Character[]>;
	create(character: NewCharacter, tx?: Transaction): Promise<Character>;
	update(
		id: string,
		character: UpdateCharacter,
		tx?: Transaction,
	): Promise<Character>;
	delete(id: string, tx?: Transaction): Promise<void>;
	findByMediaId(mediaId: string, tx?: Transaction): Promise<Character[]>;
	getMediaCharacters(
		mediaId: string,
		tx?: Transaction,
	): Promise<
		(Character & { confidence: number | null; associationSource: string })[]
	>;
	addToMedia(
		mediaId: string,
		characterId: string,
		confidence?: number,
		source?: string,
		tx?: Transaction,
	): Promise<void>;
	removeFromMedia(
		mediaId: string,
		characterId: string,
		tx?: Transaction,
	): Promise<void>;
	addToMediaBulk(
		mediaId: string,
		characters: { id: string; confidence?: number; source?: string }[],
		source?: string,
		tx?: Transaction,
	): Promise<void>;

	/**
	 * Bulk find-or-create: ensures all named characters exist,
	 * links provided IP IDs via characterIps, and returns all characters
	 * (existing + newly created) with their current IPs.
	 */
	findOrCreateBulk(
		characters: Array<{ name: string; ipIds?: string[]; source?: string }>,
		source?: string,
		tx?: Transaction,
	): Promise<Character[]>;

	/**
	 * Bulk merge IP associations for multiple characters.
	 * Preserves existing links and updates source only when provenance rank allows.
	 */
	updateIpsBulk(
		updates: Array<{ id: string; ipIds: string[]; source?: string }>,
		source?: string,
		tx?: Transaction,
	): Promise<void>;
};
