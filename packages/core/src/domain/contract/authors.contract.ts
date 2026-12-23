import { OutputSchema } from "./output-schema";
import {
	authorOutput,
	authorListOutput,
	authorMediaPageOutput,
	authorChangeOutput,
} from "../authors/author-output";
import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import {
	authorSchema,
	newAuthorSchema,
	authorMediaListInputSchema,
	authorMediaPageSchema,
	correctMediaAuthorsSchema,
	mergeAuthorsSchema,
	updateAuthorNameSchema,
	authorChangeResultSchema,
	beginAuthorAccountVerificationSchema,
	authorAccountVerificationIdSchema,
	submitAuthorAccountVerificationSchema,
	authorAccountVerificationSchema,
} from "../authors/schemas";

const authorProcedure = oc.errors({
	CONFLICT: {
		message: "作者情報に競合があります。確認して一覧を再取得してください。",
	},
	NOT_FOUND: { message: "対象の作者が見つかりません。" },
});

export const authorsContract = {
	beginAccountVerification: authorProcedure
		.meta(
			openapi({
				method: "POST",
				path: "/authors/account-verifications",
				tags: ["Authors"],
				summary: "現在のXユーザー名でプロフィール確認を開始",
			}),
		)
		.input(beginAuthorAccountVerificationSchema)
		.output(authorAccountVerificationSchema),
	getAccountVerification: authorProcedure
		.meta(
			openapi({
				method: "GET",
				path: "/authors/account-verifications/{verificationId}",
				tags: ["Authors"],
				summary: "Xプロフィールの取得結果を確認",
			}),
		)
		.input(authorAccountVerificationIdSchema)
		.output(authorAccountVerificationSchema),
	submitAccountVerification: authorProcedure
		.meta(
			openapi({
				method: "PUT",
				path: "/authors/account-verifications/{verificationId}/profile",
				tags: ["Authors"],
				summary: "xtracterからプロフィール確認結果を送信",
				description: "取得結果を仮保存します。作者情報は変更しません。",
			}),
		)
		.input(submitAuthorAccountVerificationSchema)
		.output(authorAccountVerificationSchema),
	confirmAccountVerification: authorProcedure
		.meta(
			openapi({
				method: "POST",
				path: "/authors/account-verifications/{verificationId}/confirm",
				tags: ["Authors"],
				summary: "同じアカウントと手動確認して固定IDを登録",
				description:
					"確認開始時のアカウントが変更されていないことを検証し、以降の取り込みを固定IDで照合します。",
			}),
		)
		.input(authorAccountVerificationIdSchema)
		.output(new OutputSchema(authorSchema, authorOutput)),
	list: authorProcedure
		.meta(
			openapi({
				method: "GET",
				path: "/authors",
				tags: ["Authors"],
				summary: "作者一覧取得",
				description: "外部アカウントを含む作者一覧を取得します。",
			}),
		)
		.output(new OutputSchema(authorSchema.array(), authorListOutput)),
	create: authorProcedure
		.meta(
			openapi({
				method: "POST",
				path: "/authors",
				tags: ["Authors"],
				summary: "作者登録",
			}),
		)
		.input(newAuthorSchema)
		.output(new OutputSchema(authorSchema, authorOutput)),
	updateName: authorProcedure
		.meta(
			openapi({
				method: "PATCH",
				path: "/authors/{id}",
				tags: ["Authors"],
				summary: "作者の管理名を更新",
			}),
		)
		.input(updateAuthorNameSchema)
		.output(new OutputSchema(authorSchema, authorOutput)),
	listMedia: authorProcedure
		.meta(
			openapi({
				method: "GET",
				path: "/authors/{authorId}/media",
				tags: ["Authors"],
				summary: "作者に紐づくメディアを確認",
			}),
		)
		.input(authorMediaListInputSchema)
		.output(new OutputSchema(authorMediaPageSchema, authorMediaPageOutput)),
	correctMedia: authorProcedure
		.meta(
			openapi({
				method: "PATCH",
				path: "/media/authors",
				tags: ["Authors"],
				summary: "選択したメディアの作者を修正",
				description: "指定した作者だけを付け替え、他の作者は維持します。",
			}),
		)
		.input(correctMediaAuthorsSchema)
		.output(new OutputSchema(authorChangeResultSchema, authorChangeOutput)),
	merge: authorProcedure
		.meta(
			openapi({
				method: "POST",
				path: "/authors/merge",
				tags: ["Authors"],
				summary: "同一人物と確認した作者を統合",
				description:
					"元作者の全メディア・外部アカウント・タグを移して元作者を削除します。",
			}),
		)
		.input(mergeAuthorsSchema)
		.output(new OutputSchema(authorChangeResultSchema, authorChangeOutput)),
};
