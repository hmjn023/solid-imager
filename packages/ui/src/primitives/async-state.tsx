import { t } from "@solid-imager/i18n";
import type { ParentProps } from "solid-js";
import type { JSX } from "@solidjs/web";
import { children, createSignal, Match, Show, Switch } from "solid-js";
import { Alert, AlertDescription } from "./alert";
import { Button } from "./button";
import type { QueryUiFetchState } from "../shared/query-state";
import { cn } from "../utils/cn";
import { Minus } from "../workspace/icons";

export type RetryButtonProps = {
	class?: string;
	label?: string;
	onRetry: () => void | Promise<void>;
};

export function RetryButton(props: RetryButtonProps) {
	const [isRetrying, setIsRetrying] = createSignal(false);

	const retry = async () => {
		if (isRetrying()) {
			return;
		}

		setIsRetrying(true);
		try {
			await props.onRetry();
		} catch {
			// The query state renders the retry failure. Keep the control usable.
		} finally {
			setIsRetrying(false);
		}
	};

	return (
		<Button
			aria-busy={isRetrying()}
			class={props.class}
			disabled={isRetrying()}
			onClick={() => void retry()}
			type="button"
		>
			{isRetrying()
				? t("status.retrying")
				: (props.label ?? t("actions.retry"))}
		</Button>
	);
}

type StatePanelProps = ParentProps<{
	class?: string;
	description?: JSX.Element;
	headingLevel?: 1 | 2;
	icon: JSX.Element;
	announce?: boolean;
	role?: "alert";
	state: "empty" | "error" | "offline";
	title: string;
}>;

function StatePanel(props: StatePanelProps) {
	const actions = children(() => props.children);
	return (
		<section
			class={cn(
				"@container w-full min-w-0 rounded-lg border border-border bg-card",
				props.state === "error" && "border-destructive/30 bg-error/60",
				props.state === "offline" &&
					"border-warning-foreground/30 bg-warning/60",
				props.class,
			)}
			data-state-ui={props.state}
		>
			<div class="flex items-start gap-3 p-4 @xl:items-center @xl:gap-4 @xl:p-5">
				<div
					aria-hidden="true"
					class={cn(
						"grid size-10 shrink-0 place-items-center rounded-lg text-lg font-semibold",
						props.state === "error" && "bg-destructive/15 text-destructive",
						props.state === "offline" &&
							"bg-warning-foreground/15 text-warning-foreground",
						props.state === "empty" && "bg-accent text-accent-foreground",
					)}
				>
					{props.icon}
				</div>
				<div class="flex min-w-0 flex-1 flex-col gap-3 self-center @xl:flex-row @xl:items-center @xl:gap-4">
					<div
						aria-atomic={props.announce ? "true" : undefined}
						aria-live={props.announce ? "polite" : undefined}
						class="min-w-0 flex-1 break-words"
						role={props.role}
					>
						<Show
							when={props.headingLevel === 1}
							fallback={
								<h2 class="font-semibold text-base text-foreground">
									{props.title}
								</h2>
							}
						>
							<h1 class="font-semibold text-base text-foreground">
								{props.title}
							</h1>
						</Show>
						<Show when={props.description}>
							<p class="mt-1 text-muted-foreground text-sm">
								{props.description}
							</p>
						</Show>
					</div>
					<Show when={actions()}>
						<div class="flex flex-wrap items-center gap-2 [&_button]:min-h-11 @xl:[&_button]:min-h-9">
							{actions()}
						</div>
					</Show>
				</div>
			</div>
		</section>
	);
}

export type EmptyStateProps = ParentProps<{
	class?: string;
	description?: JSX.Element;
	headingLevel?: 1 | 2;
	icon?: JSX.Element;
	title: string;
}>;

export function EmptyState(props: EmptyStateProps) {
	return (
		<StatePanel
			class={props.class}
			description={props.description}
			headingLevel={props.headingLevel}
			icon={props.icon ?? <Minus size={18} />}
			state="empty"
			title={props.title}
		>
			{props.children}
		</StatePanel>
	);
}

