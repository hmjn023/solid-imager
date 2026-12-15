type RankedCrop = {
	mediaId: string;
	regionId: string;
	cosine: number;
};
const compareId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function compareCrops(a: RankedCrop, b: RankedCrop) {
	return (
		a.cosine - b.cosine ||
		compareId(a.mediaId, b.mediaId) ||
		compareId(a.regionId, b.regionId)
	);
}

export function bestParents<T extends RankedCrop>(rows: T[], topK: number) {
	const winners = new Map<string, T>();
	for (const row of rows) {
		const current = winners.get(row.mediaId);
		if (!current || compareCrops(row, current) < 0)
			winners.set(row.mediaId, row);
	}
	return [...winners.values()].sort(compareCrops).slice(0, topK);
}
