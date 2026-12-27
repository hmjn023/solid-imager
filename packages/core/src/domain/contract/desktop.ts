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
	readonly addLocalFolder: () => Promise<
		"added" | "existing" | "cancelled" | "failed"
	>;
	readonly subscribeSources: (
		handler: (event: SourceEvent) => void,
	) => () => void;
	readonly mediaBase: Promise<string>;
	readonly client: AppContractClient;
	readonly verify?: (queries: DesktopQueries) => void;
}

export interface DesktopQueries {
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
