import type { DanbooruPost } from "./schemas";

export function getDanbooruMediaType(
	extension: string,
): "image" | "video" | null {
	if (/^(?:jpe?g|png|gif|webp|avif|bmp)$/i.test(extension)) return "image";
	if (/^(?:mp4|webm)$/i.test(extension)) return "video";
	return null;
}

type DanbooruPreview =
	| { type: "image"; url: string; originalUrl?: string }
	| { type: "video"; url: string };

export function getDanbooruPreview(post: DanbooruPost): DanbooruPreview | null {
	const originalType = getDanbooruMediaType(post.fileExt);
	const sampleType = post.sampleUrl
		? getDanbooruMediaType(
				new URL(post.sampleUrl).pathname.split(".").at(-1) ?? "",
			)
		: null;
	if (post.fileUrl && originalType) {
		// Danbooru marks APNGs with animated_png. Other multi-frame formats
		// also use the original so that a still sample cannot hide the animation.
		if (
			post.sampleUrl &&
			post.sampleUrl !== post.fileUrl &&
			sampleType === "image" &&
			/^(?:jpe?g|png|bmp)$/i.test(post.fileExt) &&
			!post.tags.meta.includes("animated_png") &&
			!post.tags.general.includes("animated")
		) {
			return { type: "image", url: post.sampleUrl, originalUrl: post.fileUrl };
		}
		return { type: originalType, url: post.fileUrl };
	}
	// Animated ZIPs can have a playable video sample.
	if (post.sampleUrl && sampleType)
		return { type: sampleType, url: post.sampleUrl };
	return null;
}
