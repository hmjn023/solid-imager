import "../../ark.config";
import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { type } from "arktype";
import { uuidSchema } from "../shared/primitives";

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
			type({
				sourceId: uuidSchema,
				path: "string = ''",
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
			type({
				sourceId: uuidSchema,
				path: "string",
				name: "string",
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
			type({
				sourceId: uuidSchema,
				path: "string",
				"force?": "boolean",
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
			type({
				sourceId: uuidSchema,
				oldPath: "string",
				newPath: "string",
			}),
		),
};
