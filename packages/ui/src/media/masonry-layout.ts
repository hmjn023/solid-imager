import type { CollectionNavigationKey } from "../workspace/collection-navigation";

type MasonryTile<T> = {
	item: T;
	index: number;
	column: number;
	left: number;
	top: number;
	height: number;
};

// Within each column both top and bottom are sorted, even for very tall images.
function firstIntersecting<T>(column: MasonryTile<T>[], y: number) {
	let low = 0;
	let high = column.length;
	while (low < high) {
		const mid = Math.floor((low + high) / 2);
		const tile = column[mid];
		if (tile.top + tile.height <= y) low = mid + 1;
		else high = mid;
	}
	return low;
}

export function createMasonryLayout<T>(
	items: readonly T[],
	count: number,
	width: number,
	gap: number,
	aspectRatio: (item: T) => number,
) {
	const columns = Array.from({ length: count }, (): MasonryTile<T>[] => []);
	const heights = columns.map(() => 0);
	const tiles = items.map((item, index) => {
		const top = Math.min(...heights);
		const column = heights.indexOf(top);
		const ratio = aspectRatio(item);
		const height =
			width / (Number.isFinite(ratio) && ratio > 0 ? ratio : 4 / 3);
		const tile = {
			item,
			index,
			column,
			top,
			height,
			left: column * (width + gap),
		};
		columns[column].push(tile);
		heights[column] = top + height + gap;
		return tile;
	});

	function intersecting(start: number, end: number) {
		const result: MasonryTile<T>[] = [];
		for (const column of columns) {
			for (let i = firstIntersecting(column, start); i < column.length; i++) {
				if (column[i].top >= end) break;
				result.push(column[i]);
			}
		}
		// Keep tab order and range selection consistent with the collection.
		return result.sort((a, b) => a.index - b.index);
	}

	function navigate(
		index: number,
		key: CollectionNavigationKey,
		viewport: number,
	) {
		if (key === "Home") return 0;
		if (key === "End") return tiles.length - 1;
		const tile = tiles[index];
		const column = columns[tile.column];
		if (key === "ArrowUp" || key === "ArrowDown") {
			const position = firstIntersecting(column, tile.top);
			return column[position + (key === "ArrowUp" ? -1 : 1)]?.index ?? index;
		}
		const horizontal = key === "ArrowLeft" || key === "ArrowRight";
		const target = horizontal
			? columns[tile.column + (key === "ArrowLeft" ? -1 : 1)]
			: column;
		if (!target?.length) return index;
		const y =
			tile.top +
			tile.height / 2 +
			(horizontal ? 0 : key === "PageUp" ? -viewport : viewport);
		const position = firstIntersecting(target, y);
		const destination = target[Math.min(position, target.length - 1)];
		// A page from the center of a tall tile may still be inside it.
		if (!horizontal && destination === tile) {
			return column[position + (key === "PageUp" ? -1 : 1)]?.index ?? index;
		}
		return destination.index;
	}

	return {
		tiles,
		height: Math.max(0, Math.max(...heights) - gap),
		intersecting,
		navigate,
	};
}
