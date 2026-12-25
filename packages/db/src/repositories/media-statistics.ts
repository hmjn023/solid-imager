import {
	STATISTICS_PAGE_SIZE,
	statisticsResponseSchema,
	type LibraryStatistics,
	type StatisticsRequest,
} from "@solid-imager/core/statistics";
import { sql, type SQL } from "drizzle-orm";
import {
	characters,
	ips,
	mediaCharacters,
	mediaDetails,
	mediaGenerationInfo,
	mediaIps,
	medias,
} from "../schema";
import type { DrizzleExecutor } from "../types";

/** One snapshot keeps the totals, rankings, and drill-down consistent during imports. */
export async function readLibraryStatistics(
	db: DrizzleExecutor,
	input: StatisticsRequest,
): Promise<LibraryStatistics> {
	const recent = input.period !== "all";
	const unit = recent ? "day" : "month";
	const today = sql`(now() at time zone ${input.timeZone})::date`;
	const localDate = sql`(indexed_at at time zone 'UTC' at time zone ${input.timeZone})::date`;
	const toUtc = (date: SQL) =>
		sql`((${date})::timestamp at time zone ${input.timeZone}) at time zone 'UTC'`;
	const periodStart = recent
		? sql`${today} - 29`
		: sql`(select min(bucket) from library)`;
	// Widen the index bounds before checking the local date at the boundary.
	// A time zone can repeat or skip midnight, or even skip a calendar date.
	const startUtc = toUtc(periodStart);
	const endUtc = toUtc(sql`${today} + 1`);
	// Rows before the visible window still contribute to every cumulative point.
	const openingCount = recent
		? sql`(select count(*) from ${medias} where status <> 'deleted' and indexed_at < ${startUtc} + interval '1 day' and (indexed_at < ${startUtc} - interval '1 day' or ${localDate} < ${periodStart}))`
		: sql`0`;
	const periodEnd = recent
		? today
		: sql`greatest(${today}, (select max(bucket) from library))`;
	const scope = input.bucket
		? sql`where bucket = ${input.bucket}::date`
		: sql``;
	const showMedia = Boolean(input.bucket || input.ipId || input.characterId);
	const [row] = await db.select({
		trend: sql`stats.trend`,
		mediaTypes: sql`stats.media_types`,
		models: sql`stats.models`,
		ips: sql`stats.ips`,
		characters: sql`stats.characters`,
		media: sql`stats.media`,
		hasMore: sql<boolean>`stats.has_more`,
	}).from(sql`(
		with library as (
			select id, source_id, file_name, indexed_at, media_type, date_trunc(${unit}, ${localDate}::timestamp)::date as bucket
			from ${medias}
			where status <> 'deleted'
				${recent ? sql`and indexed_at >= ${startUtc} - interval '1 day' and indexed_at < ${endUtc} + interval '1 day' and ${localDate} between ${periodStart} and ${today}` : sql``}
		), counts as (
			select bucket, count(*) as count from library group by bucket
		), trend as (
			select day::date as bucket, coalesce(counts.count, 0) as count,
				${openingCount} + sum(coalesce(counts.count, 0)) over (order by day) as cumulative
			from generate_series((${periodStart})::timestamp, (${periodEnd})::timestamp, ${recent ? "1 day" : "1 month"}::interval) day
			left join counts on counts.bucket = day::date
		), scoped as (
			select * from library ${scope}
		), works as (
			select mi.media_id, mi.ip_id from ${mediaIps} mi join scoped on scoped.id = mi.media_id
		), ranked_ips as (
			select i.id, i.name, count(*) as count from works join ${ips} i on i.id = works.ip_id
			group by i.id, i.name order by count desc, i.name, i.id limit 10
		), scoped_characters as (
			select mc.media_id, mc.character_id from ${mediaCharacters} mc join scoped on scoped.id = mc.media_id
			${input.ipId ? sql`join works w on w.media_id = mc.media_id and w.ip_id = ${input.ipId}` : sql``}
		), ranked_characters as (
			select c.id, c.name, count(*) as count from scoped_characters a join ${characters} c on c.id = a.character_id
			group by c.id, c.name order by count desc, c.name, c.id limit 10
		), filtered as (
			select s.* from scoped s where true
			${input.ipId ? sql`and exists (select 1 from works w where w.media_id = s.id and w.ip_id = ${input.ipId})` : sql``}
			${input.characterId ? sql`and exists (select 1 from scoped_characters a where a.media_id = s.id and a.character_id = ${input.characterId})` : sql``}
		), media_types as (
			select media_type as type, count(*) as count from filtered group by media_type
		), ranked_models as (
			select trim(g.model_name) as name, count(*) as count, count(*) filter (where d.favorite) as favorites
			from filtered f join ${mediaGenerationInfo} g on g.media_id = f.id
			left join ${mediaDetails} d on d.media_id = f.id
			where trim(g.model_name) <> ''
			group by trim(g.model_name) order by favorites desc, count desc, name limit 5
		), matches as (
			select id, source_id as "mediaSourceId", file_name as "fileName", indexed_at
			from filtered where ${showMedia}
			order by indexed_at desc, id limit ${STATISTICS_PAGE_SIZE + 1} offset ${(input.page ?? 0) * STATISTICS_PAGE_SIZE}
		)
		select
			coalesce((select jsonb_agg(to_jsonb(t) order by bucket) from trend t), '[]') as trend,
			coalesce((select jsonb_agg(to_jsonb(t) order by type) from media_types t), '[]') as media_types,
			coalesce((select jsonb_agg(to_jsonb(m) order by favorites desc, count desc, name) from ranked_models m), '[]') as models,
			coalesce((select jsonb_agg(to_jsonb(i) order by count desc, name, id) from ranked_ips i), '[]') as ips,
			coalesce((select jsonb_agg(to_jsonb(c) order by count desc, name, id) from ranked_characters c), '[]') as characters,
			coalesce((select jsonb_agg(to_jsonb(m) - 'indexed_at' order by indexed_at desc, id)
				from (select * from matches order by indexed_at desc, id limit ${STATISTICS_PAGE_SIZE}) m), '[]') as media,
			(select count(*) > ${STATISTICS_PAGE_SIZE} from matches) as has_more
	) stats`);
	return statisticsResponseSchema.assert(row);
}
