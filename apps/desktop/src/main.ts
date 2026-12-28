import { createTranslator } from "@solid-imager/i18n";
import { isRecord } from "@solid-imager/core/utils";
import { DESKTOP_PORT } from "./ipc";
import { quit, showMessageBox } from "electrobun/bun/utils";
import { removeObsoleteCefLinks } from "./cef-links";
import { runDesktop } from "./index";
import { realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { homedir, tmpdir } from "node:os";

async function dataDirectory(verify: boolean) {
	if (!verify) return join(homedir(), ".solid-imager-probe");
	const root = await realpath(process.env.SOLID_IMAGER_VERIFY_ROOT ?? "");
	if (
		dirname(root) !== (await realpath(tmpdir())) ||
		!/^solid-imager-probe-[a-zA-Z0-9]+$/.test(basename(root))
	)
		throw new Error("Expected an isolated verification directory");
	return join(root, ".solid-imager-probe");
}
try {
	if (process.env.SOLID_IMAGER_CEF === "1" && process.platform === "linux") {
		const bin = join(import.meta.dir, "../../../bin");
		if (join(bin, "bun") === process.execPath) removeObsoleteCefLinks(bin);
	}
	const verify = process.env.SOLID_IMAGER_VERIFY === "1";
	const dir = await dataDirectory(verify);
	const result = await runDesktop(dir, verify);
	if (result) {
		console.log(JSON.stringify(result));
		await Bun.write(join(dir, "result.json"), JSON.stringify(result));
	}
	quit();
} catch (error) {
	console.error(error);
	if (
		process.env.SOLID_IMAGER_VERIFY !== "1" &&
		isRecord(error) &&
		error.code === "EADDRINUSE"
	) {
		const translate = createTranslator(
			Intl.DateTimeFormat().resolvedOptions().locale.startsWith("ja")
				? "ja"
				: "en",
		);
		await showMessageBox({
			type: "error",
			title: "Solid Imager",
			message: translate("desktop.portInUse", { port: DESKTOP_PORT }),
		});
	}
	quit(1);
}
