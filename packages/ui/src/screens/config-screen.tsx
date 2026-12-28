import { makeResizeObserver } from "@solid-primitives/resize-observer";
import {
	type AppConfig,
	AppConfigSchema,
	type AppConfigUpdate,
	AppConfigUpdateSchema,
	mcpConfigSchema,
	type McpToolInfo,
} from "@solid-imager/core/config";
import type { AiHealthResponse } from "@solid-imager/core/tagging";
import { t } from "@solid-imager/i18n";
import type { JSX } from "@solidjs/web";
import { useQueryClient } from "@tanstack/solid-query";
// oxlint-disable-next-line typescript/no-deprecated -- TanStack Router's current Solid custom navigation-blocking API is exported under this deprecated annotation.
import { useBlocker } from "@tanstack/solid-router";
import { createEffect, createSignal, onSettled, untrack } from "solid-js";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "../primitives/alert-dialog";
import { FormError, getFormErrorMessage } from "../primitives/form-message";
import { getRootFontSizePx } from "../primitives/skeleton";
import { LanguageSettings } from "../shared/language-settings";
import { ThemeSettings } from "../shared/theme-settings";
import { TAG_DICTIONARY_DETAIL_QUERY_KEY } from "../query-options/tags-query";
import { ShortcutSettingsPanel } from "../shortcuts/shortcut-settings-panel";
import { Tabs, TabsContent } from "../primitives/tabs";
import { toast } from "../primitives/toast";
import { cn } from "../utils/cn";
import { ManagementScrollArea } from "../workspace/management-layout";
import { AiConfigSection } from "./config/ai-section";
import {
	changedFields,
	createConfigForm,
	toFormValues,
} from "./config/config-form";
import { ConfigSaveBar } from "./config/config-save-bar";
import { ConfigSidebar } from "./config/config-sidebar";
import { DownloadsConfigSection } from "./config/downloads-section";
import { JobsConfigSection } from "./config/jobs-section";
import { LoggingConfigSection } from "./config/logging-section";
import { MediaConfigSection } from "./config/media-section";
import { StorageConfigSection } from "./config/storage-section";
import { McpPublicationSettings } from "./mcp-publication-settings";

export type ConfigScreenProps = {
	localModels?: () => JSX.Element;
	checkAiHealth: () => Promise<AiHealthResponse>;
	class?: string;
	data: AppConfig;
	onSubmit: (value: AppConfigUpdate) => Promise<AppConfig>;
	loadMcpCatalog: () => Promise<McpToolInfo[]>;
	onSubmitSuccess?: () => void;
	statusBanner?: JSX.Element;
};

// Matches the @3xl/config container query breakpoint (48rem).
const CONFIG_TWO_PANE_MIN_WIDTH_REM = 48;

