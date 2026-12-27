import type { SourceEvent } from "../sources/events";
import type { AppContractClient } from "./index";

/** Installed by the Electrobun preload before the SPA imports its query options. */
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
	readonly subscribeSources: (
		handler: (event: SourceEvent) => void,
	) => () => void;
	readonly mediaBase: Promise<string>;
	readonly fetchMedia?: (
		input: RequestInfo | URL,
		init?: RequestInit,
	) => Promise<Response>;
	readonly client: AppContractClient;
	readonly verifyRemote?: (
		id: string,
		projects: DesktopQueries["projects"],
		client: AppContractClient,
		base: string,
		sessionKeys: readonly string[],
	) => void;
	readonly verify?: (queries: DesktopQueries) => void;
}

export interface DesktopQueries {
	fetchUploadBlob: (url: string) => Promise<Blob>;
	client: AppContractClient;
	openModels: () => Promise<void>;
	projects: () => ReturnType<AppContractClient["projects"]["list"]>;
	sources: () => ReturnType<AppContractClient["sources"]["list"]>;
	openJobs: (jobId?: string) => Promise<void>;
	openSearch: (
		query:
			| string
			| Pick<import("../search/schema").SearchState, "semanticQuery">
			| Pick<
					import("../search/schema").SearchState,
					"similarityAnchorMediaId" | "similarityModel"
			  >,
	) => Promise<void>;
	refreshProjects: () => Promise<void>;
}
