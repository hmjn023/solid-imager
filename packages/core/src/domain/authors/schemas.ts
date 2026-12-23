import * as ark from "../../validation";

export const authorPlatformSchema = ark.enum([
	"twitter",
	"pixiv-fanbox",
	"danbooru",
	"pixiv",
]);
export type AuthorPlatform = ark.Output<typeof authorPlatformSchema>;

/** An observed platform account; accountId is a mutable handle and remoteId is the platform identity. */
export const authorAccountSchema = ark.object({
	id: ark.uuid(),
	authorId: ark.uuid(),
	// Null means that the platform of legacy metadata is unknown.
	platform: authorPlatformSchema.nullable(),
	// Legacy accountId denotes the mutable handle/creator slug, never a Twitter user ID.
	accountId: ark.string().min(1),
	remoteId: ark.string().nullable(),
	displayName: ark.string().nullable(),
	profileUrl: ark.url().nullable(),
	observedAt: ark.coerce.date().nullable(),
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
});
export type AuthorAccount = ark.Output<typeof authorAccountSchema>;

/** Trims a Twitter handle, removes a leading @, and validates its 1–15 character form. */
export const twitterUsernameSchema = ark
	.string()
	.trim()
	.transform((value) => value.replace(/^@/, ""))
	.pipe(
		ark
			.string()
			.regex(/^[A-Za-z0-9_]{1,15}$/, "Xのユーザー名を指定してください。"),
	);
/** A Twitter profile observation with a numeric stable user ID. */
export const twitterProfileSchema = ark.object({
	remoteId: ark.string().regex(/^[0-9]+$/),
	username: twitterUsernameSchema,
	displayName: ark.string().trim().min(1).max(200),
});
export type TwitterProfile = ark.Output<typeof twitterProfileSchema>;
/** Starts a profile verification for an author and optionally an existing account. */
export const beginAuthorAccountVerificationSchema = ark.object({
	authorId: ark.uuid(),
	accountId: ark.uuid().nullable(),
	username: twitterUsernameSchema,
});
export type BeginAuthorAccountVerificationInput = ark.Output<
	typeof beginAuthorAccountVerificationSchema
>;
export const authorAccountVerificationIdSchema = ark.object({
	verificationId: ark.uuid(),
});
export const submitAuthorAccountVerificationSchema =
	authorAccountVerificationIdSchema.extend({ profile: twitterProfileSchema });
/** Verification state returned to the client, including its expiry and observed profile. */
export const authorAccountVerificationSchema = ark.object({
	verificationId: ark.uuid(),
	profileUrl: ark.url(),
	expiresAt: ark.coerce.date(),
	profile: twitterProfileSchema.nullable(),
	confirmed: ark.boolean(),
	error: ark.string().nullable(),
});
export type AuthorAccountVerification = ark.Output<
	typeof authorAccountVerificationSchema
>;
/** Confirms an observed profile using the author version from the server-side preview. */
export const confirmAuthorAccountSchema = beginAuthorAccountVerificationSchema
	.omit({ username: true })
	.extend({
		expectedUpdatedAt: ark.coerce.date(),
		profile: twitterProfileSchema,
		observedAt: ark.coerce.date(),
	});
export type ConfirmAuthorAccountInput = ark.Output<
	typeof confirmAuthorAccountSchema
>;

/** Author and optional accounts; accountId is a compatibility projection derived from accounts. */
export const authorSchema = ark.object({
	id: ark.uuid(),
	name: ark.string().min(1),
	// Compatibility projection, derived from accounts; not stored on authors.
	accountId: ark.string().nullable(),
	accounts: ark.array(authorAccountSchema).optional(),
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
});
export type Author = ark.Output<typeof authorSchema>;