export function ConfigScreen(props: ConfigScreenProps) {
	const queryClient = useQueryClient();
	const [isDesktop, setIsDesktop] = createSignal(true);
	const [activeTab, setActiveTab] = createSignal<string>(() =>
		props.localModels ? "ai" : "interface",
	);
	let scrollAreaEl: HTMLDivElement | undefined;

	const updateWidth = (width: number) => {
		setIsDesktop(width >= CONFIG_TWO_PANE_MIN_WIDTH_REM * getRootFontSizePx());
	};
	const observer = makeResizeObserver((entries) => {
		const entry = entries[0];
		if (entry) updateWidth(entry.contentRect.width);
	});
	onSettled(() => {
		if (!scrollAreaEl) return;
		updateWidth(scrollAreaEl.clientWidth);
		observer.observe(scrollAreaEl);
	});
	const [aiHealth, setAiHealth] = createSignal<AiHealthResponse | null>(null);
	const [aiHealthError, setAiHealthError] = createSignal<string | null>(null);
	const [isCheckingAiHealth, setIsCheckingAiHealth] = createSignal(false);
	const [submitError, setSubmitError] = createSignal<string | null>(null);
	let baseline = untrack(() => props.data);
	const [baselineAi, setBaselineAi] = createSignal(untrack(() => baseline.ai));
	const form = createConfigForm({
		getDefaultValues: () => toFormValues(props.data),
		onSubmit: async (value) => {
			setSubmitError(null);
			try {
				const parsedValue = AppConfigSchema.assert(value);
				// Patch only edited sections, including each MCP surface independently.
				const patch = changedFields(baseline, parsedValue);
				if (patch.mcp) patch.mcp = changedFields(baseline.mcp, parsedValue.mcp);
				const previousWikiSetting = baseline.tagDictionary.fetchMissingWiki;
				const saved = await props.onSubmit(AppConfigUpdateSchema.assert(patch));
				if (saved.tagDictionary.fetchMissingWiki !== previousWikiSetting) {
					void queryClient.invalidateQueries({
						queryKey: TAG_DICTIONARY_DETAIL_QUERY_KEY,
					});
				}
				baseline = saved;
				setBaselineAi(saved.ai);
				form.reset(toFormValues(baseline));
				props.onSubmitSuccess?.();
				toast.success(t("configScreen.configurationSavedSuccessfully"));
			} catch (error) {
				setSubmitError(
					getFormErrorMessage(error) ??
						t("configScreen.failedToSaveConfiguration"),
				);
				toast.error(t("configScreen.failedToSaveConfiguration"));
			}
		},
	});
	const navigationBlocker = useBlocker({
		shouldBlockFn: () => form.state.isDirty,
		enableBeforeUnload: () => form.state.isDirty,
		withResolver: true,
	});
	const checkAiHealth = async () => {
		if (isCheckingAiHealth()) return;
		setIsCheckingAiHealth(true);
		setAiHealthError(null);
		try {
			setAiHealth(await props.checkAiHealth());
		} catch (error) {
			setAiHealth(null);
			setAiHealthError(
				error instanceof Error
					? error.message
					: t("configScreen.healthCheckFailed"),
			);
		} finally {
			setIsCheckingAiHealth(false);
		}
	};

	createEffect(
		() => {
			const data = props.data;
			return { data, ai: data.ai };
		},
		({ data, ai }) => {
			if (!form.state.isDirty) {
				baseline = data;
				setBaselineAi(ai);
				form.reset(toFormValues(data));
			}
		},
	);

	return (
		<div
			class={cn(
				"flex min-h-0 flex-1 flex-col [&_input]:text-base [&_select]:text-base [&_textarea]:text-base sm:[&_input]:text-sm sm:[&_select]:text-sm sm:[&_textarea]:text-sm",
				props.class,
			)}
		>
			<form
				class="flex min-h-0 flex-1 flex-col"
				onSubmit={(event) => {
					event.preventDefault();
					void form.handleSubmit();
				}}
			>
				<ManagementScrollArea
					class="@container/config scroll-pt-14 @3xl/config:scroll-pt-0"
					ref={(el) => {
						scrollAreaEl = el;
					}}
				>
					<Tabs
						class="flex min-w-0 flex-col @3xl/config:flex-row @3xl/config:items-start @3xl/config:gap-6 @3xl/config:px-6 @3xl/config:py-5 @5xl/config:gap-8 @5xl/config:px-8"
						onChange={setActiveTab}
						orientation={isDesktop() ? "vertical" : "horizontal"}
						value={activeTab()}
						variant={isDesktop() ? "segmented" : "underline"}
					>
						<ConfigSidebar local={Boolean(props.localModels)} form={form} />

						<div class="min-w-0 flex-1 space-y-6 px-3 py-4 sm:px-4 @3xl/config:p-0">
							{props.statusBanner}
							<FormError message={submitError()} />
							<TabsContent class="mt-0 space-y-8" value="interface">
								<ThemeSettings />
								<form.Subscribe selector={(state) => state.isDirty}>
									{(isDirty) => <LanguageSettings disabled={isDirty()} />}
								</form.Subscribe>
							</TabsContent>
							<TabsContent class="mt-0" value="jobs">
								<JobsConfigSection form={form} />
							</TabsContent>
							<TabsContent class="mt-0" value="ai">
								<AiConfigSection
									localModels={props.localModels}
									aiHealth={aiHealth}
									aiHealthError={aiHealthError}
									baselineAi={baselineAi}
									form={form}
									isCheckingAiHealth={isCheckingAiHealth}
									onCheckAiHealth={checkAiHealth}
								/>
							</TabsContent>
							<TabsContent class="mt-0" value="downloads">
								<DownloadsConfigSection form={form} />
							</TabsContent>
							<TabsContent class="mt-0" value="storage">
								<StorageConfigSection form={form} />
							</TabsContent>
							<TabsContent class="mt-0" value="media">
								<MediaConfigSection form={form} />
							</TabsContent>
							<TabsContent class="mt-0" value="logging">
								<LoggingConfigSection form={form} />
							</TabsContent>
							<TabsContent class="mt-0" value="mcp">
								<form.Field name="mcp">
									{(field) => (
										<McpPublicationSettings
											value={mcpConfigSchema.assert(field().state.value)}
											onChange={(value) => field().handleChange(value)}
											loadCatalog={props.loadMcpCatalog}
										/>
									)}
								</form.Field>
							</TabsContent>
							<TabsContent class="mt-0" value="shortcuts">
								<ShortcutSettingsPanel
									description={t(
										"configScreen.recordANewKeyCombinationDisableAnActionOr",
									)}
									title={t("configScreen.keyboardShortcuts")}
								/>
							</TabsContent>
						</div>
					</Tabs>
				</ManagementScrollArea>
				<ConfigSaveBar
					form={form}
					onDiscard={() => {
						setSubmitError(null);
						baseline = props.data;
						setBaselineAi(baseline.ai);
						form.reset(toFormValues(baseline));
					}}
				/>
			</form>
			<AlertDialog
				onOpenChange={(open) => {
					const resolver = navigationBlocker();
					if (!open && resolver.status === "blocked") {
						resolver.reset?.();
					}
				}}
				open={navigationBlocker().status === "blocked"}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{t("configScreen.discardSettingsChanges")}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{t(
								"configScreen.youHaveUnsavedChangesLeavingThisPageWillDiscard",
							)}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>
							{t("configScreen.keepEditing")}
						</AlertDialogCancel>
						<AlertDialogAction
							variant="destructive"
							onClick={() => {
								const resolver = navigationBlocker();
								if (resolver.status !== "blocked") return;
								baseline = props.data;
								setBaselineAi(baseline.ai);
								form.reset(toFormValues(baseline));
								resolver.proceed?.();
							}}
						>
							{t("configScreen.discardAndLeave")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
