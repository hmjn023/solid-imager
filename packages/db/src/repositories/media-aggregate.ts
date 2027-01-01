import {
	MEDIA_AGGREGATE_DEFAULT_LIMIT,
	mediaAggregateResponseSchema,
	type MediaAggregateFacetName,
	type MediaAggregateRequest,
	type MediaAggregateResponse,
} from "@solid-imager/core/media";
import { sql, type SQL } from "drizzle-orm";
import {
	characters,
	ips,
	mediaCharacters,
	mediaIps,
	medias,
	mediaTags,
	tags,
} from "../schema";
import type { DrizzleExecutor } from "../types";

const DEFAULT_FACETS: readonly MediaAggregateFacetName[] = [
	"tags",
	"characters",
	"ips",
];

function sqlInList(column: SQL, values: readonly string[] | undefined): SQL {
	if (values === undefined) return sql`true`;
	if (values.length === 0) return sql`false`;
	return sql`${column} in (${sql.join(
		values.map((value) => sql`${value}`),
		sql`, `,
	)})`;
}

function buildTagFacetCtes(
	limit: number,
	tagTypes: readonly string[] | undefined,
	sources: readonly string[] | undefined,
) {
	const typeFilter = sqlInList(sql`mt.tag_type::text`, tagTypes);
	const sourceFilter = sqlInList(sql`mt.source`, sources);
	const ctes = sql`
		tag_links as (
			select
				mt.media_id,
				mt.tag_id as entity_id,
				t.name as entity_name,
				mt.source,
				mt.tag_type::text as tag_type
			from matched m
			inner join ${mediaTags} mt on mt.media_id = m.id
			inner join ${tags} t on t.id = mt.tag_id
			where ${typeFilter} and ${sourceFilter}
		),
		tag_summary as (
			select
				count(distinct media_id)::bigint as assigned_media_count,
				count(distinct entity_id)::bigint as total_distinct,
				count(*)::bigint as total_links
			from tag_links
		),
		tag_by_source as (
			select
				source,
				count(distinct media_id)::bigint as media_count,
				count(*)::bigint as link_count
			from tag_links
			group by source
			order by media_count desc, link_count desc, source asc
		),
		tag_ranked as (
			select
				entity_id as id,
				entity_name as name,
				count(distinct media_id)::bigint as media_count,
				count(*)::bigint as link_count
			from tag_links
			group by entity_id, entity_name
			order by media_count desc, link_count desc, entity_name asc, entity_id asc
			limit ${limit}
		),
		tag_item_sources as (
			select
				tl.entity_id,
				tl.source,
				count(distinct tl.media_id)::bigint as media_count,
				count(*)::bigint as link_count
			from tag_links tl
			inner join tag_ranked tr on tr.id = tl.entity_id
			group by tl.entity_id, tl.source
		),
		tag_item_types as (
			select
				tl.entity_id,
				tl.tag_type as type,
				count(distinct tl.media_id)::bigint as media_count,
				count(*)::bigint as link_count
			from tag_links tl
			inner join tag_ranked tr on tr.id = tl.entity_id
			group by tl.entity_id, tl.tag_type
		)`;
	const projection = sql`
		jsonb_build_object(
			'unassignedMediaCount', (select count from total_media) - (select assigned_media_count from tag_summary),
			'totalDistinct', (select total_distinct from tag_summary),
			'totalLinks', (select total_links from tag_summary),
			'truncated', (select total_distinct from tag_summary) > ${limit},
			'bySource', coalesce((
				select jsonb_agg(
					jsonb_build_object(
						'source', source,
						'mediaCount', media_count,
						'linkCount', link_count
					)
					order by media_count desc, link_count desc, source asc
				)
				from tag_by_source
			), '[]'::jsonb),
			'items', coalesce((
				select jsonb_agg(
					jsonb_build_object(
						'id', tr.id,
						'name', tr.name,
						'mediaCount', tr.media_count,
						'linkCount', tr.link_count,
						'bySource', coalesce((
							select jsonb_agg(
								jsonb_build_object(
									'source', s.source,
									'mediaCount', s.media_count,
									'linkCount', s.link_count
								)
								order by s.media_count desc, s.link_count desc, s.source asc
							)
							from tag_item_sources s
							where s.entity_id = tr.id
						), '[]'::jsonb),
						'byType', coalesce((
							select jsonb_agg(
								jsonb_build_object(
									'type', tt.type,
									'mediaCount', tt.media_count,
									'linkCount', tt.link_count
								)
								order by tt.type asc
							)
							from tag_item_types tt
							where tt.entity_id = tr.id
						), '[]'::jsonb)
					)
					order by tr.media_count desc, tr.link_count desc, tr.name asc, tr.id asc
				)
				from tag_ranked tr
			), '[]'::jsonb)
		)`;
	return { ctes, projection };
}

