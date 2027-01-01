import type { Transaction } from "../interfaces/transaction-manager";
import type { MediaTag } from "../media/schemas";
import type { NewTag, TagResponse, UpdateTag } from "../tags/schemas";

// Re-export types for usage in implementations
export type { NewTag, UpdateTag } from "../tags/schemas";

// TagResponse maps to the Tag entity in this context
export type Tag = TagResponse;

export type TagRepository = {
	findAll(): Promise<Tag[]>;
	findById(id: string): Promise<Tag | null>;
	findByName(name: string): Promise<Tag | null>;
	create(tag: NewTag, tx?: Transaction): Promise<Tag>;
	update(id: string, tag: UpdateTag, tx?: Transaction): Promise<Tag>;
	delete(id: string, tx?: Transaction): Promise<void>;

	// Associations
	findByMediaId(mediaId: string, tx?: Transaction): Promise<MediaTag[]>;
	addAiTagsMany?(
		items: {
			mediaId: string;
			tags: Parameters<TagRepository["addTagsToMedia"]>[1];
		}[],
		tx: Transaction,
	): Promise<void>;
	addTagsToMedia(
		mediaId: string,
		tags: {
			name: string;
			type: "positive" | "negative";
			confidence?: number;
			attribute?: string;
			source?: string;
		}[],
		source?: string,
		tx?: Transaction,
	): Promise<void>;
};
