import type { EntityCover, EntityCoverRequest } from "@solid-imager/core/media";
import {
	mediaCharacters,
	mediaIps,
	mediaProjects,
	mediaTags,
	mediaRegions,
	medias,
	regionLinks,
} from "@solid-imager/db/schema";
import { sql } from "drizzle-orm";
import { db } from "../../db";

const associations = {
	characters: { table: mediaCharacters, id: mediaCharacters.characterId },
	ips: { table: mediaIps, id: mediaIps.ipId },
	projects: { table: mediaProjects, id: mediaProjects.projectId },
	tags: { table: mediaTags, id: mediaTags.tagId },
};

// Rank only current associations. Stale preferences cannot select a removed image.
// LATERAL keeps the per-entity limit inside one query for the visible page.
export function getEntityCovers(input: EntityCoverRequest) {
	const { table, id } = associations[input.kind];
	const positive =
		input.kind === "tags"
			? sql`and ${mediaTags.tagType}='positive'`
			: sql.empty();

	const cropJoin =
		input.kind === "characters"
			? sql`left join lateral (
     select json_build_object('x',r.x,'y',r.y,'width',r.width,'height',r.height,
       'sourceWidth',m.width,'sourceHeight',m.height) as crop
     from ${mediaRegions} r join ${regionLinks} l on l.region_id=r.id
     where r.media_id=m.id and l.character_id=target.id and l.origin <> 'rejected'
       and r.state='registered' and r.kind <> 'full' and r.source_modified_at=m.modified_at
     order by r.favorite desc, r.updated_at desc, r.id desc limit 1
   ) box on true
`
			: sql`cross join (select null::json as crop) box`;
	const targets = sql.join(
		input.targets.map(
			({ id, preferredMediaId }) =>
				sql`(${id}::uuid,${preferredMediaId ?? null}::uuid)`,
		),
		sql`, `,
	);
	return db.select({
		entityId: sql<string>`target.id`,
		mediaId: sql<string>`portrait.id`,
		sourceId: sql<string>`portrait.source_id`,
		fileName: sql<string>`portrait.file_name`,
		modifiedAt: sql`portrait.modified_at`.mapWith(medias.modifiedAt),
		crop: sql<EntityCover["crop"]>`portrait.crop`,
	}).from(sql`(values ${targets}) as target(id, preferred)
 cross join lateral (
   select m.id,m.source_id,m.file_name,m.modified_at,box.crop
   from ${table}
   join ${medias} m on m.id=${table.mediaId}
   ${cropJoin}
   where ${id}=target.id ${positive} and m.media_type='image' and m.status='active'
   order by (m.id=target.preferred) desc, (box.crop is not null) desc, m.indexed_at desc, m.id desc
   limit ${input.offset === undefined ? 1 : 25} offset ${input.offset ?? 0}
 ) portrait`);
}
