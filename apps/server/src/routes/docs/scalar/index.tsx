import "@solid-imager/core/ark-config";
import { isSafeRecord } from "@solid-imager/core/primitives";
import { createFileRoute } from "@tanstack/solid-router";
import page from "~/infrastructure/api/scalar.html?raw";
import openApi from "../../../../public/openapi.json?raw";
import { type } from "arktype";
import { createServerOnlyFn } from "@tanstack/solid-start";

const openApiOutlineSchema = type({
	info: {
		title: "string",
		version: "string",
		description: "string",
	},
	paths: type({
		"+": "ignore",
		"[string]": type({
			"+": "ignore",
			"[string]": "unknown",
		}).narrow(isSafeRecord),
	}).narrow(isSafeRecord),
});

const render = createServerOnlyFn(() => {
	const document = JSON.parse(openApi);
	const outline = openApiOutlineSchema.assert(document);
	const methods = new Set([
		"get",
		"put",
		"post",
		"delete",
		"options",
		"head",
		"patch",
		"trace",
	]);
	const operations = Object.entries(outline.paths)
		.flatMap(([path, item]) =>
			Object.keys(item)
				.filter((method) => methods.has(method))
				.map(
					(method) =>
						`<li><code>${method.toUpperCase()} ${Bun.escapeHTML(path)}</code></li>`,
				),
		)
		.join("");
	return page
		.replace("<!--OPENAPI_JSON-->", () =>
			JSON.stringify(document).replaceAll("<", "\\u003c"),
		)
		.replace(
			"<!--OPENAPI_OUTLINE-->",
			() =>
				`<h1>${Bun.escapeHTML(outline.info.title)}</h1>
		<p>${Bun.escapeHTML(outline.info.description)} · ${Bun.escapeHTML(outline.info.version)}</p>
		<details><summary>API operations</summary><ul>${operations}</ul></details>`,
		);
});
let html: string | undefined;

export const Route = createFileRoute("/docs/scalar/")({
	server: {
		handlers: {
			GET: () =>
				new Response((html ??= render()), {
					headers: { "content-type": "text/html; charset=utf-8" },
				}),
		},
	},
});
