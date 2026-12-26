import { AsyncLocalStorage } from "node:async_hooks";
import {
	configureRequestLocale,
	type Locale,
	readLocaleCookie,
} from "@solid-imager/i18n";
import { API_PREFIX } from "@solid-imager/core/http";
import type { Register } from "@tanstack/solid-router";
import {
	createServerEntry,
	createStartHandler,
	defaultStreamHandler,
} from "@tanstack/solid-start/server";

const locale = new AsyncLocalStorage<Locale>();
configureRequestLocale(() => locale.getStore());
const handleRequest = createStartHandler(defaultStreamHandler);

type ProductionApi = {
	handleApiRequest: typeof import("./infrastructure/api/http-handler").handleApiRequest;
	startBackgroundWorker: typeof import("./infrastructure/bootstrap").startBackgroundWorker;
};
let cachedApi: ProductionApi | undefined;
let loadingApi: Promise<ProductionApi> | undefined;

function loadProductionApi(): Promise<ProductionApi> {
	if (!loadingApi) {
		loadingApi = Promise.all([
			import("./infrastructure/api/http-handler"),
			import("./infrastructure/bootstrap"),
		])
			.then(([http, bootstrap]) => {
				cachedApi = {
					handleApiRequest: http.handleApiRequest,
					startBackgroundWorker: bootstrap.startBackgroundWorker,
				};
				return cachedApi;
			})
			.catch((error: unknown) => {
				loadingApi = undefined;
				throw error;
			});
	}
	return loadingApi;
}

function isApiPath(url: string): boolean {
	const schemeEnd = url.indexOf("://");
	const pathStart = schemeEnd >= 0 ? url.indexOf("/", schemeEnd + 3) : 0;
	if (pathStart < 0) return false;
	if (!url.startsWith(API_PREFIX, pathStart)) return false;
	const after = url.charCodeAt(pathStart + API_PREFIX.length);
	return (
		Number.isNaN(after) ||
		after === 47 || // '/'
		after === 63 || // '?'
		after === 35 // '#'
	);
}

export default createServerEntry<Register>({
	fetch: (request, options) => {
		if (isApiPath(request.url)) {
			if (process.env.NODE_ENV === "development") {
				return import("./infrastructure/api/dev-ssr-transport").then(
					({ fetchDevSsrApi }) => fetchDevSsrApi(request.url, request),
				);
			}
			if (cachedApi) {
				return cachedApi.handleApiRequest(
					request,
					cachedApi.startBackgroundWorker,
				);
			}
			return loadProductionApi().then((api) =>
				api.handleApiRequest(request, api.startBackgroundWorker),
			);
		}
		return locale.run(
			readLocaleCookie(request.headers.get("cookie") ?? "") ?? "ja",
			() => handleRequest(request, options ?? {}),
		);
	},
});
