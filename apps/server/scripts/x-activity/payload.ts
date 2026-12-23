import * as ark from "@solid-imager/core/validation";
import type { DownloadItem } from "@solid-imager/core/media";

const photoSchema = ark.object({
	media_key: ark.string(),
	type: ark.string(),
	url: ark.url().optional(),
});

export const likeEventSchema = ark.object({
	data: ark.object({
		event_uuid: ark.string(),
		event_type: ark.literal("like.create"),
		payload: ark.object({
			liked_tweet_id: ark.string(),
			liked_tweet_author_id: ark.string(),
			liking_user_id: ark.string(),
		}),
		includes: ark
			.object({
				tweets: ark
					.array(
						ark.object({
							id: ark.string(),
							author_id: ark.string().optional(),
							text: ark.string().optional(),
							created_at: ark.iso.datetime().optional(),
							attachments: ark
								.object({ media_keys: ark.array(ark.string()).optional() })
								.optional(),
						}),
					)
					.default([]),
				users: ark
					.array(
						ark.object({
							id: ark.string(),
							username: ark.string().optional(),
							name: ark.string().optional(),
						}),
					)
					.default([]),
				media: ark.array(photoSchema).default([]),
			})
			.default({ tweets: [], users: [], media: [] }),
	}),
});

export type LikeEvent = ark.Output<typeof likeEventSchema>;

/** Only import media explicitly attached to the liked Post, preserving its author's identity. */
export function downloadsFromLike(
	event: LikeEvent,
	userId: string,
): DownloadItem[] {
	const { payload, includes } = event.data;
	if (payload.liking_user_id !== userId) return [];
	const tweet = includes.tweets.find(
		(item) => item.id === payload.liked_tweet_id,
	);
	if (
		!tweet ||
		(tweet.author_id && tweet.author_id !== payload.liked_tweet_author_id)
	)
		return [];
	const user = includes.users.find(
		(item) => item.id === payload.liked_tweet_author_id,
	);
	const postUrl = `https://x.com/i/web/status/${tweet.id}`;
	const mediaKeys = new Set(tweet.attachments?.media_keys ?? []);
	const seenUrls = new Set<string>();
	const items: DownloadItem[] = [];
	for (const media of includes.media) {
		if (!mediaKeys.has(media.media_key) || media.type !== "photo" || !media.url)
			continue;
		const imageUrl = new URL(media.url);
		// X's original photo CDN is also the download allowlist for this experimental importer.
		if (
			imageUrl.protocol !== "https:" ||
			imageUrl.hostname !== "pbs.twimg.com" ||
			!imageUrl.pathname.startsWith("/media/") ||
			imageUrl.port ||
			imageUrl.username ||
			imageUrl.password
		)
			continue;
		imageUrl.searchParams.set("name", "orig");
		const targetUrl = imageUrl.toString();
		if (seenUrls.has(targetUrl)) continue;
		seenUrls.add(targetUrl);
		items.push({
			targetUrl,
			sourceUrls: [targetUrl, postUrl],
			description: tweet.text,
			createdAt: tweet.created_at ? new Date(tweet.created_at) : undefined,
			authors: user?.username
				? [
						{
							name: user.name || user.username,
							platform: "twitter",
							accountId: user.username,
							remoteId: user.id,
							profileUrl: `https://x.com/${user.username}`,
							observedAt: new Date(),
						},
					]
				: undefined,
		});
	}
	return items;
}

/** Handles keepalives, CRLF, UTF-8 split across chunks and a final line without a newline. */
export async function* readLines(
	body: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	try {
		while (true) {
			const { value, done } = await reader.read();
			buffer += done
				? decoder.decode()
				: decoder.decode(value, { stream: true });
			let newline = buffer.indexOf("\n");
			while (newline !== -1) {
				const line = buffer.slice(0, newline).trim();
				buffer = buffer.slice(newline + 1);
				if (line) yield line;
				newline = buffer.indexOf("\n");
			}
			if (done) break;
		}
		if (buffer.trim()) yield buffer.trim();
	} finally {
		await reader.cancel();
		reader.releaseLock();
	}
}
