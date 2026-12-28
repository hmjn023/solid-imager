// Hutch supplies this SDK module at build time. The npm bootstrap has no types.
declare module "electrobun/bun/utils" {
	export function openFileDialog(options: {
		startingFolder: string;
		canChooseFiles: boolean;
		canChooseDirectory: boolean;
		allowsMultipleSelection: boolean;
	}): Promise<string[]>;
	export function showMessageBox(options: {
		type: "error";
		title: string;
		message: string;
	}): Promise<{ response: number }>;
	export function quit(code?: number): boolean;
}

declare module "electrobun/bun/browser-window" {
	export class BrowserWindow {
		readonly webview: { executeJavascript(script: string): void };
		on(name: "close", handler: () => void): void;
		constructor(options: {
			title: string;
			frame: { x: number; y: number; width: number; height: number };
			url: string;
			hidden: boolean;
			navigationRules: string;
			sandbox: boolean;
			rpc: ReturnType<
				typeof import("electrobun/bun/browser-view").BrowserView.defineRPC
			>;
		});
	}
}

declare module "electrobun/bun/browser-view" {
	export class BrowserView {
		static defineRPC(config: { handlers: import("./ipc").DesktopRpc }): {
			setTransport(transport: object): void;
		};
	}
}
declare module "electrobun/view" {
	export class Electroview {
		static defineRPC(config: {
			maxRequestTime: number;
			handlers: { messages: Record<string, never> };
		}): {
			proxy: {
				request: import("./ipc").DesktopRpc["requests"] & {
					invoke(
						command: Parameters<
							import("./ipc").DesktopRpc["requests"]["invoke"]
						>[0],
						options?: { maxRequestTime: number },
					): Promise<unknown>;
				};
				send: import("./ipc").DesktopRpc["messages"];
			};
		};
		constructor(config: { rpc: ReturnType<typeof Electroview.defineRPC> });
	}
}
