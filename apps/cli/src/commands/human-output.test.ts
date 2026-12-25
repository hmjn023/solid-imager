import { Cli } from "incur";
import { expect, it, vi } from "vitest";
import { renderStatus, renderDump, renderSearch } from "./human-output";
import { mediaCmd } from "./media";

const result = vi.hoisted(() => ({
	total: 2,
	media: [
		{
			id: "22222222-2222-4222-8222-222222222222",
			fileName: "海\n\x1b[31m.png",
			mediaType: "image",
			width: 800,
			height: 600,
			description: "raw only",
		},
	],
}));
vi.mock("../orpc-client", () => ({
	getClient: () => ({ media: { search: async () => result } }),
}));

it("formats a TTY without changing JSON or piped search data", async () => {
	const cli = Cli.create("imager-cli").command(mediaCmd);
	const original = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
	async function run(tty: boolean, ...args: string[]) {
		Object.defineProperty(process.stdout, "isTTY", {
			configurable: true,
			value: tty,
		});
		let text = "";
		await cli.serve(["media", "search", ...args], {
			stdout: (chunk) => {
				text += chunk;
			},
			exit: (code) => expect(code).toBe(0),
		});
		return text;
	}
	try {
		const human = await run(true);
		expect(human).toContain("1 shown of 2");
		expect(human).toContain("800×600");
		expect(human).toContain("海  [31m.png");
		expect(JSON.parse(await run(true, "--json"))).toEqual({
			items: result.media,
			total: 2,
		});
		expect(await run(false)).toContain("raw only");
	} finally {
		if (original) Object.defineProperty(process.stdout, "isTTY", original);
		else Reflect.deleteProperty(process.stdout, "isTTY");
	}
});
it("handles empty pages, zero latency and unusual paths", () => {
	expect(renderSearch({ total: 5, items: [] })).toBe("Media: 0 shown of 5");
	expect(renderStatus({ details: { mode: "remote", latencyMs: 0 } })).toBe(
		"AI online (remote) · 0 ms",
	);
	expect(renderStatus({ details: { mode: "local", latencyMs: null } })).toBe(
		"AI online (local)",
	);
	expect(renderDump({ format: "sql", file: "dir/one\rtwo.sql" })).toBe(
		"SQL dump saved to dir/one two.sql",
	);
});
