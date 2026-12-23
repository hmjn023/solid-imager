import { mediaSearchResponseSchema } from "@solid-imager/core/media";
import * as ark from "@solid-imager/core/validation";

// Filenames and local paths may contain terminal control characters.
function singleLine(value: string) {
	return value.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ");
}

const searchDisplay = ark.object({
	total: mediaSearchResponseSchema.shape.total,
	items: ark.array(
		mediaSearchResponseSchema.shape.media.element.pick({
			id: true,
			fileName: true,
			mediaType: true,
			width: true,
			height: true,
		}),
	),
});

export function renderSearch(data: unknown) {
	const result = searchDisplay.safeParse(data);
	if (!result.success) return undefined;
	const { total, items } = result.data;
	const summary = `Media: ${items.length} shown of ${total}`;
	if (!items.length) return summary;
	const rows = items.map((item) => [
		item.mediaType,
		item.width && item.height ? `${item.width}×${item.height}` : "—",
		item.id,
		singleLine(item.fileName),
	]);
	rows.unshift(["Type", "Dimensions", "ID", "File"]);
	const widths = rows[0].map((_, i) =>
		rows.reduce((max, row) => Math.max(max, row[i].length), 0),
	);
	return [
		summary,
		...rows.map((row) =>
			row
				.map((cell, i) =>
					i === row.length - 1 ? cell : cell.padEnd(widths[i]),
				)
				.join("  "),
		),
	].join("\n");
}

const statusDisplay = ark.object({
	details: ark.object({
		mode: ark.enum(["local", "remote"]),
		latencyMs: ark.number().nullable(),
	}),
});
export function renderStatus(data: unknown) {
	const result = statusDisplay.safeParse(data);
	if (!result.success) return undefined;
	const { mode, latencyMs } = result.data.details;
	return `AI online (${mode})${latencyMs === null ? "" : ` · ${latencyMs} ms`}`;
}

const dumpDisplay = ark.object({
	file: ark.string(),
	format: ark.literal("sql"),
});
export function renderDump(data: unknown) {
	const result = dumpDisplay.safeParse(data);
	return result.success
		? `SQL dump saved to ${singleLine(result.data.file)}`
		: undefined;
}
