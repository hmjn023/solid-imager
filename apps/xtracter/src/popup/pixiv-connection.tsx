import { createSignal, onSettled, Show } from "solid-js";
import { readConnectionSettings } from "../connection-settings";
import { t } from "../i18n";
import { PIXIV_BROWSER_PAGE, PIXIV_ORIGIN } from "../pixiv-browser-messages";
import { connectPixivBrowser } from "./pixiv-browser";

export function PixivConnectionButton() {
	const [failed, setFailed] = createSignal(false);
	async function open() {
		setFailed(false);
		try {
			const [active] = await chrome.tabs.query({
				active: true,
				currentWindow: true,
			});
			const target = new URL(chrome.runtime.getURL(PIXIV_BROWSER_PAGE));
			target.hash =
				active?.id !== undefined &&
				URL.parse(active.url ?? "")?.origin === PIXIV_ORIGIN
					? "pixiv/" + active.id
					: "pixiv";
			await chrome.tabs.create({ url: target.href });
		} catch {
			setFailed(true);
		}
	}
	return (
		<section
			class="popup-field"
			aria-label={t("pixivConnection.connectPixivAccount")}
		>
			<button
				type="button"
				class="popup-button popup-button-upload"
				onClick={() => void open()}
			>
				{t("pixivConnection.openConnectionTab")}
			</button>
			<Show when={failed()}>
				<p class="popup-status-error" role="alert">
					{t("pixivConnection.couldNotOpenConnectionTab")}
				</p>
			</Show>
		</section>
	);
}

export function PixivConnectionTab(props: { pixivTabId?: number }) {
	const [server, setServer] = createSignal<string>();
	const [state, setState] = createSignal<{ userId: string; code?: string }>();
	const [message, setMessage] = createSignal("");
	const [busy, setBusy] = createSignal(false);
	let connection: AbortController | undefined;
	const stop = () =>
		connection?.abort(new Error(t("pixivConnection.disconnected")));
	onSettled(() => {
		void readConnectionSettings()
			.then(({ apiUrl }) => setServer(apiUrl))
			.catch(() => setMessage(t("index.failedToLoadSettings")));
		window.addEventListener("pagehide", stop);
		return () => {
			window.removeEventListener("pagehide", stop);
			stop();
		};
	});
	async function issue() {
		const destination = server();
		if (!destination || connection) return;
		connection = new AbortController();
		setBusy(true);
		setMessage("");
		try {
			await connectPixivBrowser(
				destination,
				props.pixivTabId,
				connection.signal,
				setState,
			);
		} catch (error) {
			setMessage(
				error instanceof Error
					? error.message
					: t("pixivConnection.couldNotGenerateAConnectionCode"),
			);
		} finally {
			connection = undefined;
			setBusy(false);
			setState(undefined);
		}
	}
	return (
		<main class="popup pixiv-connection-tab">
			<h1 class="popup-title">{t("pixivConnection.connectPixivAccount")}</h1>
			<p>{t("pixivConnection.keepTabsOpen")}</p>
			<Show when={server()}>
				{(value) => (
					<p class="pixiv-connection-destination">
						{t("pixivConnection.destination", { value0: value() })}
					</p>
				)}
			</Show>
			<Show
				when={!busy()}
				fallback={
					<button
						type="button"
						class="popup-button popup-button-export"
						onClick={stop}
					>
						{t("pixivConnection.disconnect")}
					</button>
				}
			>
				<a
					href="https://accounts.pixiv.net/login"
					target="_blank"
					rel="noopener noreferrer"
				>
					{t("pixivAccount.logInOnPixiv")}
				</a>
				<button
					type="button"
					class="popup-button popup-button-upload"
					disabled={!server()}
					onClick={() => void issue()}
				>
					{t("pixivConnection.generateViewerConnectionCode")}
				</button>
			</Show>
			<Show when={busy() && !state()}>
				<p role="status">{t("status.checking")}</p>
			</Show>
			<Show when={state()}>
				{(value) => (
					<>
						<p>{t("pixivAccount.pixivIDValue", { value0: value().userId })}</p>
						<Show
							when={value().code}
							fallback={
								<p role="status">{t("pixivConnection.viewerConnected")}</p>
							}
						>
							{(code) => (
								<label class="popup-label">
									{t(
										"pixivConnection.connectionCodeForTheViewerValidFor5Minutes",
									)}
									<input
										class="popup-control"
										readonly
										value={code()}
										onFocus={(event) => event.currentTarget.select()}
									/>
								</label>
							)}
						</Show>
					</>
				)}
			</Show>
			<Show when={message()}>
				<p class="popup-status-error" role="alert">
					{message()}
				</p>
			</Show>
		</main>
	);
}