/** Account input requiring platform for stable IDs and numeric IDs for Twitter. */
export const authorAccountInputSchema = authorAccountSchema
	.pick({
		platform: true,
		accountId: true,
		remoteId: true,
		displayName: true,
		profileUrl: true,
		observedAt: true,
	})
	.refine((value) => !value.remoteId || Boolean(value.platform), {
		error: "固定IDにはプラットフォームが必要です。",
	})
	.refine(
		(value) =>
			value.platform !== "twitter" ||
			!value.remoteId ||
			/^[0-9]+$/.test(value.remoteId),
		{ error: "Twitterの固定IDには数値のユーザーIDを指定してください。" },
	);
export type AuthorAccountInput = ark.Output<typeof authorAccountInputSchema>;

/** Author input supporting account arrays and legacy top-level account fields. */
const newAuthorFields = ark.object({
	name: ark.string().trim().min(1),
	accounts: ark.array(authorAccountInputSchema).max(100).optional(),
	accountId: ark.string().trim().min(1).nullable().optional(),
	platform: authorPlatformSchema.optional(),
	remoteId: ark.string().trim().min(1).nullable().optional(),
	profileUrl: ark.url().nullable().optional(),
	observedAt: ark.coerce.date().optional(),
});
function authorInput<O extends ark.Output<typeof newAuthorFields>, I>(
	fields: ark.Schema<O, I>,
) {
	return fields
		.refine(
			(value) => !value.remoteId || Boolean(value.platform && value.accountId),
			{
				error: "固定IDにはプラットフォームとユーザー名が必要です。",
			},
		)
		.refine(
			(value) =>
				value.platform !== "twitter" ||
				!value.remoteId ||
				/^[0-9]+$/.test(value.remoteId),
			{
				error: "Twitterの固定IDには数値のユーザーIDを指定してください。",
			},
		);
}
export const newAuthorSchema = authorInput(newAuthorFields);
export const importedAuthorSchema = authorInput(
	newAuthorFields.extend({ id: ark.uuid().optional() }),
);
export type NewAuthor = ark.Output<typeof newAuthorSchema>;

export const authorMediaListInputSchema = ark.object({
	authorId: ark.uuid(),
	mediaSourceId: ark.uuid().optional(),
	offset: ark.number().int().min(0).default(0),
	limit: ark.number().int().min(1).max(100).default(50),
});
export type AuthorMediaListInput = ark.Output<
	typeof authorMediaListInputSchema
>;
export const authorMediaSchema = ark.object({
	id: ark.uuid(),
	mediaSourceId: ark.uuid(),
	fileName: ark.string(),
	modifiedAt: ark.coerce.date(),
	authors: ark.array(authorSchema),
	sourceUrls: ark.array(ark.string()),
});
export type AuthorMedia = ark.Output<typeof authorMediaSchema>;
export const authorMediaPageSchema = ark.object({
	items: ark.array(authorMediaSchema),
	total: ark.number().int(),
});
export type AuthorMediaPage = ark.Output<typeof authorMediaPageSchema>;
/** Replaces or removes an author on 1–100 media items; source and target must differ. */
export const correctMediaAuthorsSchema = ark
	.object({
		mediaIds: ark.array(ark.uuid()).min(1).max(100),
		sourceAuthorId: ark.uuid(),
		targetAuthorId: ark.uuid().nullable(),
	})
	.refine((value) => value.sourceAuthorId !== value.targetAuthorId, {
		error: "修正前後の作者を別々に指定してください。",
	});
export type CorrectMediaAuthorsInput = ark.Output<
	typeof correctMediaAuthorsSchema
>;
/** Identifies distinct source and target authors for a merge. */
export const mergeAuthorsSchema = ark
	.object({ sourceAuthorId: ark.uuid(), targetAuthorId: ark.uuid() })
	.refine((value) => value.sourceAuthorId !== value.targetAuthorId, {
		error: "統合前後の作者を別々に指定してください。",
	});
export type MergeAuthorsInput = ark.Output<typeof mergeAuthorsSchema>;
export const updateAuthorNameSchema = ark.object({
	id: ark.uuid(),
	name: ark.string().trim().min(1),
});
export const authorChangeResultSchema = ark.object({
	changedCount: ark.number().int().min(0),
});
