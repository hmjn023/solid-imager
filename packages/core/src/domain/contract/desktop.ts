/** Native operations available to the authenticated desktop document. */
export interface DesktopBridge {
	readonly models: (
		command:
			| { action: "list" }
			| {
					action: "download" | "cancel" | "remove";
					id: "ccip" | "pixai" | "gemma";
			  },
	) => Promise<
		{
			id: "ccip" | "pixai" | "gemma";
			name: string;
			bytes: number;
			received: number;
			status: "missing" | "downloading" | "ready" | "failed";
		}[]
	>;
	readonly connection: (
		command:
			| { action: "load" }
			| { action: "connect"; expected: { id: string; baseUrl: string } | null }
			| { action: "save"; json: string }
			| { action: "health"; url: string },
	) => Promise<string>;
	readonly openExternal: (url: string) => Promise<void>;
	readonly addLocalFolder: () => Promise<
		"added" | "existing" | "cancelled" | "failed"
	>;
}

/** WebView transport installed before TanStack Start hydrates the desktop document. */
export interface DesktopTransport {
	invoke(action: string, input: object): Promise<unknown>;
	fetch(url: string, init?: RequestInit): Promise<Response>;
}
