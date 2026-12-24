import "../../ark.config";
import { type } from "arktype";
import { isoDateSchema } from "../shared/primitives";
import { mediaTypeSchema } from "./schemas";

export const statisticsPeriodSchema = type("'recent' | 'all'");
/** Filters and page selection for library statistics. */
export const statisticsSelectionSchema = type({
	"period?": statisticsPeriodSchema,
	"bucket?": isoDateSchema,
	"ipId?": "string.uuid",
	"characterId?": "string.uuid",
	"page?": "0 <= number.integer <= 1000000",
});

/** Validated IANA time-zone name for statistics bucketing. */
export const statisticsTimeZoneSchema = type("string <= 100").narrow(
	(zone, ctx) => {
		try {
			return (
				(!zone.startsWith("+") &&
					!zone.startsWith("-") &&
					Boolean(new Intl.DateTimeFormat("en", { timeZone: zone }))) ||
				ctx.reject({ message: "Expected a time zone name" })
			);
		} catch {
			return ctx.reject({ message: "Expected a time zone name" });
		}
	},
);

/** Statistics selection with an IANA time-zone name; defaults to UTC. */
export const statisticsRequestSchema = statisticsSelectionSchema.merge({
	timeZone: statisticsTimeZoneSchema.default("UTC"),
});

const countSchema = type("0 <= number.integer <= 9007199254740991");
const rankedEntitySchema = type({
	id: "string.uuid",
	name: "string",
	count: countSchema,
});
/** Number of media entries returned per statistics page. */
export const STATISTICS_PAGE_SIZE = 20;
/** Trend, rankings and the selected page of media for the requested filters. */
export const statisticsResponseSchema = type({
	trend: type({
		bucket: isoDateSchema,
		count: countSchema,
		cumulative: countSchema,
	}).array(),
	models: type({
		name: "string",
		count: countSchema,
		favorites: countSchema,
	}).array(),
	mediaTypes: type({ type: mediaTypeSchema, count: countSchema }).array(),
	ips: rankedEntitySchema.array(),
	characters: rankedEntitySchema.array(),
	media: type({
		id: "string.uuid",
		mediaSourceId: "string.uuid",
		fileName: "string",
	}).array(),
	hasMore: "boolean",
});

export type StatisticsSelection = typeof statisticsSelectionSchema.infer;
export type StatisticsRequest = typeof statisticsRequestSchema.infer;
export type LibraryStatistics = typeof statisticsResponseSchema.infer;
