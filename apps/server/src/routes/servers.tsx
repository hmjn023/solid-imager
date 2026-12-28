import { t } from "@solid-imager/i18n";
import { ManagementHeader } from "@solid-imager/ui/management-layout";
import { NotFoundRoute } from "~/components/not-found";
import { desktopBuild } from "~/infrastructure/desktop";
import { createFileRoute } from "@tanstack/solid-router";
import { ServerSettingsScreen } from "~/components/server-settings-screen";
import {
	getServerSettings,
	initializeServerSettings,
} from "~/infrastructure/settings/server-settings";

export const Route = createFileRoute("/servers")({
	ssr: false,
	loader: async () => {
		if (desktopBuild) await initializeServerSettings();
	},
	component: desktopBuild ? ServersRoute : NotFoundRoute,
});

function ServersRoute() {
	return (
		<section class="flex h-full min-h-0 min-w-0 flex-col bg-background">
			<ManagementHeader
				description={t("servers.addOrSwitchServersAndCheckConnectionStatus")}
				eyebrow={t("managementLayout.workspace")}
				title={t("servers.serverConnections")}
			/>
			<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-4 lg:px-6 lg:py-5 xl:px-8 scrollbar-stable">
				<ServerSettingsScreen
					initialSettings={getServerSettings()}
					onActivate={async () => {
						window.location.replace("/search");
					}}
					onNoActiveServer={async () => {
						window.location.replace("/search");
					}}
				/>
			</div>
		</section>
	);
}
