import { configureClientValidationLocale } from "@solid-imager/ui/validation-locale";
import { initializeTheme } from "@solid-imager/ui/theme";
import { initializeBrowserLocale, t } from "@solid-imager/i18n";
import { WorkspaceSetupFrame } from "@solid-imager/ui/app-shell";
import { BootstrapStatusScreen } from "@solid-imager/ui/router-status";
import { RouterProvider } from "@tanstack/solid-router";
import { createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { render } from "@solidjs/web";
import "./index.css";
import { initializeCollections } from "./collections";
import { ServerSettingsScreen } from "./components/server-settings-screen";
import {
	getActiveServer,
	getServerSettings,
	initializeServerSettings,
	type ServerSettings,
} from "./infrastructure/settings/server-settings";
import { configureApiBaseUrl } from "./orpc-client";
import { createAppRouter } from "./router";

configureClientValidationLocale(initializeBrowserLocale());
const cleanupTheme = initializeTheme();
import.meta.hot?.dispose(cleanupTheme);

const root = document.getElementById("app");

if (!root) {
	throw new Error(t("main.rootContainerNotFound"));
}

const router = createAppRouter();

type BootstrapState =
	| { status: "loading" }
	| { status: "needs-server"; settings: ServerSettings }
	| { status: "ready" }
	| { status: "error"; error: Error };

function toError(error: unknown): Error {
	return error instanceof Error
		? error
		: new Error(t("main.unknownCollectionInitializationError"));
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
			configureApiBaseUrl(activeServer.baseUrl);
			await initializeCollections();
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
				<RouterProvider router={router} />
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
										// A retry can have already initialized collections and their
										// SQLite persistence for the previous server. Reload so the
										// target and cache scope are both rebuilt from scratch.
										window.location.reload();
									}}
									onNoActiveServer={initialize}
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
									await initializeCollections();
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

render(() => <App />, root);
