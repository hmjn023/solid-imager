const { createReadStream, createWriteStream } = require("node:fs");
const { createInterface } = require("node:readline");

// The parent checks method signatures before serializing to this private pipe.
// A literal require lets Bun include the native binding in the executable.
const native =
	/** @type {Record<string, (...args: unknown[]) => Promise<unknown>>} */ (
		typeof Bun !== "undefined" && Bun.isStandaloneExecutable
			? require("./_libs/dghs-imgutils-rs/index.js")
			: require(process.argv[2])
	);
const replies = createWriteStream(null, { fd: 3 });
const lines = createInterface({ input: createReadStream(null, { fd: 0 }) });
lines.on("close", () => process.exit(0));
lines.on("line", (line) => {
	void respond(line);
});

/** @param {string} line */
async function respond(line) {
	const { id, method, args } =
		/** @type {{id: number, method: string, args: unknown[]}} */ (
			JSON.parse(line)
		);
	try {
		const segment = method === "segmentPngBase64";
		const value = await native[segment ? "segmentRgbaWithIsnetis" : method](
			...args,
		);
		// Avoid serializing PNG bytes as a JSON array of numbers.
		const result =
			segment && Array.isArray(value)
				? Buffer.from(value).toString("base64")
				: value;
		replies.write(JSON.stringify({ id, value: result }) + "\n");
	} catch (error) {
		replies.write(
			JSON.stringify({
				id,
				error: error instanceof Error ? error.message : String(error),
			}) + "\n",
		);
	}
}
