import {
	mediaSearchRequestSchema,
	type MediaSearchRequest,
	type MediaSearchResponse,
} from "@solid-imager/core/media";
import type { Dataset } from "./data";
import type { Report } from "./report";
import { APIError } from "@solid-imager/client";

type Search = (
	params: MediaSearchRequest,
	sourceId?: string,
) => Promise<MediaSearchResponse>;
export async function searchCases(data: Dataset, search: Search) {
	const params = mediaSearchRequestSchema.assert({
		sort: "date",
		pagination: "cursor",
		limit: 32,
	});
	const first = await search(params);
	const cursor = first.nextCursor;
	if (!cursor || cursor.id !== data.rows[31].id)
		throw Error("Missing first search cursor");
	return ["list", "source", "tag", "combined", "next", "empty"].map((name) => {
		const source = name === "source" ? data.sourceIds[0] : undefined;
		const names =
			name === "combined"
				? ["forest", "portrait"]
				: name === "tag"
					? ["forest"]
					: name === "empty"
						? ["absent"]
						: [];
		const request = mediaSearchRequestSchema.assert({
			...params,
			cursor: name === "next" ? cursor : undefined,
			condition: names.length
				? {
						type: "group",
						operator: "and",
						negate: false,
						children: names.map((value) => ({
							type: "criterion",
							target: "tag",
							operator: "equals",
							value,
							negate: false,
						})),
					}
				: undefined,
		});
		const matches = data.rows.filter(
			(row) =>
				(!source || row.mediaSourceId === source) &&
				names.every((label) => row.names.some((tag) => tag.name === label)),
		);
		const start = name === "next" ? 32 : 0;
		const expected = matches.slice(start, start + 32);
		return {
			name,
			run: () => search(request, source),
			check(result: MediaSearchResponse) {
				if (
					result.total !== matches.length ||
					result.media.length !== expected.length ||
					expected.some((row, i) => result.media[i].id !== row.id) ||
					(result.nextCursor?.id ?? null) !==
						(matches.length > start + 32 ? expected.at(-1)?.id : null)
				)
					throw Error(
						"Unexpected search result: " +
							name +
							" total=" +
							result.total +
							" expected=" +
							matches.length,
					);
			},
		};
	});
}

export function requestStats(
	successes: number,
	failures: number,
	durationMs: number,
) {
	const attempts = successes + failures;
	return {
		attempts,
		errorRate: (100 * failures) / attempts,
		rps: (successes * 1000) / durationMs,
	};
}

export async function measureSearch(
	report: Report,
	data: Dataset,
	search: Search,
	http = false,
) {
	for (const scenario of await searchCases(data, search)) {
		for (const concurrency of http ? [1, 4, 16] : [1]) {
			const key = (http ? "api.c" + concurrency : "db") + "." + scenario.name;
			for (let i = 0; i < (report.smoke ? 1 : 10); i++)
				scenario.check(await scenario.run());
			for (let set = 1; set <= (report.smoke ? 1 : 3); set++) {
				const start = performance.now();
				const times: number[] = [];
				let failures = 0,
					timeouts = 0;
				let error: Error | undefined;
				await Promise.all(
					Array.from({ length: concurrency }, async () => {
						do {
							report.signal.throwIfAborted();
							const before = performance.now();
							try {
								const result = await scenario.run();
								const elapsed = performance.now() - before;
								scenario.check(result);
								times.push(elapsed);
							} catch (cause) {
								failures++;
								if (cause instanceof APIError && cause.code === "TIMEOUT")
									timeouts++;
								error = cause instanceof Error ? cause : Error(String(cause));
							}
						} while (
							!error &&
							!report.smoke &&
							(http
								? performance.now() - start < report.seconds * 1000
								: times.length < 100)
						);
					}),
				);
				const duration = performance.now() - start;
				report.add(key, "ms", times, set);
				if (http) {
					const { attempts, errorRate, rps } = requestStats(
						times.length,
						failures,
						duration,
					);
					report.add(key, "req/s", [rps], set);
					report.add(key, "attempts", [attempts], set);
					report.add(key, "errors%", [errorRate], set);
					report.add(key, "timeouts", [timeouts], set);
				}
				if (error) throw error;
			}
		}
	}
}
