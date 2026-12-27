import type { DesktopHost } from "./host";

const bridge =
	import.meta.env.MODE === "electrobun" ? window.solidImagerDesktop : undefined;
export const host: DesktopHost = {
	...(bridge
		? {
				loadStore: async () => {
					let json = await bridge.connection({ action: "load" });
					return {
						get: async (): Promise<unknown> => JSON.parse(json),
						set: async (_key: string, value: unknown) => {
							json = JSON.stringify(value);
						},
						save: async () => {
							await bridge.connection({ action: "save", json });
						},
					};
				},
				openPixivLogin: () =>
					bridge.openExternal("https://accounts.pixiv.net/login"),
				openAccountVerificationProfile: (url: string) =>
					bridge.openExternal(url),
			}
		: {}),
	fetch: bridge?.fetchMedia ?? ((input, init) => fetch(input, init)),
};
