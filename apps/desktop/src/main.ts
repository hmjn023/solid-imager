import { quit } from "electrobun/bun/utils";
import { probe } from "./index";
import { join } from "node:path";
import { homedir } from "node:os";

const dir = join(homedir(), ".solid-imager-probe");
try {
	const result = await probe(dir);
	console.log(JSON.stringify(result));
	await Bun.write(join(dir, "result.json"), JSON.stringify(result));
	quit();
} catch (error) {
	console.error(error);
	quit(1);
}
