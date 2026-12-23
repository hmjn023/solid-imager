import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import * as ark from "../../validation";

export const directoriesContract = {
	list: oc
		.meta(
			openapi({
				method: "GET",
				path: "/sources/{sourceId}/directories",
				tags: ["Directories"],
				summary: "ディレクトリ一覧取得",
				description:
					"メディアソース内の指定パスにあるサブディレクトリを一覧で取得します。パスを空にするとソース直下を返します。",
			}),
		)
		.input(
			ark.object({
				sourceId: ark.uuid(),
				path: ark.string().default(""),
			}),
		),

	create: oc
		.meta(
			openapi({
				method: "POST",
				path: "/sources/{sourceId}/directories",
				tags: ["Directories"],
				summary: "ディレクトリ作成",
				description:
					"指定したメディアソース内のパスに新しいディレクトリを作成します。",
			}),
		)
		.input(
			ark.object({
				sourceId: ark.uuid(),
				path: ark.string(),
				name: ark.string(),
			}),
		),

	delete: oc
		.meta(
			openapi({
				method: "DELETE",
				path: "/sources/{sourceId}/directories",
				tags: ["Directories"],
				summary: "ディレクトリ削除",
				description:
					"メディアソース内の指定ディレクトリを削除します。forceを指定すると、空でないディレクトリも削除対象にします。",
			}),
		)
		.input(
			ark.object({
				sourceId: ark.uuid(),
				path: ark.string(),
				force: ark.boolean().optional(),
			}),
		),

	rename: oc
		.meta(
			openapi({
				method: "PATCH",
				path: "/sources/{sourceId}/directories",
				tags: ["Directories"],
				summary: "ディレクトリ移動または名前変更",
				description:
					"メディアソース内のディレクトリをoldPathからnewPathへ移動または名前変更します。",
			}),
		)
		.input(
			ark.object({
				sourceId: ark.uuid(),
				oldPath: ark.string(),
				newPath: ark.string(),
			}),
		),
};
