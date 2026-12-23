import { openapi } from "@orpc/openapi";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { os } from "@orpc/server";
import { mediaSearchRequestSchema } from "@solid-imager/core/media";
import * as ark from "@solid-imager/core/validation";
import { expect, it, vi } from "vitest";
import { schemaConverter } from "~/infrastructure/api/schema-converter";
import { LazySmartCoercionHandlerPlugin } from "~/infrastructure/api/smart-coercion-plugin";

function createTestHandler(onSearch?: (input: unknown) => void) {
	const router = {
		search: os
			.meta(openapi({ method: "POST", path: "/search" }))
			.input(mediaSearchRequestSchema)
			.handler(({ input }) => {
				onSearch?.(input);
				return { ok: true, input };
			}),
		list: os
			.meta(openapi({ method: "GET", path: "/list" }))
			.input(
				ark.object({
					limit: ark.number().int().positive().optional(),
					active: ark.boolean().optional(),
				}),
			)
			.handler(({ input }) => ({ input })),
		dateInput: os
			.meta(openapi({ method: "POST", path: "/date-input" }))
			.input(
				ark.object({
					when: ark.date(),
				}),
			)
			.handler(({ input }) => ({
				isDate: input.when instanceof Date,
				iso: input.when.toISOString(),
			})),
	};
	return new OpenAPIHandler(router, {
		plugins: [
			new LazySmartCoercionHandlerPlugin({
				converters: [schemaConverter],
			}),
		],
	});
}

it("accepts typed JSON bodies directly and still coerces stringified query and JSON inputs", async () => {
	const onSearch = vi.fn();
	const handler = createTestHandler(onSearch);

	const direct = await handler.handle(
		new Request("http://localhost/search", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				limit: 32,
				offset: 0,
				condition: {
					type: "group",
					operator: "and",
					children: [
						{
							type: "criterion",
							target: "tag",
							operator: "equals",
							value: "sky",
						},
					],
				},
			}),
		}),
		{ context: {} },
	);
	expect(direct.response?.status).toBe(200);
	expect(await direct.response?.json()).toMatchObject({
		ok: true,
		input: { limit: 32, offset: 0 },
	});

	const queryCoerced = await handler.handle(
		new Request("http://localhost/list?limit=25&active=true", {
			method: "GET",
		}),
		{ context: {} },
	);
	expect(queryCoerced.response?.status).toBe(200);
	expect(await queryCoerced.response?.json()).toEqual({
		input: { limit: 25, active: true },
	});

	const jsonCoerced = await handler.handle(
		new Request("http://localhost/search", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				limit: "12",
				offset: "0",
			}),
		}),
		{ context: {} },
	);
	expect(jsonCoerced.response?.status).toBe(200);
	expect(await jsonCoerced.response?.json()).toMatchObject({
		ok: true,
		input: { limit: 12, offset: 0 },
	});

	const invalid = await handler.handle(
		new Request("http://localhost/list?limit=not-a-number", {
			method: "GET",
		}),
		{ context: {} },
	);
	expect(invalid.response?.status).toBe(400);
	expect(onSearch).toHaveBeenCalledTimes(2);
});

it("keeps eager coercion when a schema contains x-native-type metadata", async () => {
	const handler = createTestHandler();
	const res = await handler.handle(
		new Request("http://localhost/date-input", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ when: "2026-01-01T00:00:00.000Z" }),
		}),
		{ context: {} },
	);
	expect(res.response?.status).toBe(200);
	expect(await res.response?.json()).toEqual({
		isDate: true,
		iso: "2026-01-01T00:00:00.000Z",
	});
});
