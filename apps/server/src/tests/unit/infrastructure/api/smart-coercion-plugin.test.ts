import "@solid-imager/core/ark-config";
import { openapi } from "@orpc/openapi";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { implement, os } from "@orpc/server";
import { aiContract } from "@solid-imager/core/contract";
import { mediaSearchRequestSchema } from "@solid-imager/core/media";
import { fileSchema, strictDateSchema } from "@solid-imager/core/primitives";
import { type } from "arktype";
import { expect, it, vi } from "vitest";
import { schemaConverter } from "@solid-imager/backend/api/schema-converter";
import { LazySmartCoercionHandlerPlugin } from "~/infrastructure/api/smart-coercion-plugin";

function createTestHandler(callbacks?: {
	onSearch?: (input: unknown) => void;
	onDetect?: (input: unknown) => void;
	onMultipartBool?: (input: { file: File; transparent: boolean }) => void;
}) {
	const router = {
		search: os
			.meta(openapi({ method: "POST", path: "/search" }))
			.input(mediaSearchRequestSchema)
			.handler(({ input }) => {
				callbacks?.onSearch?.(input);
				return { ok: true, input };
			}),
		list: os
			.meta(openapi({ method: "GET", path: "/list" }))
			.input(
				type({
					"limit?": "1 <= number.integer <= 9007199254740991",
					"active?": "boolean",
				}),
			)
			.handler(({ input }) => ({ input })),
		dateInput: os
			.meta(openapi({ method: "POST", path: "/date-input" }))
			.input(
				type({
					when: strictDateSchema,
				}),
			)
			.handler(({ input }) => ({
				isDate: input.when instanceof Date,
				iso: input.when.toISOString(),
			})),
		detectAndCropCharacters: implement(
			aiContract,
		).detectAndCropCharacters.handler(({ input }) => {
			callbacks?.onDetect?.(input);
			return { detections: [] };
		}),
		multipartBool: os
			.meta(openapi({ method: "POST", path: "/multipart-bool" }))
			.input(
				type({
					file: fileSchema,
					transparent: "boolean",
				}),
			)
			.handler(({ input }) => {
				callbacks?.onMultipartBool?.(input);
				return { transparent: input.transparent };
			}),
	};
	return new OpenAPIHandler(router, {
		plugins: [
			new LazySmartCoercionHandlerPlugin({
				converters: [schemaConverter],
			}),
		],
	});
}

it("accepts typed JSON bodies directly, coerces stringified inputs, and returns HTTP 400 on uncoercible objects", async () => {
	const onSearch = vi.fn();
	const handler = createTestHandler({ onSearch });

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

	const uncoercible = await handler.handle(
		new Request("http://localhost/search", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ limit: { toString: 1 } }),
		}),
		{ context: {} },
	);
	expect(uncoercible.response?.status).toBe(400);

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

it("handles multipart transparent string 'false' on both direct union transforms and coercion retries", async () => {
	const onDetect = vi.fn();
	const onMultipartBool = vi.fn();
	const handler = createTestHandler({ onDetect, onMultipartBool });

	const formFalse = new FormData();
	formFalse.append(
		"file",
		new File(["png"], "sample.png", { type: "image/png" }),
	);
	formFalse.append("transparent", "false");
	const detectFalse = await handler.handle(
		new Request("http://localhost/ai/character-crops", {
			method: "POST",
			body: formFalse,
		}),
		{ context: {} },
	);
	expect(detectFalse.response?.status).toBe(200);
	expect(onDetect).toHaveBeenLastCalledWith(
		expect.objectContaining({ transparent: false }),
	);

	const formTrue = new FormData();
	formTrue.append(
		"file",
		new File(["png"], "sample.png", { type: "image/png" }),
	);
	formTrue.append("transparent", "true");
	const detectTrue = await handler.handle(
		new Request("http://localhost/ai/character-crops", {
			method: "POST",
			body: formTrue,
		}),
		{ context: {} },
	);
	expect(detectTrue.response?.status).toBe(200);
	expect(onDetect).toHaveBeenLastCalledWith(
		expect.objectContaining({ transparent: true }),
	);

	const retryForm = new FormData();
	retryForm.append(
		"file",
		new File(["png"], "sample.png", { type: "image/png" }),
	);
	retryForm.append("transparent", "false");
	const retryRes = await handler.handle(
		new Request("http://localhost/multipart-bool", {
			method: "POST",
			body: retryForm,
		}),
		{ context: {} },
	);
	expect(retryRes.response?.status).toBe(200);
	expect(await retryRes.response?.json()).toEqual({ transparent: false });
	expect(onMultipartBool).toHaveBeenCalledWith(
		expect.objectContaining({ transparent: false }),
	);
});
