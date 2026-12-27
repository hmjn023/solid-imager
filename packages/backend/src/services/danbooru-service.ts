import "@solid-imager/core/ark-config";
import {
	danbooruMediaUrlSchema,
	type DanbooruPost,
	type DanbooruSearch,
} from "@solid-imager/core/danbooru";
import { isoDatetimeOffsetSchema } from "@solid-imager/core/primitives";
import { type } from "arktype";

const POST_FIELD_LIST = [
	"id",
	"file_url",
	"large_file_url",
	"preview_file_url",
	"file_ext",
	"image_width",
	"image_height",
	"file_size",
	"rating",
	"score",
	"created_at",
	"source",
	"tag_string_general",
	"tag_string_artist",
	"tag_string_copyright",
	"tag_string_character",
	"tag_string_meta",
] as const;

const TAG_FIELD_LIST = ["name", "category", "post_count"] as const;

const remotePostSchema = type({
	id: "1 <= number.integer <= 9007199254740991",
	"file_url?": "string | null",
	"large_file_url?": "string | null",
	"preview_file_url?": "string | null",
	file_ext: "string = ''",
	image_width: "0 <= number.integer <= 9007199254740991 = 0",
	image_height: "0 <= number.integer <= 9007199254740991 = 0",
	file_size: "0 <= number.integer <= 9007199254740991 = 0",
	rating: "string",
	score: "(number.integer & number.safe) = 0",
	created_at: isoDatetimeOffsetSchema,
	source: "string = ''",
	tag_string_general: "string = ''",
	tag_string_artist: "string = ''",
	tag_string_copyright: "string = ''",
	tag_string_character: "string = ''",
	tag_string_meta: "string = ''",
});
const remotePostsSchema = remotePostSchema.array();
const POST_FIELDS = POST_FIELD_LIST.join(",");
const remoteTagSchema = type({
	name: "string",
	category: "number.integer & number.safe",
	post_count: "0 <= number.integer <= 9007199254740991",
});
const remoteTagsSchema = remoteTagSchema.array();
const TAG_FIELDS = TAG_FIELD_LIST.join(",");
const remoteWikiNamesSchema = type({
	title: "string",
	other_names: "string[]",
}).array();
const remoteWikiPagesSchema = type({
	title: "string",
	body: "string",
	other_names: "string[]",
	updated_at: isoDatetimeOffsetSchema,
}).array();
const remoteAutocompleteSchema = type({
	value: "string",
	"tag?": remoteTagSchema.merge({ "is_deprecated?": "boolean" }).or("null"),
}).array();

const tags = (value: string) => value.split(/\s+/).filter(Boolean);
function mediaUrl(value: string | null | undefined): string | null {
	const parsed = danbooruMediaUrlSchema(value);
	return parsed instanceof type.errors ? null : parsed;
}

function mapPost(post: typeof remotePostSchema.infer): DanbooruPost {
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
		schema: { assert(value: unknown): T },
		ttl = 30_000,
	): Promise<T> {
		const url = new URL(path, "https://danbooru.donmai.us");
		url.search = params.toString();
		const key = url.href;
		const cached = cache.get(key);
		if (cached && cached.expires > Date.now())
			return schema.assert(cached.value);
		const active = pending.get(key);
		if (active) return schema.assert(await active);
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
			const value = schema.assert(data);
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
