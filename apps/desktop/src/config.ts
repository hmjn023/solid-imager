import { resolveConfigPath } from "@solid-imager/backend/runtime-paths";
import { constants, existsSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

export async function migrateDesktopConfig(directory: string) {
	// Explicit instance paths belong to the caller, even on first launch.
	if (
		process.env.CONFIG_PATH ||
		isAbsolute(process.env.SOLID_IMAGER_HOME ?? "")
	)
		return;
	const legacy = join(directory, "config.json");
	const target = resolveConfigPath();
	if (!existsSync(legacy) || existsSync(target)) return;
	await mkdir(dirname(target), { recursive: true, mode: 0o700 });
	try {
		await copyFile(legacy, target, constants.COPYFILE_EXCL);
	} catch (error) {
		// The standalone server may have initialized its config concurrently.
		if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
			throw error;
	}
}
