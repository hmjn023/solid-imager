export interface SettingsStore {
	get(key: string): Promise<unknown>;
	set(key: string, value: unknown): Promise<void>;
	save(): Promise<void>;
}

export interface DesktopHost {
	fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
	loadStore?: (file: string) => Promise<SettingsStore>;
	openPixivLogin?: () => Promise<void>;
	openAccountVerificationProfile?: (url: string) => Promise<void>;
}
