import { OutputSchema } from "./output-schema";
import { ipOutput, ipListOutput } from "./entity-output";
import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import { z } from "zod";
import { ipSchema } from "../ips/schemas";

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
		.output(new OutputSchema(z.array(ipSchema), ipListOutput)),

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
		.input(z.object({ id: z.uuid() }))
		.output(new OutputSchema(ipSchema, ipOutput)),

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
			z.object({
				name: z.string(),
				description: z.string().optional(),
			}),
		)
		.output(new OutputSchema(ipSchema, ipOutput)),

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
			z.object({
				id: z.uuid(),
				data: z.object({
					name: z.string().optional(),
					description: z.string().optional(),
				}),
			}),
		)
		.output(new OutputSchema(ipSchema, ipOutput)),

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
		.input(z.object({ id: z.uuid() })),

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
		.input(z.object({ mediaId: z.uuid() }))
		.output(new OutputSchema(z.array(ipSchema), ipListOutput)),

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
			z.object({
				mediaId: z.uuid(),
				ipId: z.uuid(),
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
			z.object({
				mediaId: z.uuid(),
				ipId: z.uuid(),
			}),
		),
};
