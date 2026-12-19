import { expect, it } from "vitest";
import { resolveRemoteAiUrl } from "./ai-url";

it.each([
	undefined,
	"  ",
	"invalid url",
	"http://LOCALHOST:3000",
	"http://127.0.0.1",
	"http://[::1]:3000",
	"http://0.0.0.0",
])("keeps local file access for %s", (url) => {
	expect(resolveRemoteAiUrl(url)).toBeUndefined();
});

it.each(["https://ai.example.org/proxy/", "http://192.168.1.2:3000"])(
	"preserves the configured remote endpoint %s",
	(url) => {
		expect(resolveRemoteAiUrl(` ${url} `)).toBe(url);
	},
);
