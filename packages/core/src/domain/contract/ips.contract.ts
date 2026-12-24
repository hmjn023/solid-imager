import "../../ark.config";
import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import { type } from "arktype";
import { ipSchema } from "../ips/schemas";
import { uuidSchema } from "../shared/primitives";

export const ipsContract = {
	list: oc
		.meta(
			openapi({
				method: "GET",
				path: "/ips",
				tags: ["IPs"],
				summary: "IP一覧取得",
				description: "登録済みのIPを一覧で取得します。",
			}),
		)
		.output(ipSchema.array()),

	get: oc
		.meta(
			openapi({
				method: "GET",
				path: "/ips/{id}",
				tags: ["IPs"],
				summary: "IP取得",
				description: "UUIDで指定したIPの情報を取得します。",
			}),
		)
		.input(type({ id: uuidSchema }))
		.output(ipSchema),

	create: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ips",
				tags: ["IPs"],
				summary: "IP作成",
				description: "新しいIPを登録します。",
			}),
		)
		.input(
			type({
				name: "string",
				"description?": "string",
			}),
		)
		.output(ipSchema),

	update: oc
		.meta(
			openapi({
				method: "PATCH",
				path: "/ips/{id}",
				tags: ["IPs"],
				summary: "IP更新",
				description: "UUIDで指定したIPの情報を更新します。",
			}),
		)
		.input(
			type({
				id: uuidSchema,
				data: {
					"name?": "string",
					"description?": "string",
				},
			}),
		)
		.output(ipSchema),

	delete: oc
		.meta(
			openapi({
				method: "DELETE",
				path: "/ips/{id}",
				tags: ["IPs"],
				summary: "IP削除",
				description: "UUIDで指定したIPを削除します。",
			}),
		)
		.input(type({ id: uuidSchema })),

	listForMedia: oc
		.meta(
			openapi({
				method: "GET",
				path: "/media/{mediaId}/ips",
				tags: ["IPs"],
				summary: "メディアのIP一覧取得",
				description:
					"指定したメディアに関連付けられているIPを一覧で取得します。",
			}),
		)
		.input(type({ mediaId: uuidSchema }))
		.output(ipSchema.array()),

	addToMedia: oc
		.meta(
			openapi({
				method: "PUT",
				path: "/media/{mediaId}/ips/{ipId}",
				tags: ["IPs"],
				summary: "メディアにIPを追加",
				description: "指定したIPをメディアに関連付けます。",
			}),
		)
		.input(
			type({
				mediaId: uuidSchema,
				ipId: uuidSchema,
			}),
		),

	removeFromMedia: oc
		.meta(
			openapi({
				method: "DELETE",
				path: "/media/{mediaId}/ips/{ipId}",
				tags: ["IPs"],
				summary: "メディアからIPを削除",
				description: "指定したIPとメディアの関連付けを解除します。",
			}),
		)
		.input(
			type({
				mediaId: uuidSchema,
				ipId: uuidSchema,
			}),
		),
};
