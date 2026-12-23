import {
	danbooruMediaUrlSchema,
	type DanbooruPost,
	type DanbooruSearch,
} from "@solid-imager/core/danbooru";
import * as ark from "@solid-imager/core/validation";

const remotePostSchema = ark.object({
	id: ark.number().int().positive(),
	file_url: ark.string().nullish(),
	large_file_url: ark.string().nullish(),
	preview_file_url: ark.string().nullish(),
	file_ext: ark.string().default(""),
	image_width: ark.number().int().nonnegative().default(0),
	image_height: ark.number().int().nonnegative().default(0),
	file_size: ark.number().int().nonnegative().default(0),
	rating: ark.string(),
	score: ark.number().int().default(0),
	created_at: ark.iso.datetime({ offset: true }),
	source: ark.string().default(""),
	tag_string_general: ark.string().default(""),
	tag_string_artist: ark.string().default(""),
	tag_string_copyright: ark.string().default(""),
	tag_string_character: ark.string().default(""),
	tag_string_meta: ark.string().default(""),
});
const remotePostsSchema = ark.array(remotePostSchema);
const POST_FIELDS = Object.keys(remotePostSchema.shape).join(",");
const remoteTagsSchema = ark.array(
	ark.object({
		name: ark.string(),
		category: ark.number().int(),
		post_count: ark.number().int().nonnegative(),
	}),
);
const TAG_FIELDS = Object.keys(remoteTagsSchema.element.shape).join(",");
const remoteWikiNamesSchema = ark.array(
	ark.object({ title: ark.string(), other_names: ark.array(ark.string()) }),
);
const remoteWikiPagesSchema = ark.array(
	ark.object({
		title: ark.string(),
		body: ark.string(),
		other_names: ark.array(ark.string()),
		updated_at: ark.iso.datetime({ offset: true }),
	}),
);
const remoteAutocompleteSchema = ark.array(
	ark.object({
		value: ark.string(),
		tag: remoteTagsSchema.element
			.extend({ is_deprecated: ark.boolean().optional() })
			.nullish(),
	}),
);

const tags = (value: string) => value.split(/\s+/).filter(Boolean);
function mediaUrl(value: string | null | undefined): string | null {
	const parsed = danbooruMediaUrlSchema.safeParse(value);
	return parsed.success ? parsed.data : null;
}

function mapPost(post: ark.Output<typeof remotePostSchema>): DanbooruPost {
	return {
		id: post.id,
		fileUrl: mediaUrl(post.file_url),
		sampleUrl: mediaUrl(post.large_file_url),
		previewUrl: mediaUrl(post.preview_file_url),
		fileExt: post.file_ext,
		width: post.image_width,
		height: post.image_height,
		fileSize: post.file_size,
		rating: post.rating,
		score: post.score,
		createdAt: post.created_at,
		source: post.source,
		tags: {
			general: tags(post.tag_string_general),
			artist: tags(post.tag_string_artist),
			copyright: tags(post.tag_string_copyright),
			character: tags(post.tag_string_character),
			meta: tags(post.tag_string_meta),
		},
	};
}

export class DanbooruRequestError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "DanbooruRequestError";
	}
}

