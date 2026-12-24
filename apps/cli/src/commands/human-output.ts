import "@solid-imager/core/ark-config";
import { type } from "arktype";

// Filenames and local paths may contain terminal control characters.
function singleLine(value: string) {
	return value.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ");
}

const searchDisplayItem = type({
	id: "string.uuid",
	fileName: "string",
	mediaType: "'image' | 'video' | 'audio'",
	width: "number",
	height: "number",
});

const searchDisplay = type({
	total: "number",
	items: searchDisplayItem.array(),
});

export function renderSearch(data: unknown) {
	const result = searchDisplay(data);
	if (result instanceof type.errors) return undefined;
	const { total, items } = result;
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

const statusDisplay = type({
	details: {
		mode: "'local' | 'remote'",
		latencyMs: "number | null",
	},
});
export function renderStatus(data: unknown) {
	const result = statusDisplay(data);
	if (result instanceof type.errors) return undefined;
	const { mode, latencyMs } = result.details;
	return `AI online (${mode})${latencyMs === null ? "" : ` · ${latencyMs} ms`}`;
}

const dumpDisplay = type({
	file: "string",
	format: "'sql'",
});
export function renderDump(data: unknown) {
	const result = dumpDisplay(data);
	return result instanceof type.errors
		? undefined
		: `SQL dump saved to ${singleLine(result.file)}`;
}
