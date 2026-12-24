import "../../ark.config";
import { type, type Traversal } from "arktype";
import {
	coercedDateSchema,
	nullableCoercedDateSchema,
	strictDateSchema,
	toDate,
	urlSchema,
	uuidSchema,
} from "../shared/primitives";

const trimmedNonEmptyString = type("string.trim").to("string >= 1");

const optionalCoercedDateSchema = type("unknown")
	.pipe((value) => (value === undefined ? undefined : toDate(value)))
	.to(strictDateSchema.or("undefined"))
	.configure({
		jsonSchema: {
			type: "string",
			format: "date-time",
			"x-native-type": "date",
		},
	});

export const authorPlatformSchema = type(
	"'twitter' | 'pixiv-fanbox' | 'danbooru' | 'pixiv'",
);
export type AuthorPlatform = typeof authorPlatformSchema.infer;

const trimmedUrlSchema = type("string.trim")
	.to(urlSchema)
	.configure({ jsonSchema: { type: "string", format: "uri" } });

/** An observed platform account; accountId is a mutable handle and remoteId is the platform identity. */
export const authorAccountSchema = type({
	id: uuidSchema,
	authorId: uuidSchema,
	// Null means that the platform of legacy metadata is unknown.
	platform: authorPlatformSchema.or("null"),
	// Legacy accountId denotes the mutable handle/creator slug, never a Twitter user ID.
	accountId: "string >= 1",
	remoteId: "string | null",
	displayName: "string | null",
	profileUrl: trimmedUrlSchema.or("null"),
	observedAt: nullableCoercedDateSchema,
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
});
export type AuthorAccount = typeof authorAccountSchema.infer;

/** Trims a Twitter handle, removes a leading @, and validates its 1–15 character form. */
export const twitterUsernameSchema = type("string.trim")
	.pipe((value) => value.replace(/^@/, ""))
	.to(
		type.string.matching(
			/^[A-Za-z0-9_]{1,15}$/,
			"Xのユーザー名を指定してください。",
		),
	);
/** A Twitter profile observation with a numeric stable user ID. */
export const twitterProfileSchema = type({
	remoteId: /^[0-9]+$/,
	username: twitterUsernameSchema,
	displayName: type("string.trim").to("1 <= string <= 200"),
});
export type TwitterProfile = typeof twitterProfileSchema.infer;
/** Starts a profile verification for an author and optionally an existing account. */
export const beginAuthorAccountVerificationSchema = type({
	authorId: uuidSchema,
	accountId: uuidSchema.or("null"),
	username: twitterUsernameSchema,
});
export type BeginAuthorAccountVerificationInput =
	typeof beginAuthorAccountVerificationSchema.infer;
export const authorAccountVerificationIdSchema = type({
	verificationId: uuidSchema,
});
export const submitAuthorAccountVerificationSchema =
	authorAccountVerificationIdSchema.merge({ profile: twitterProfileSchema });
/** Verification state returned to the client, including its expiry and observed profile. */
export const authorAccountVerificationSchema = type({
	verificationId: uuidSchema,
	profileUrl: urlSchema,
	expiresAt: coercedDateSchema,
	profile: twitterProfileSchema.or("null"),
	confirmed: "boolean",
	error: "string | null",
});
export type AuthorAccountVerification =
	typeof authorAccountVerificationSchema.infer;
/** Confirms an observed profile using the author version from the server-side preview. */
export const confirmAuthorAccountSchema = beginAuthorAccountVerificationSchema
	.omit("username")
	.merge({
		expectedUpdatedAt: coercedDateSchema,
		profile: twitterProfileSchema,
		observedAt: coercedDateSchema,
	});
export type ConfirmAuthorAccountInput = typeof confirmAuthorAccountSchema.infer;

/** Author and optional accounts; accountId is a compatibility projection derived from accounts. */
export const authorSchema = type({
	id: uuidSchema,
	name: "string >= 1",
	// Compatibility projection, derived from accounts; not stored on authors.
	accountId: "string | null",
	"accounts?": authorAccountSchema.array(),
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
});
export type Author = typeof authorSchema.infer;

