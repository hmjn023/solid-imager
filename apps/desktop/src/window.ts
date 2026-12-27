import { createModels } from "./models";
import { openFileDialog } from "electrobun/bun/utils";
import { mkdtemp, rename, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { RealtimeEventBus } from "@solid-imager/backend/events/realtime-event-bus";
import type { AppContractClient } from "@solid-imager/core/contract";
import { createFolderRegistration } from "./folder";
import { writeProbeImage } from "./fixtures";
import { BrowserView } from "electrobun/bun/browser-view";
import { BrowserWindow } from "electrobun/bun/browser-window";
import { createApiHandler } from "./dispatch";
import type { ProbeReport } from "./ipc";

export const VIEW_URL = "views://mainview/index.html#/manager";

export async function runWebView(
	client: AppContractClient,
	mediaBase: string,
	probeFolder?: string,
) {
	const verify = probeFolder !== undefined;
	let offline: string | undefined;
	const restoreProbe = async () => {
		if (!probeFolder || !offline) return;
		const dir = offline;
		await rename(join(dir, "library"), probeFolder);
		offline = undefined;
		await rmdir(dir);
	};
	const addLocalFolder = createFolderRegistration(client.sources, () =>
		probeFolder
			? Promise.resolve([probeFolder])
			: openFileDialog({
					startingFolder: homedir(),
					canChooseFiles: false,
					canChooseDirectory: true,
					allowsMultipleSelection: false,
				}),
	);
	const { promise, resolve, reject } = Promise.withResolvers<
		ProbeReport | undefined
	>();
	const manager = createModels(
		join(homedir(), ".solid-imager-probe/models"),
		async () => (await client.jobs.activeBatches({})).length > 0,
	);
	const rpc = BrowserView.defineRPC({
		handlers: {
			requests: {
				models: manager.models,
				addLocalFolder,
				addProbeImage: async () => {
					if (!probeFolder) throw new Error("Verification disabled");
					await writeProbeImage(probeFolder, "sunset");
				},
				disconnectProbe: async () => {
					if (!probeFolder || offline) throw new Error("Verification disabled");
					const dir = await mkdtemp(probeFolder + "-offline-");
					await rename(probeFolder, join(dir, "library"));
					offline = dir;
				},
				restoreProbe,
				mediaBase: () => mediaBase,
				isProbe: () => verify,
				verifySearch: () =>
					verify &&
					(process.env.SOLID_IMAGER_VERIFY_SEARCH === "1" ||
						process.env.SOLID_IMAGER_VERIFY_ALL_MODELS === "1"),
				verifyAllModels: () =>
					verify && process.env.SOLID_IMAGER_VERIFY_ALL_MODELS === "1",
				verifyAi: () => verify && process.env.SOLID_IMAGER_VERIFY_AI === "1",
				api: createApiHandler(client, manager.withModel),
			},
			messages: {
				done: (report) => {
					if (verify) resolve(report);
				},
				failed: (message) => {
					if (verify) reject(new Error(message));
					else console.error(message);
				},
			},
		},
	});
	const unsubscribe = RealtimeEventBus.subscribeToSource("*", (event) => {
		if (event.event !== "download-error") rpc.proxy.send.sourceEvent(event);
	});
	const unsubscribeJobs = RealtimeEventBus.subscribeToJobs(
		(event) => rpc.proxy.send.jobEvent(event),
		false,
	);
	const timer = verify
		? setTimeout(
				() => reject(new Error("WebView IPC timeout")),
				process.env.SOLID_IMAGER_VERIFY_AI === "1" ? 1200000 : 90000,
			)
		: undefined;
	try {
		const window = new BrowserWindow({
			title: "SolidImagerProbe",
			frame: { x: 40, y: 40, width: 1180, height: 850 },
			url: verify ? VIEW_URL : "views://mainview/index.html#/search",
			hidden: false,
			rpc,
			navigationRules: JSON.stringify([
				"^*",
				"views://mainview/index.html",
				"views://mainview/index.html#*",
			]),
		});
		window.on("close", () => {
			if (verify) reject(new Error("WebView closed before verification"));
			else resolve(undefined);
		});
		return await promise;
	} finally {
		unsubscribeJobs();
		unsubscribe();
		clearTimeout(timer);
		await manager.close();
		await restoreProbe();
	}
}
