import { execFile } from "node:child_process";
import { promisify } from "node:util";
const launch = promisify(execFile);

export function permittedExternal(url: unknown): url is string {
	return (
		typeof url === "string" &&
		(url === "https://accounts.pixiv.net/login" ||
			/^https:\/\/x\.com\/[a-zA-Z0-9_]{1,15}#solid-imager-account-verification=[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}$/.test(
				url,
			))
	);
}
export async function openExternal(url: string) {
	if (!permittedExternal(url)) throw new Error("Unsupported external link");
	await launch("xdg-open", [url]);
}
