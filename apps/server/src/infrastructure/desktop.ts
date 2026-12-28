import "@solid-imager/core/ark-config";
import { createSignal, onSettled } from "solid-js";
import type { DesktopBridge } from "@solid-imager/core/contract";
import { bindUiSession } from "@solid-imager/ui/session";
import { type } from "arktype";
export const desktopBuild = import.meta.env.VITE_ELECTROBUN === "1";

declare global {
	interface Window {
		readonly solidImagerDesktop?: import("@solid-imager/core/contract").DesktopTransport;
	}
}

function transport() {
	if (!desktopBuild || !window.solidImagerDesktop)
		throw new Error("Desktop host unavailable");
	return window.solidImagerDesktop;
}

export function desktopRequest(action: string, input: object = {}) {
	return transport().invoke(action, input);
}

export function desktopFetch(url: string, init?: RequestInit) {
	return transport().fetch(url, init);
}

const identity = type({ id: "string", url: "string | null" });
export let desktopConnection: typeof identity.infer | undefined;

export async function prepareDesktopDocument() {
	// The host serves the Electrobun view bundle only to this session.
	const bridge = "/_desktop/bridge.js";
	await import(/* @vite-ignore */ bridge);
	desktopConnection = identity.assert(await desktopRequest("identity"));
	bindUiSession(desktopConnection);
	document.addEventListener(
		"click",
		(event) => {
			const link =
				event.target instanceof Element ? event.target.closest("a") : null;
			if (
				!link ||
				!(
					link.href === "https://accounts.pixiv.net/login" ||
					(link.href.startsWith("https://x.com/") &&
						link.hash.startsWith("#solid-imager-account-verification="))
				)
			)
				return;
			event.preventDefault();
			void desktopRequest("external", { url: link.href });
		},
		true,
	);
}

export function useLocalDesktop() {
	const [local, setLocal] = createSignal(false);
	onSettled(() => {
		setLocal(desktopConnection?.url === null);
	});
	return local;
}

const models = type({
	id: "'ccip' | 'pixai' | 'gemma'",
	name: "string",
	bytes: "number",
	received: "number",
	status: "'missing' | 'downloading' | 'ready' | 'failed'",
}).array();
export const desktopModels: DesktopBridge["models"] = async (command) =>
	models.assert(await desktopRequest("models", command));