/** Fixed upstream origin, bounded cache, and a shared request budget for all clients. */
export function createDanbooruService(
	options: {
		fetch?: typeof fetch;
		wait?: (ms: number) => Promise<void>;
		login?: string;
		apiKey?: string;
	} = {},
) {
	const fetchRemote = options.fetch ?? fetch;
	const wait =
		options.wait ??
		((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	let queue = Promise.resolve();
	let nextRequestAt = 0;
	const cache = new Map<string, { expires: number; value: unknown }>();
	const pending = new Map<string, Promise<unknown>>();
	async function request<T>(
		path: string,
		params: URLSearchParams,
		schema: ark.Schema<T, unknown>,
		ttl = 30_000,
	): Promise<T> {
		const url = new URL(path, "https://danbooru.donmai.us");
		url.search = params.toString();
		const key = url.href;
		const cached = cache.get(key);
		if (cached && cached.expires > Date.now())
			return schema.parse(cached.value);
		const active = pending.get(key);
		if (active) return schema.parse(await active);
		const response = (async () => {
			const turn = queue.then(async () => {
				await wait(Math.max(0, nextRequestAt - Date.now()));
				nextRequestAt = Date.now() + 250;
			});
			queue = turn.catch(() => undefined);
			await turn;
			const headers: Record<string, string> = {
				Accept: "application/json",
				"User-Agent": "SolidImager/1.0 (Danbooru viewer)",
			};
			if (options.login && options.apiKey) {
				headers.Authorization = `Basic ${Buffer.from(`${options.login}:${options.apiKey}`).toString("base64")}`;
			}
			let result: Response;
			try {
				result = await fetchRemote(url, {
					headers,
					redirect: "error",
					signal: AbortSignal.timeout(15_000),
				});
			} catch {
				throw new DanbooruRequestError(
					502,
					"Danbooru に接続できませんでした。時間をおいて再試行してください。",
				);
			}
			if (!result.ok) {
				const message =
					result.status === 429
						? "Danbooru のアクセス制限に達しました。時間をおいて再試行してください。"
						: result.status === 503
							? "Danbooru がメンテナンス中、または一時的に利用できません。時間をおいて再試行してください。"
							: result.status === 422
								? "Danbooru が検索条件を受け付けませんでした。検索タグ数などを確認してください。"
								: result.status === 404
									? "Danbooru の投稿が見つかりません。"
									: "Danbooru から取得できませんでした。公開範囲やアクセス制限を確認してください。";
				throw new DanbooruRequestError(result.status, message);
			}
			let data: unknown;
			try {
				data = await result.json();
			} catch {
				throw new DanbooruRequestError(
					502,
					"Danbooru の応答を読み取れませんでした。",
				);
			}
			const value = schema.parse(data);
			const directives = result.headers
				.get("Cache-Control")
				?.toLowerCase()
				.split(",");
			if (!directives?.some((directive) => directive.trim() === "no-store")) {
				if (cache.size >= 128) {
					const oldest = cache.keys().next().value;
					if (oldest) cache.delete(oldest);
				}
				cache.set(key, { expires: Date.now() + ttl, value });
			}
			return value;
		})();
		pending.set(key, response);
		try {
			return await response;
		} finally {
			pending.delete(key);
		}
	}

	return {
		async search(input: DanbooruSearch) {
			const rows = await request(
				"/posts.json",
				new URLSearchParams({
					tags: input.tags,
					page: String(input.page),
					limit: String(input.limit),
					only: POST_FIELDS,
				}),
				remotePostsSchema,
			);
			const posts = rows.map(mapPost);
			return {
				posts,
				hasNextPage: posts.length === input.limit && input.page < 1000,
			};
		},
		async getPost(id: number) {
			const post = await request(
				`/posts/${id}.json`,
				new URLSearchParams({ only: POST_FIELDS }),
				remotePostSchema,
			);
			return mapPost(post);
		},
		async wikiNames(tag: string): Promise<string[]> {
			// Query by exact title, so tag punctuation cannot alter the upstream path.
			const rows = await request(
				"/wiki_pages.json",
				new URLSearchParams({
					"search[title]": tag,
					"search[hide_deleted]": "true",
					only: "title,other_names",
					limit: "1",
				}),
				remoteWikiNamesSchema,
				3_600_000,
			);
			return rows.find((row) => row.title === tag)?.other_names ?? [];
		},
		async wikiPage(tag: string) {
			const params = new URLSearchParams({
				"search[title]": tag,
				"search[hide_deleted]": "true",
				only: "title,body,other_names,updated_at",
				limit: "1",
			});
			const rows = await request(
				"/wiki_pages.json",
				params,
				remoteWikiPagesSchema,
				3_600_000,
			);
			return rows.find((row) => row.title === tag) ?? null;
		},
		async autocompleteTags(query: string) {
			const rows = await request(
				"/autocomplete.json",
				new URLSearchParams({
					"search[query]": query,
					"search[type]": "tag",
					limit: "12",
				}),
				remoteAutocompleteSchema,
				300_000,
			);
			return rows.flatMap(({ tag }) =>
				tag && !tag.is_deprecated
					? [
							{
								name: tag.name,
								category: tag.category,
								postCount: tag.post_count,
							},
						]
					: [],
			);
		},
		async suggestTags(query: string) {
			const rows = await request(
				"/tags.json",
				new URLSearchParams({
					"search[name_or_alias_matches]": `${query}*`,
					"search[order]": "count",
					"search[hide_empty]": "true",
					"search[is_deprecated]": "false",
					only: TAG_FIELDS,
					limit: "12",
				}),
				remoteTagsSchema,
				300_000,
			);
			return rows.map((tag) => ({
				name: tag.name,
				category: tag.category,
				postCount: tag.post_count,
			}));
		},
	};
}

export const danbooruService = createDanbooruService({
	login: process.env.DANBOORU_LOGIN,
	apiKey: process.env.DANBOORU_API_KEY,
});
