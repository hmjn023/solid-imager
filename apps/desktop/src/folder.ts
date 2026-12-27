import type {
	AppContractClient,
	DesktopBridge,
} from "@solid-imager/core/contract";
import { localConnectionSchema } from "@solid-imager/core/sources";
import { realpath, stat } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";

/** Only the native picker can supply a path. The renderer can request a dialog but cannot choose its result. */
export function createFolderRegistration(
	sources: Pick<AppContractClient["sources"], "list" | "create">,
	select: () => Promise<string[]>,
): DesktopBridge["addLocalFolder"] {
	let pending = false;
	return async () => {
		if (pending) return "cancelled";
		pending = true;
		try {
			const [selected] = await select();
			if (!selected) return "cancelled";
			if (!isAbsolute(selected)) return "failed";
			const path = await realpath(selected);
			if (!(await stat(path)).isDirectory()) return "failed";
			for (const source of await sources.list()) {
				if (source.type !== "local") continue;
				const saved = localConnectionSchema.assert(source.connectionInfo).path;
				if (
					saved === path ||
					(await realpath(saved).catch(() => null)) === path
				)
					return "existing";
			}
			// sources.create starts monitoring before the initial scan.
			await sources.create({
				name: basename(path) || path,
				description: null,
				type: "local",
				connectionInfo: { path },
			});
			return "added";
		} catch {
			return "failed";
		} finally {
			pending = false;
		}
	};
}
