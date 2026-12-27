import { WebKitGridScrollContext } from "@solid-imager/ui/media-grid-item";
import { fetchUploadBlob } from "~/infrastructure/upload-blob";
import {
	getSearchStateStorageKey,
	UI_STORAGE_KEYS,
} from "@solid-imager/ui/session";
import { defaultState } from "@solid-imager/core/search";
import { configureClientValidationLocale } from "@solid-imager/ui/validation-locale";
import { initializeTheme } from "@solid-imager/ui/theme";
import { initializeBrowserLocale, t } from "@solid-imager/i18n";
import { WorkspaceSetupFrame } from "@solid-imager/ui/app-shell";
import { BootstrapStatusScreen } from "@solid-imager/ui/router-status";
import { RouterProvider } from "@tanstack/solid-router";
import { createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { render } from "@solidjs/web";
import "./index.css";
import { ServerSettingsScreen } from "./components/server-settings-screen";
import {
	getActiveServer,
	getServerSettings,
	initializeServerSettings,
	type ServerSettings,
} from "./infrastructure/settings/server-settings";
import { getApiBaseUrl } from "./infrastructure/api-base";
import { checkServerHealth } from "./infrastructure/settings/server-health";
import {
	bridge,
	client,
	configureApiBaseUrl,
	desktop,
	connectionError,
} from "./orpc-client";
import { allProjectsQueryOptions, mediaSourcesQueryOptions } from "./queries";
import { createAppRouter, queryClient } from "./router";

configureClientValidationLocale(initializeBrowserLocale());
const cleanupTheme = initializeTheme();
import.meta.hot?.dispose(cleanupTheme);

const root = document.getElementById("app");

if (!root) {
	throw new Error(t("main.rootContainerNotFound"));
}

const router = createAppRouter();
const webKitGtk =
	Boolean(bridge) &&
	navigator.userAgent.includes("Linux") &&
	navigator.userAgent.includes("AppleWebKit") &&
	!navigator.userAgent.includes("Chrome/");
const DesktopRouter = () => (
	<WebKitGridScrollContext value={webKitGtk}>
		<RouterProvider router={router} />
	</WebKitGridScrollContext>
);

type BootstrapState =
	| { status: "loading" }
	| { status: "needs-server"; settings: ServerSettings }
	| { status: "ready" }
	| { status: "error"; error: Error };

function toError(error: unknown): Error {
	return error instanceof Error
		? error
		: new Error(t("main.unknownInitializationError"));
}

function getSetupSettings(state: BootstrapState): ServerSettings | null {
	return state.status === "needs-server" ? state.settings : null;
}

function getStoredSettings(): ServerSettings | null {
	try {
		return getServerSettings();
	} catch {
		return null;
	}
}

function App() {
	const [state, setState] = createSignal<BootstrapState>({
		status: "loading",
	});
	let initializationId = 0;

	const initialize = async () => {
		const currentId = ++initializationId;
		setState({ status: "loading" });

		try {
			const settings = await initializeServerSettings();
			const activeServer = getActiveServer();
			if (!activeServer) {
				if (currentId === initializationId) {
					setState({ status: "needs-server", settings });
				}
				return;
			}
			if (bridge) await checkServerHealth(activeServer.baseUrl);
			else configureApiBaseUrl(activeServer.baseUrl);
			if (currentId === initializationId) {
				setState({ status: "ready" });
			}
		} catch (error) {
			if (currentId === initializationId) {
				setState({ status: "error", error: toError(error) });
			}
		}
	};

	onSettled(() => {
		void initialize();
	});

	const bootstrapError = () => {
		const currentState = state();
		return currentState.status === "error" ? currentState.error : undefined;
	};

	return (
		<Switch>
			<Match when={state().status === "ready"}>
				<DesktopRouter />
			</Match>
			<Match when={state().status === "error"}>
				<WorkspaceSetupFrame>
					<div class="grid gap-6">
						<BootstrapStatusScreen
							error={bootstrapError()}
							onRetry={initialize}
						/>
						<Show when={getStoredSettings()}>
							{(settings) => (
								<ServerSettingsScreen
									initialSettings={settings()}
									onActivate={async () => {
										window.location.reload();
									}}
									onNoActiveServer={
										bridge ? async () => window.location.reload() : initialize
									}
								/>
							)}
						</Show>
					</div>
				</WorkspaceSetupFrame>
			</Match>
			<Match when={state().status === "needs-server"}>
				<WorkspaceSetupFrame>
					<Show when={getSetupSettings(state())}>
						{(settings) => (
							<ServerSettingsScreen
								initialSettings={settings()}
								onActivate={async (server) => {
									configureApiBaseUrl(server.baseUrl);
									setState({ status: "ready" });
								}}
							/>
						)}
					</Show>
				</WorkspaceSetupFrame>
			</Match>
			<Match when={state().status === "loading"}>
				<WorkspaceSetupFrame>
					<BootstrapStatusScreen onRetry={initialize} />
				</WorkspaceSetupFrame>
			</Match>
		</Switch>
	);
}

if (connectionError) {
	render(
		() => (
			<WorkspaceSetupFrame>
				<BootstrapStatusScreen
					error={connectionError}
					onRetry={async () => window.location.reload()}
				/>
			</WorkspaceSetupFrame>
		),
		root,
	);
} else if (desktop) {
	render(() => <DesktopRouter />, root);
	desktop.verify?.({
		fetchUploadBlob,
		client,
		openModels: async () => {
			await router.navigate({ to: "/config" });
		},
		openJobs: async (jobId) => {
			await router.navigate({ to: "/jobs", search: jobId ? { jobId } : {} });
		},
		openSearch: async (searchQuery) => {
			const { id } = await client.searchSnapshots.capture({
				state: {
					...defaultState,
					...(typeof searchQuery === "string" ? { searchQuery } : searchQuery),
				},
			});
			await router.navigate({ to: "/search", search: { search: id } });
		},
		projects: () => queryClient.query(allProjectsQueryOptions()),
		sources: () => queryClient.query(mediaSourcesQueryOptions()),
		refreshProjects: () =>
			queryClient.invalidateQueries({
				queryKey: allProjectsQueryOptions().queryKey,
			}),
	});
} else {
	render(() => <App />, root);
	const selected = bridge && getActiveServer();
	if (selected)
		bridge?.verifyRemote?.(
			selected.id,
			() => queryClient.query(allProjectsQueryOptions()),
			client,
			getApiBaseUrl(),
			[
				getSearchStateStorageKey("current-all"),
				UI_STORAGE_KEYS.managerBatchRun,
			],
		);
}
