// Hutch supplies this SDK module at build time. The npm bootstrap has no types.
declare module "electrobun/bun/utils" {
	export function openFileDialog(options: {
		startingFolder: string;
		canChooseFiles: boolean;
		canChooseDirectory: boolean;
		allowsMultipleSelection: boolean;
	}): Promise<string[]>;
	export function quit(code?: number): boolean;
}

declare module "electrobun/bun/browser-view" {
	export class BrowserView {
		static defineRPC(config: {
			handlers: {
				requests: {
					connection: import("@solid-imager/core/contract").DesktopBridge["connection"];
					openExternal(url: string): Promise<void>;
					models: import("@solid-imager/core/contract").DesktopBridge["models"];
					addLocalFolder: import("@solid-imager/core/contract").DesktopBridge["addLocalFolder"];
					addProbeImage(): Promise<void>;
					disconnectProbe(): Promise<void>;
					restoreProbe(): Promise<void>;
					mediaBase(): import("./media-access").MediaAccess;
					isProbe(): boolean;
					verifySearch(): boolean;
					verifyAllModels(): boolean;
					verifyAi(): boolean;
					api: import("./ipc").RequestApi;
				};
				messages: {
					done(report: import("./ipc").ProbeReport): void;
					failed(message: string): void;
				};
			};
		}): {
			proxy: {
				send: {
					importEvent(
						event: import("@solid-imager/core/events").ImportEvent,
					): void;
					jobEvent(event: import("@solid-imager/core/events").JobEvent): void;
					sourceEvent(
						event: import("@solid-imager/core/events").SourceEvent,
					): void;
				};
			};
			setTransport(transport: object): void;
		};
	}
}
declare module "electrobun/bun/browser-window" {
	export class BrowserWindow {
		on(name: "close", handler: () => void): void;
		constructor(options: {
			title: string;
			frame: { x: number; y: number; width: number; height: number };
			url: string;
			hidden: boolean;
			navigationRules: string;
			rpc: ReturnType<
				typeof import("electrobun/bun/browser-view").BrowserView.defineRPC
			>;
		});
	}
}
declare module "electrobun/view" {
	export class Electroview {
		static defineRPC(config: {
			maxRequestTime: number;
			handlers: {
				messages: {
					importEvent(
						event: import("@solid-imager/core/events").ImportEvent,
					): void;
					jobEvent(event: import("@solid-imager/core/events").JobEvent): void;
					sourceEvent(
						event: import("@solid-imager/core/events").SourceEvent,
					): void;
				};
			};
		}): {
			proxy: {
				request: {
					connection: import("@solid-imager/core/contract").DesktopBridge["connection"];
					openExternal(url: string): Promise<void>;
					models: import("@solid-imager/core/contract").DesktopBridge["models"];
					addLocalFolder(
						input: undefined,
						options: { maxRequestTime: number },
					): ReturnType<
						import("@solid-imager/core/contract").DesktopBridge["addLocalFolder"]
					>;
					addProbeImage(): Promise<void>;
					disconnectProbe(): Promise<void>;
					restoreProbe(): Promise<void>;
					mediaBase(): Promise<import("./media-access").MediaAccess>;
					isProbe(): Promise<boolean>;
					verifySearch(): Promise<boolean>;
					verifyAllModels(): Promise<boolean>;
					verifyAi(): Promise<boolean>;
					api(
						input: Parameters<import("./ipc").RequestApi>[0],
						options?: { maxRequestTime: number },
					): ReturnType<import("./ipc").RequestApi>;
				};
				send: {
					done(report: import("./ipc").ProbeReport): void;
					failed(message: string): void;
				};
			};
		};
		constructor(config: { rpc: ReturnType<typeof Electroview.defineRPC> });
	}
}
