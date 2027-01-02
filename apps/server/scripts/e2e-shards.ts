import timings from "./e2e-timings.json";

const durations: Readonly<Record<string, number>> = timings;

// The full matrix runs the same responsive suite at each width. Local mobile
// timings cover only smoke cases, so estimate all widths from the desktop run.
export function selectShard(
	files: string[],
	targets: string[],
	shard: string | undefined,
) {
	const groups = targets.flatMap((target) =>
		files
			.filter(
				(file) =>
					file.endsWith(".responsive.spec.ts") === (target !== "desktop"),
			)
			.map((file) => ({ target, file, duration: durations[file] ?? 10000 })),
	);
	if (!shard)
		return (target: string) =>
			groups.filter((g) => g.target === target).map((g) => g.file);
	const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shard);
	const index = Number(match?.[1]);
	const count = Number(match?.[2]);
	if (!match || index > count || count > groups.length)
		throw Error("Invalid E2E_TIMED_SHARD: " + shard);
	const loads = Array<number>(count).fill(0);
	const selected = new Map<string, string[]>();
	// Stable ties are essential: every CI job computes the entire plan independently.
	for (const { file, target, duration } of groups.sort(
		(a, b) => b.duration - a.duration,
	)) {
		const worker = loads.indexOf(Math.min(...loads));
		loads[worker] += duration;
		if (worker === index - 1) {
			const list = selected.get(target) ?? [];
			list.push(file);
			selected.set(target, list);
		}
	}
	return (target: string) => selected.get(target) ?? [];
}
