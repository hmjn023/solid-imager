import { t } from "@solid-imager/i18n";
import type { AiHealthResponse } from "@solid-imager/core/tagging";
import { Match, Switch } from "solid-js";
import {
	ErrorState,
	OfflineState,
	QueryStatus,
} from "../primitives/async-state";
import { ConfigSkeleton, LoadingRegion } from "../primitives/skeleton";
import { cn } from "../utils/cn";
import {
	MANAGEMENT_CONTENT_PADDING,
	ManagementHeader,
	ManagementScreen,
	ManagementScrollArea,
} from "../workspace/management-layout";
import { ConfigScreen } from "./config-screen";
import type { ConfigStateScreenProps as ConfigStateScreenBaseProps } from "./config-state-screen.types";

export type ConfigStateScreenProps = ConfigStateScreenBaseProps & {
	localModels?: () => import("@solidjs/web").JSX.Element;
	checkAiHealth: () => Promise<AiHealthResponse>;
};

export function ConfigStateScreen(props: ConfigStateScreenProps) {
	return (
		<ManagementScreen
			header={
				<ManagementHeader
					description={t(
						"configStateScreen.manageApplicationBehaviorAndConnections",
					)}
					title={t("navigation.settings")}
				/>
			}
		>
			<Switch>
				<Match when={props.data}>
					{(data) => (
						<ConfigScreen
							localModels={props.localModels}
							checkAiHealth={props.checkAiHealth}
							class={props.class}
							data={data()}
							loadMcpCatalog={props.loadMcpCatalog}
							onSubmit={props.onSubmit}
							onSubmitSuccess={props.onSubmitSuccess}
							statusBanner={
								<QueryStatus
									fetchState={props.state.fetchState}
									hasData
									hideWhenIdle
									offlineLabel={t(
										"configStateScreen.offlineShowingSavedSettings",
									)}
									updatingLabel={t("configStateScreen.updatingSettings")}
								/>
							}
						/>
					)}
				</Match>
				<Match when={props.state.phase === "pending"}>
					<ManagementScrollArea
						class={cn(
							"@container/config",
							MANAGEMENT_CONTENT_PADDING,
							props.class,
						)}
					>
						<LoadingRegion label={t("configStateScreen.loadingSettings")}>
							<ConfigSkeleton />
						</LoadingRegion>
					</ManagementScrollArea>
				</Match>
				<Match when={props.state.phase === "offline"}>
					<ManagementScrollArea
						class={cn(MANAGEMENT_CONTENT_PADDING, props.class)}
					>
						<OfflineState
							description={t(
								"configStateScreen.reloadSettingsHereWhenYourConnectionReturns",
							)}
							onRetry={props.onRetry}
						/>
					</ManagementScrollArea>
				</Match>
				<Match when={props.state.phase === "error"}>
					<ManagementScrollArea
						class={cn(MANAGEMENT_CONTENT_PADDING, props.class)}
					>
						<ErrorState
							description={t("jobsScreen.checkYourConnectionAndTryAgain")}
							onRetry={props.onRetry}
							title={t("configStateScreen.couldNotLoadSettings")}
						/>
					</ManagementScrollArea>
				</Match>
			</Switch>
		</ManagementScreen>
	);
}