/** Account input requiring platform for stable IDs and numeric IDs for Twitter. */
export const authorAccountInputSchema = authorAccountSchema
	.pick(
		"platform",
		"accountId",
		"remoteId",
		"displayName",
		"profileUrl",
		"observedAt",
	)
	.filter((value, ctx) => {
		if (value.remoteId && !value.platform) {
			return ctx.reject({
				message: "固定IDにはプラットフォームが必要です。",
			});
		}
		if (
			value.platform === "twitter" &&
			value.remoteId &&
			!/^[0-9]+$/.test(value.remoteId)
		) {
			return ctx.reject({
				message: "Twitterの固定IDには数値のユーザーIDを指定してください。",
			});
		}
		return true;
	});
export type AuthorAccountInput = typeof authorAccountInputSchema.infer;

/** Author input supporting account arrays and legacy top-level account fields. */
const newAuthorFields = type({
	name: trimmedNonEmptyString,
	"accounts?": authorAccountInputSchema.array().atMostLength(100),
	"accountId?": trimmedNonEmptyString.or("null"),
	"platform?": authorPlatformSchema,
	"remoteId?": trimmedNonEmptyString.or("null"),
	"profileUrl?": urlSchema.or("null"),
	"observedAt?": optionalCoercedDateSchema,
});

function validateAuthorInput(
	value: typeof newAuthorFields.inferIn,
	ctx: Traversal,
): boolean {
	// Run before the field morphs so the output retains its structural JSON Schema.
	const remoteId = value.remoteId?.trim();
	if (remoteId && !(value.platform && value.accountId)) {
		return ctx.reject({
			message: "固定IDにはプラットフォームとユーザー名が必要です。",
		});
	}
	if (value.platform === "twitter" && remoteId && !/^[0-9]+$/.test(remoteId)) {
		return ctx.reject({
			message: "Twitterの固定IDには数値のユーザーIDを指定してください。",
		});
	}
	return true;
}

export const newAuthorSchema = newAuthorFields.filter(validateAuthorInput);
export const importedAuthorSchema = newAuthorFields
	.merge({ "id?": uuidSchema })
	.filter(validateAuthorInput);
export type NewAuthor = typeof newAuthorSchema.infer;

export const authorMediaListInputSchema = type({
	authorId: uuidSchema,
	"mediaSourceId?": uuidSchema,
	offset: "0 <= number.integer <= 9007199254740991 = 0",
	limit: "1 <= number.integer <= 100 = 50",
});
export type AuthorMediaListInput = typeof authorMediaListInputSchema.infer;
export const authorMediaSchema = type({
	id: uuidSchema,
	mediaSourceId: uuidSchema,
	fileName: "string",
	modifiedAt: coercedDateSchema,
	authors: authorSchema.array(),
	sourceUrls: "string[]",
});
export type AuthorMedia = typeof authorMediaSchema.infer;
export const authorMediaPageSchema = type({
	items: authorMediaSchema.array(),
	total: "number.integer & number.safe",
});
export type AuthorMediaPage = typeof authorMediaPageSchema.infer;
/** Replaces or removes an author on 1–100 media items; source and target must differ. */
export const correctMediaAuthorsSchema = type({
	mediaIds: uuidSchema.array().atLeastLength(1).atMostLength(100),
	sourceAuthorId: uuidSchema,
	targetAuthorId: uuidSchema.or("null"),
}).narrow(
	(value, ctx) =>
		value.sourceAuthorId !== value.targetAuthorId ||
		ctx.reject({ message: "修正前後の作者を別々に指定してください。" }),
);
export type CorrectMediaAuthorsInput = typeof correctMediaAuthorsSchema.infer;
/** Identifies distinct source and target authors for a merge. */
export const mergeAuthorsSchema = type({
	sourceAuthorId: uuidSchema,
	targetAuthorId: uuidSchema,
}).narrow(
	(value, ctx) =>
		value.sourceAuthorId !== value.targetAuthorId ||
		ctx.reject({ message: "統合前後の作者を別々に指定してください。" }),
);
export type MergeAuthorsInput = typeof mergeAuthorsSchema.infer;
export const updateAuthorNameSchema = type({
	id: uuidSchema,
	name: trimmedNonEmptyString,
});
export const authorChangeResultSchema = type({
	changedCount: "0 <= number.integer <= 9007199254740991",
});
