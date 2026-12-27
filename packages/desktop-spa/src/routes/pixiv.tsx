import { createClient } from "@solid-imager/client";
import { appContract } from "@solid-imager/core/contract";
import { ExternalViewerRoute } from "@solid-imager/ui/external-viewer";
import { host } from "#desktop-host";
import { createFileRoute, useRouter } from "@tanstack/solid-router";
import { client, fetchServer, viewerConnection } from "~/orpc-client";
import { getApiBaseUrl } from "~/infrastructure/api-base";
import { subscribeImportEvents } from "~/infrastructure/api-clients/imports-api";
export const Route = createFileRoute("/pixiv")({
	component: PixivPage,
});

function PixivPage() {
	const { history } = useRouter();
	return (
		<ExternalViewerRoute
			history={history}
			provider="pixiv"
			connection={viewerConnection}
			openPixivLogin={host.openPixivLogin}
			createViewer={(url, fetch) =>
				createClient(appContract, { url, fetch }).viewer
			}
			client={client}
			apiBase={getApiBaseUrl}
			fetch={fetchServer}
			subscribeImportEvents={subscribeImportEvents}
		/>
	);
}
