import { type } from "arktype";
import { count, date, nullableDate } from "../shared/output-values";

const named = {
	"+": "delete",
	id: "string.uuid",
	name: "string",
	description: "string | null",
	createdAt: date,
	updatedAt: date,
} as const;

const counted = { ...named, "mediaCount?": count.or("undefined") } as const;
export const ipOutput = type({ ...counted, source: "string" });
export const projectOutput = type({ ...counted, archivedAt: nullableDate });
const ipRef = type({ "+": "delete", id: "string.uuid", name: "string" });
export const characterOutput = type({
	...counted,
	// The wire contract defaults both absent and explicitly undefined ips to [].
	ips: ipRef
		.array()
		.or("undefined")
		.pipe((value) => value ?? [])
		.default(undefined),
});

const tagFields = {
	...named,
	attribute: "string | null",
	color: "string | null",
	source: "string",
} as const;
export const tagOutput = type({ ...tagFields, authorId: "string.uuid | null" });
const mediaTag = type({
	...tagFields,
	"authorId?": "string.uuid | null | undefined",
	type: "'positive' | 'negative'",
	"confidence?": "number | null | undefined",
});

export const ipListOutput = type([ipOutput, "[]"]);
export const projectListOutput = type([projectOutput, "[]"]);
export const characterListOutput = type([characterOutput, "[]"]);
export const tagListOutput = type([tagOutput, "[]"]);
export const mediaTagListOutput = type([mediaTag, "[]"]);
