import { expect, test } from "vitest";
import { bindUiSession } from "../shared/ui-storage";
import {
	viewerSessionKey,
	loadViewerSession,
} from "../external-viewer/use-viewer-search";

test.for(["pixiv", "danbooru"] as const)(
	"isolates %s queries and ignores unscoped searches on desktop",
	async (provider, { onTestFinished }) => {
		const local = { id: "local", url: null };
		const legacy = "solid-imager:external-viewer:search";
		const data = JSON.stringify({ provider, tags: "private", page: 1 });
		const webKey = viewerSessionKey(provider);
		bindUiSession(local);
		const localKey = viewerSessionKey(provider);
		onTestFinished(() => {
			bindUiSession();
			for (const key of [legacy, webKey, localKey])
				sessionStorage.removeItem(key);
		});
		for (const key of [legacy, webKey, localKey])
			sessionStorage.setItem(key, data);
		expect(loadViewerSession(provider)?.tags).toBe("private");
		bindUiSession({ id: "remote", url: "https://example.test" });
		expect(loadViewerSession(provider)).toBeUndefined();
		bindUiSession(local);
		expect(loadViewerSession(provider)?.tags).toBe("private");
	},
);
