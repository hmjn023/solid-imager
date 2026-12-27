import { createClient, type ClientOptions } from "@solid-imager/client";
import { appContract } from "@solid-imager/core/contract";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import {
	getApiBaseUrl,
	isDevelopmentProxy,
	setApiBaseUrl,
} from "~/infrastructure/api-base";

export const fetchServer: NonNullable<ClientOptions["fetch"]> = (url, init) =>
	isDevelopmentProxy()
		? fetch(url, init)
		: tauriFetch(
				url,
				init?.redirect === "error" ? { ...init, maxRedirections: 0 } : init,
			);

export const desktop =
	import.meta.env.MODE === "electrobun" ? window.solidImagerDesktop : undefined;
if (import.meta.env.MODE === "electrobun" && !desktop)
	throw new Error("Electrobun IPC unavailable");

export const client =
	desktop?.client ??
	createClient(appContract, {
		url: getApiBaseUrl,
		fetch: fetchServer,
	});
export const orpc = client;

export function configureApiBaseUrl(baseUrl: string): void {
	setApiBaseUrl(baseUrl);
}