function buildEntityFacetCtes(
	prefix: "character" | "ip",
	linkTable: typeof mediaCharacters | typeof mediaIps,
	entityTable: typeof characters | typeof ips,
	entityIdColumn: "character_id" | "ip_id",
	limit: number,
	sources: readonly string[] | undefined,
) {
	const links = sql.raw(`${prefix}_links`);
	const summary = sql.raw(`${prefix}_summary`);
	const bySource = sql.raw(`${prefix}_by_source`);
	const ranked = sql.raw(`${prefix}_ranked`);
	const itemSources = sql.raw(`${prefix}_item_sources`);
	const fk = sql.raw(`ml.${entityIdColumn}`);
	const sourceFilter = sqlInList(sql`ml.source`, sources);

	const ctes = sql`
		${links} as (
			select
				ml.media_id,
				${fk} as entity_id,
				e.name as entity_name,
				ml.source
			from matched m
			inner join ${linkTable} ml on ml.media_id = m.id
			inner join ${entityTable} e on e.id = ${fk}
			where ${sourceFilter}
		),
		${summary} as (
			select
				count(distinct media_id)::bigint as assigned_media_count,
				count(distinct entity_id)::bigint as total_distinct,
				count(*)::bigint as total_links
			from ${links}
		),
		${bySource} as (
			select
				source,
				count(distinct media_id)::bigint as media_count,
				count(*)::bigint as link_count
			from ${links}
			group by source
			order by media_count desc, link_count desc, source asc
		),
		${ranked} as (
			select
				entity_id as id,
				entity_name as name,
				count(distinct media_id)::bigint as media_count,
				count(*)::bigint as link_count
			from ${links}
			group by entity_id, entity_name
			order by media_count desc, link_count desc, entity_name asc, entity_id asc
			limit ${limit}
		),
		${itemSources} as (
			select
				el.entity_id,
				el.source,
				count(distinct el.media_id)::bigint as media_count,
				count(*)::bigint as link_count
			from ${links} el
			inner join ${ranked} er on er.id = el.entity_id
			group by el.entity_id, el.source
		)`;
	const projection = sql`
		jsonb_build_object(
			'unassignedMediaCount', (select count from total_media) - (select assigned_media_count from ${summary}),
			'totalDistinct', (select total_distinct from ${summary}),
			'totalLinks', (select total_links from ${summary}),
			'truncated', (select total_distinct from ${summary}) > ${limit},
			'bySource', coalesce((
				select jsonb_agg(
					jsonb_build_object(
						'source', source,
						'mediaCount', media_count,
						'linkCount', link_count
					)
					order by media_count desc, link_count desc, source asc
				)
				from ${bySource}
			), '[]'::jsonb),
			'items', coalesce((
				select jsonb_agg(
					jsonb_build_object(
						'id', er.id,
						'name', er.name,
						'mediaCount', er.media_count,
						'linkCount', er.link_count,
						'bySource', coalesce((
							select jsonb_agg(
								jsonb_build_object(
									'source', s.source,
									'mediaCount', s.media_count,
									'linkCount', s.link_count
								)
								order by s.media_count desc, s.link_count desc, s.source asc
							)
							from ${itemSources} s
							where s.entity_id = er.id
						), '[]'::jsonb)
					)
					order by er.media_count desc, er.link_count desc, er.name asc, er.id asc
				)
				from ${ranked} er
			), '[]'::jsonb)
		)`;
	return { ctes, projection };
}

/**
 * Aggregates facet counts across the matched media set in a single SQL snapshot.
 */
export async function readMediaAggregate(
	db: DrizzleExecutor,
	input: MediaAggregateRequest,
	where: SQL | undefined,
): Promise<MediaAggregateResponse> {
	const limit = input.limit ?? MEDIA_AGGREGATE_DEFAULT_LIMIT;
	const include = new Set<MediaAggregateFacetName>(
		input.include ?? DEFAULT_FACETS,
	);
	const cteParts: SQL[] = [
		sql`matched as (select ${medias.id} as id from ${medias} ${where ? sql`where ${where}` : sql``})`,
		sql`total_media as (select count(*)::bigint as count from matched)`,
	];
	const selectParts: SQL[] = [
		sql`(select count from total_media) as total_media`,
	];

	if (include.has("tags")) {
		const facet = buildTagFacetCtes(limit, input.tagTypes, input.sources);
		cteParts.push(facet.ctes);
		selectParts.push(sql`${facet.projection} as tags`);
	}
	if (include.has("characters")) {
		const facet = buildEntityFacetCtes(
			"character",
			mediaCharacters,
			characters,
			"character_id",
			limit,
			input.sources,
		);
		cteParts.push(facet.ctes);
		selectParts.push(sql`${facet.projection} as characters`);
	}
	if (include.has("ips")) {
		const facet = buildEntityFacetCtes(
			"ip",
			mediaIps,
			ips,
			"ip_id",
			limit,
			input.sources,
		);
		cteParts.push(facet.ctes);
		selectParts.push(sql`${facet.projection} as ips`);
	}

	const [row] = await db.select({
		totalMedia: sql<number>`agg.total_media`.mapWith(Number),
		...(include.has("tags") && { tags: sql`agg.tags` }),
		...(include.has("characters") && { characters: sql`agg.characters` }),
		...(include.has("ips") && { ips: sql`agg.ips` }),
	}).from(sql`(
		with ${sql.join(cteParts, sql`, `)}
		select ${sql.join(selectParts, sql`, `)}
	) agg`);

	return mediaAggregateResponseSchema.assert({
		totalMedia: row.totalMedia,
		...(include.has("tags") && { tags: row.tags }),
		...(include.has("characters") && { characters: row.characters }),
		...(include.has("ips") && { ips: row.ips }),
	});
}
