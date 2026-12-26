import { OpenAPISerializer } from "@orpc/openapi";
import { ORPCError } from "@orpc/server";
import { describe, expect, it, vi } from "vitest";
import { FastOpenAPISerializer } from "~/infrastructure/api/fast-openapi-serializer";

const standard = new OpenAPISerializer();
const date = new Date("2026-01-15T12:00:00.000Z");

describe.each([true, false])(
	"FastOpenAPISerializer standalone=%s",
	(standalone) => {
		const fast = new FastOpenAPISerializer(standalone);

		it("preserves the JSON body and only clones plain trees under JIT", () => {
			const shared = { date, omitted: undefined };
			const tree = {
				shared,
				nested: [shared, undefined, null, false, 42, "ok"],
			};
			for (const value of [undefined, null, date, tree, tree.nested]) {
				expect(JSON.stringify(fast.serialize(value))).toBe(
					JSON.stringify(standard.serialize(value)),
				);
			}
			if (standalone) expect(fast.serialize(tree)).toBe(tree);
			else
				expect(fast.serialize(tree)).toStrictEqual({
					shared: { date: date.toISOString() },
					nested: [{ date: date.toISOString() }, null, null, false, 42, "ok"],
				});
		});

		it("does not read getters twice when serializing objects or arrays", () => {
			for (const container of [{}, []]) {
				let reads = 0;
				Object.defineProperty(container, "0", {
					enumerable: true,
					get: () => ++reads,
				});
				expect(JSON.stringify(fast.serialize(container))).toBe(
					Array.isArray(container) ? "[1]" : '{"0":1}',
				);
				expect(reads).toBe(1);
			}
		});

		it("uses oRPC for non-JSON values anywhere in the tree", () => {
			class Custom {
				created = date;
			}
			using fallback = vi.spyOn(OpenAPISerializer.prototype, "serialize");
			for (const value of [
				new Date(Number.NaN),
				Number.NaN,
				Infinity,
				-Infinity,
				42n,
				new Map([["created", date]]),
				new Set([date]),
				new URL("https://example.com"),
				/test/,
				new Custom(),
				new ReadableStream(),
				{ toJSON: () => "custom" },
				JSON.parse('{"__proto__":{"key":1}}'),
			]) {
				const input = { nested: [value] };
				const expected = standard.serialize(input);
				fallback.mockClear();
				expect(fast.serialize(input)).toEqual(expected);
				expect(fallback).toHaveBeenCalledOnce();
			}
		});

		it("preserves streams, blobs, multipart fields and explicit form encoding", () => {
			for (const body of [
				new ReadableStream(),
				new Blob(["abc"]),
				new File(["abc"], "test.txt"),
			]) {
				expect(fast.serialize(body)).toBe(standard.serialize(body));
			}
			for (const data of [
				{ file: new File(["abc"], "test.txt"), date },
				{ date },
			]) {
				const options = { asFormData: !("file" in data) };
				const actual = fast.serialize(data, options);
				const expected = standard.serialize(data, options);
				expect(actual).toBeInstanceOf(FormData);
				if (actual instanceof FormData && expected instanceof FormData)
					expect([...actual.entries()]).toEqual([...expected.entries()]);
			}
		});

		it("delegates iterators and cycles to oRPC", () => {
			async function* events() {
				yield { date };
			}
			const iterator = events();
			const cycle: unknown[] = [];
			cycle.push(cycle);
			using fallback = vi
				.spyOn(OpenAPISerializer.prototype, "serialize")
				.mockReturnValue("delegated");
			expect(fast.serialize(iterator)).toBe("delegated");
			expect(fast.serialize(cycle)).toBe("delegated");
			expect(fallback).toHaveBeenCalledTimes(2);
		});

		it("preserves structured error and header metadata", () => {
			const error = new ORPCError("BAD_REQUEST", {
				message: "invalid",
				data: { date },
			});
			const response = {
				status: 400,
				headers: { "x-trace": "abc", "set-cookie": ["a", "b"] },
				body: error.toJSON(),
			};
			expect(JSON.stringify(fast.serialize(response))).toBe(
				JSON.stringify(standard.serialize(response)),
			);
		});
	},
);
