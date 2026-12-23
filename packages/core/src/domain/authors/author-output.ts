import { type } from "arktype";
import { count, date, nullableDate } from "../shared/output-values";

const profileUrl = type("string")
	.narrow((value) => URL.canParse(value))
	.pipe((value) => value.trim());
const account = type({
	"+": "delete",
	id: "string.uuid",
	authorId: "string.uuid",
	platform: "'twitter' | 'pixiv-fanbox' | 'danbooru' | 'pixiv' | null",
	accountId: "string >= 1",
	remoteId: "string | null",
	displayName: "string | null",
	profileUrl: profileUrl.or("null"),
	observedAt: nullableDate,
	createdAt: date,
	updatedAt: date,
});

export const authorOutput = type({
	"+": "delete",
	id: "string.uuid",
	name: "string >= 1",
	accountId: "string | null",
	"accounts?": account.array().or("undefined"),
	createdAt: date,
	updatedAt: date,
});
export const authorListOutput = type([authorOutput, "[]"]);

const authorMedia = type({
	"+": "delete",
	id: "string.uuid",
	mediaSourceId: "string.uuid",
	fileName: "string",
	modifiedAt: date,
	authors: authorListOutput,
	sourceUrls: "string[]",
});
export const authorMediaPageOutput = type({
	"+": "delete",
	items: authorMedia.array(),
	total: "-9007199254740991 <= number.integer <= 9007199254740991",
});
export const authorChangeOutput = type({ "+": "delete", changedCount: count });
