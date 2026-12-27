import { fetch } from "./http";
import { Store } from "./store";

export const host = {
	fetch,
	loadStore: (file: string) => Store.load(file),
	openPixivLogin:
		Reflect.get(window, "hasDesktopLogin") === true
			? async () => {
					window.dispatchEvent(new Event("open_pixiv_login"));
				}
			: undefined,
	openAccountVerificationProfile: undefined,
};
