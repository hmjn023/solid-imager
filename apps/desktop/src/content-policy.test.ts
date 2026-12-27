import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { danbooruMediaUrlSchema } from "@solid-imager/core/danbooru";

const html = readFileSync(
	new URL("../electrobun.html", import.meta.url),
	"utf8",
);
const policy = html.match(
	/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/,
)?.[1];
function sources(name: string) {
	return policy
		?.split(";")
		.map((item) => item.trim().split(/\s+/))
		.find((parts) => parts[0] === name)
		?.slice(1);
}

it.each(["img-src", "media-src"])(
	"permits Danbooru previews without opening %s to all HTTPS hosts",
	(directive) => {
		const hosts = sources(directive);
		for (const origin of ["https://donmai.us", "https://*.donmai.us"]) {
			expect(
				danbooruMediaUrlSchema.allows(
					origin.replace("*", "cdn") + "/original/fixture.jpg",
				),
			).toBe(true);
			expect(hosts).toContain(origin);
		}
		expect(hosts).not.toContain("https:");
		expect(hosts).not.toContain("*");
	},
);
it.each(["https://pbs.twimg.com", "https://downloads.fanbox.cc"])(
	"allows %s only for import images, never scripts or video",
	(origin) => {
		expect(sources("img-src")).toContain(origin);
		for (const key of ["script-src", "media-src"])
			expect(sources(key)).not.toContain(origin);
	},
);
it("permits HTTPS URL imports while keeping scripts local and refusing plain HTTP remote connections", () => {
	expect(sources("connect-src")).toContain("https:");
	expect(sources("connect-src")).not.toContain("http:");
	expect(sources("script-src")).toEqual(["'self'"]);
	expect(html).toContain('name="referrer" content="no-referrer"');
});
