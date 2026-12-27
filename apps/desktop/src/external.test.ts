import { it, expect } from "vitest";
import { permittedExternal } from "./external";
it("only opens Pixiv login and X account verification links", () => {
	const profile =
		"https://x.com/example_1#solid-imager-account-verification=" +
		crypto.randomUUID();
	expect(permittedExternal(profile)).toBe(true);
	expect(permittedExternal("https://accounts.pixiv.net/login")).toBe(true);
	for (const value of [
		null,
		"file:///home",
		"https://accounts.pixiv.net/login?redirect=other",
		profile + "!",
		profile.replace("x.com", "x.com.example.org"),
		profile.replace("example_1", "foo/bar"),
	])
		expect(permittedExternal(value)).toBe(false);
});
