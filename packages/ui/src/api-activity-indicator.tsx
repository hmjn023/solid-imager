import { t } from "@solid-imager/i18n";
import { useIsFetching, useIsMutating } from "@tanstack/solid-query";
import {
	createMemo,
	createSignal,
	createEffect,
	onSettled,
	Show,
} from "solid-js";
import { isServer } from "@solidjs/web";

const SLOW_REQUEST_DELAY_MS = 900;

function getOnlineStatus(): boolean {
	if (isServer || typeof navigator === "undefined") {
		return true;
	}
	return navigator.onLine;
}

export function ApiActivityIndicator() {
	const isFetching = useIsFetching(() => ({
		type: "active",
		predicate: (query) =>
			query.state.data === undefined &&
			query.meta?.showGlobalActivity !== false,
	}));
	const isMutating = useIsMutating(() => ({
		predicate: (mutation) =>
			!mutation.state.isPaused && mutation.meta?.showGlobalActivity !== false,
	}));
	const [isOnline, setIsOnline] = createSignal(getOnlineStatus());
	const [showSlowRequest, setShowSlowRequest] = createSignal(false);

	const isWaiting = createMemo(() => isFetching() > 0 || isMutating() > 0);
	const isVisible = () => !isOnline() || (isWaiting() && showSlowRequest());

	createEffect(
		() => isOnline() && isWaiting(),
		(waiting) => {
			if (!waiting) {
				setShowSlowRequest(false);
				return;
			}

			const timer = setTimeout(() => {
				setShowSlowRequest(true);
			}, SLOW_REQUEST_DELAY_MS);

			return () => {
				clearTimeout(timer);
			};
		},
	);

	onSettled(() => {
		setIsOnline(getOnlineStatus());
		const handleOnline = () => setIsOnline(true);
		const handleOffline = () => setIsOnline(false);

		window.addEventListener("online", handleOnline);
		window.addEventListener("offline", handleOffline);

		return () => {
			window.removeEventListener("online", handleOnline);
			window.removeEventListener("offline", handleOffline);
		};
	});

	return (
		<div aria-atomic="true" aria-live="polite">
			<Show when={isVisible()}>
				<div class="pointer-events-none fixed top-16 left-1/2 z-api-indicator flex max-w-viewport-gutter -translate-x-1/2 items-center gap-2 rounded-md border border-border bg-popover px-3 py-2 text-popover-foreground text-sm shadow-lg md:top-3">
					<Show when={isOnline()}>
						<span
							aria-hidden="true"
							class="inline-block size-2 rounded-full bg-warning-foreground motion-safe:animate-pulse"
						/>
					</Show>
					<Show when={!isOnline()}>
						<span
							aria-hidden="true"
							class="inline-block size-2 rounded-full bg-destructive"
						/>
					</Show>
					<span class="text-foreground">
						{isOnline()
							? t("apiActivityIndicator.waitingForTheAPIResponse")
							: t(
									"apiActivityIndicator.couldNotConnectToTheAPICheckYourNetwork",
								)}
					</span>
				</div>
			</Show>
		</div>
	);
}