export type ErrorStateProps = ParentProps<{
	class?: string;
	description?: JSX.Element;
	headingLevel?: 1 | 2;
	onRetry?: () => void | Promise<void>;
	retryLabel?: string;
	title: string;
}>;

export function ErrorState(props: ErrorStateProps) {
	return (
		<StatePanel
			class={props.class}
			description={props.description}
			headingLevel={props.headingLevel}
			icon="!"
			role="alert"
			state="error"
			title={props.title}
		>
			<Show when={props.onRetry}>
				{(onRetry) => (
					<RetryButton label={props.retryLabel} onRetry={onRetry()} />
				)}
			</Show>
			{props.children}
		</StatePanel>
	);
}

export type OfflineStateProps = ParentProps<{
	class?: string;
	description?: JSX.Element;
	headingLevel?: 1 | 2;
	onRetry?: () => void | Promise<void>;
	retryLabel?: string;
	title?: string;
}>;

export function OfflineState(props: OfflineStateProps) {
	return (
		<StatePanel
			class={props.class}
			description={props.description}
			headingLevel={props.headingLevel}
			icon="×"
			announce
			state="offline"
			title={props.title ?? t("asyncState.youAreOffline")}
		>
			<Show when={props.onRetry}>
				{(onRetry) => (
					<RetryButton label={props.retryLabel} onRetry={onRetry()} />
				)}
			</Show>
			{props.children}
		</StatePanel>
	);
}

export type FilterErrorBannerProps = {
	class?: string;
	message: string;
	onRetry: () => void | Promise<void>;
	retryLabel?: string;
};

/** Keeps usable content visible when only supplementary search filters fail. */
export function FilterErrorBanner(props: FilterErrorBannerProps) {
	return (
		<Alert
			class={cn(
				"flex flex-wrap items-center justify-between gap-2 bg-warning/40 p-3",
				props.class,
			)}
			data-state-ui="filter-error"
			variant="warning"
		>
			<AlertDescription class="text-muted-foreground">
				{props.message}
			</AlertDescription>
			<RetryButton
				class="h-8 px-3 text-xs"
				label={props.retryLabel ?? t("asyncState.reloadFilters")}
				onRetry={props.onRetry}
			/>
		</Alert>
	);
}

export type QueryStatusProps = {
	class?: string;
	errorLabel?: string;
	fetchState: QueryUiFetchState;
	hasData: boolean;
	hasError?: boolean;
	/** Omit the empty status region instead of reserving vertical space. */
	hideWhenIdle?: boolean;
	offlineLabel: string;
	updatingLabel: string;
};

export function QueryStatus(props: QueryStatusProps) {
	const hasStatus = () =>
		props.fetchState === "background-fetching" ||
		(props.fetchState === "paused" && props.hasData) ||
		Boolean(props.hasError && props.hasData);

	return (
		<Show when={!props.hideWhenIdle || hasStatus()}>
			<div
				class={cn(!props.hideWhenIdle && "min-h-6", props.class)}
				data-state-ui-slot="query-status"
			>
				<Switch>
					<Match when={props.fetchState === "background-fetching"}>
						<output
							class="flex items-center gap-2 text-muted-foreground text-sm"
							data-state-ui="background-fetching"
						>
							<span
								aria-hidden="true"
								class="size-2 animate-pulse rounded-full bg-current motion-reduce:animate-none"
							/>
							{props.updatingLabel}
						</output>
					</Match>
					<Match when={props.fetchState === "paused" && props.hasData}>
						<output
							class="flex items-center gap-2 text-muted-foreground text-sm"
							data-state-ui="cached-offline"
						>
							<span
								aria-hidden="true"
								class="size-2 rounded-full bg-warning-foreground"
							/>
							{props.offlineLabel}
						</output>
					</Match>
					<Match when={props.hasError && props.hasData}>
						<output
							class="flex items-center gap-2 text-warning-foreground text-sm"
							data-state-ui="cached-sync-error"
						>
							<span aria-hidden="true" class="size-2 rounded-full bg-current" />
							{props.errorLabel ?? t("asyncState.couldNotLoadTheLatestData")}
						</output>
					</Match>
				</Switch>
			</div>
		</Show>
	);
}
