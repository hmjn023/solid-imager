import type {
	NewTag,
	TagListInput,
	TagRepository,
	UpdateTag,
} from "@solid-imager/core/tags";
import type { ITagService } from "../ports/tag-service";

export function createTagService(repo: TagRepository): ITagService {
	return {
		getAllTags: () => repo.findAll(),
		listTags: async (input?: TagListInput) => {
			const tags = await repo.findAll();
			const query = input?.query?.trim().toLowerCase() ?? "";
			const hasPagination =
				input?.limit !== undefined || input?.offset !== undefined;
			if (!query && !hasPagination) {
				return tags;
			}
			const filtered = query
				? tags.filter((tag) => tag.name.toLowerCase().includes(query))
				: [...tags];
			filtered.sort(
				(a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
			);
			const offset = input?.offset ?? 0;
			return input?.limit !== undefined
				? filtered.slice(offset, offset + input.limit)
				: filtered.slice(offset);
		},
		getTagById: async (id) => {
			const result = await repo.findById(id);
			return result ?? undefined;
		},
		createTag: (data: NewTag) => repo.create(data),
		updateTag: (id: string, data: UpdateTag) => repo.update(id, data),
		deleteTag: async (id: string) => {
			await repo.delete(id);
			return { success: true as const };
		},
	};
}
