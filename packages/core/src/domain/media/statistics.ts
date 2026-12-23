import * as ark from "../../validation";
import { mediaTypeSchema } from "./schemas";

export const statisticsPeriodSchema = ark.enum(["recent", "all"]);
/** Filters and page selection for library statistics. */
export const statisticsSelectionSchema = ark.object({
	period: statisticsPeriodSchema.optional(),
	bucket: ark.iso.date().optional(),
	ipId: ark.uuid().optional(),
	characterId: ark.uuid().optional(),
	page: ark.int().min(0).max(1_000_000).optional(),
});
/** Statistics selection with an IANA time-zone name; defaults to UTC. */
export const statisticsRequestSchema = statisticsSelectionSchema.extend({
	timeZone: ark
		.string()
		.max(100)
		.refine((zone) => {
			try {
				return (
					!zone.startsWith("+") &&
					!zone.startsWith("-") &&
					Boolean(new Intl.DateTimeFormat("en", { timeZone: zone }))
				);
			} catch {
				return false;
			}
		}, "Expected a time zone name")
		.default("UTC"),
});

const countSchema = ark.int().nonnegative();
const rankedEntitySchema = ark.object({
	id: ark.uuid(),
	name: ark.string(),
	count: countSchema,
});
/** Number of media entries returned per statistics page. */
export const STATISTICS_PAGE_SIZE = 20;
/** Trend, rankings and the selected page of media for the requested filters. */
export const statisticsResponseSchema = ark.object({
	trend: ark.array(
		ark.object({
			bucket: ark.iso.date(),
			count: countSchema,
			cumulative: countSchema,
		}),
	),
	models: ark.array(
		ark.object({
			name: ark.string(),
			count: countSchema,
			favorites: countSchema,
		}),
	),
	mediaTypes: ark.array(
		ark.object({ type: mediaTypeSchema, count: countSchema }),
	),
	ips: ark.array(rankedEntitySchema),
	characters: ark.array(rankedEntitySchema),
	media: ark.array(
		ark.object({
			id: ark.uuid(),
			mediaSourceId: ark.uuid(),
			fileName: ark.string(),
		}),
	),
	hasMore: ark.boolean(),
});

export type StatisticsSelection = ark.Output<typeof statisticsSelectionSchema>;
export type StatisticsRequest = ark.Output<typeof statisticsRequestSchema>;
export type LibraryStatistics = ark.Output<typeof statisticsResponseSchema>;
