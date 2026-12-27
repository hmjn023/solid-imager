import { createEventListener } from "@solid-primitives/event-listener";
import { t } from "@solid-imager/i18n";
import type { AppContractClient } from "@solid-imager/core/contract";
import { pixivAnimationPath, resolveServerUrl } from "@solid-imager/core/http";
import {
	canTransferPixivSession,
	pixivCodeSchema,
	pixivViewerSessionSchema,
	pixivWebSessionSchema,
	type PixivViewerSession,
} from "@solid-imager/core/external-viewer";
import { type } from "arktype";
import {
	createEffect,
	createMemo,
	createSignal,
	onCleanup,
	onSettled,
	Show,
	untrack,
} from "solid-js";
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
import { Button, buttonVariants } from "../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../primitives/dialog";
import { Input } from "../primitives/input";
import { Label } from "../primitives/label";
import { pixivQueryScope } from "./query-options";

const SESSION_CHECK_INTERVAL_MS = 60_000;

export type ViewerFetch = (
	url: string,
	init?: RequestInit,
) => Promise<Response>;
export type PixivClientFactory = (
	base: string,
	request: ViewerFetch,
) => AppContractClient["viewer"];

// null denotes the embedded backend. The transport URL may contain a temporary relay key.
export type ViewerConnection = { id: string; url: string | null };
export function createPixivAccount(
	base: string,
	createViewer: PixivClientFactory,
	send: ViewerFetch = fetch,
	connection?: ViewerConnection,
) {
	const destination = connection ? connection.url : base;
	const identity = connection
		? JSON.stringify([connection.id, destination])
		: base;
	const allowed =
		destination === null || canTransferPixivSession(new URL(destination));
	const storageKey = "solid-imager:pixiv-session:" + identity;
	let disposed = false;
	onCleanup(() => {
		disposed = true;
	});
	let checkPending = false;
	let checkRestoredSession = false;
	let nextCheckAt = 0;
	const [session, setSession] = createSignal<PixivViewerSession>();
	const [ready, setReady] = createSignal(false);
	const [notice, setNotice] = createSignal("");
	const transport = createMemo(() => {
		const token = session()?.token;
		const request: ViewerFetch = async (url, init) => {
			const headers = new Headers(init?.headers);
			if (token) headers.set("Authorization", "Bearer " + token);
			const response = await send(url, {
				...init,
				headers,
				redirect: "error",
				cache: "no-store",
			});
			if (response.status === 401 && token && session()?.token === token) {
				save(undefined);
				setNotice(t("pixivAccount.yourPixivSessionExpiredReconnectToContinue"));
			}
			return response;
		};
		return {
			viewer: createViewer(base, request),
			animation: async (id: number) => {
				const res = await request(
					resolveServerUrl(base, pixivAnimationPath(id)),
				);
				if (!res.ok) throw new Error(t("pixivAccount.couldNotLoadUgoira"));
				return URL.createObjectURL(await res.blob());
			},
		};
	});
	function save(next: PixivViewerSession | undefined) {
		// A newer instance of the viewer can already own this tab's storage key.
		if (disposed) return;
		checkPending = false;
		nextCheckAt = 0;
		setSession(next);
		try {
			if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
			else sessionStorage.removeItem(storageKey);
		} catch {
			/* Connection still works for the current view without storage. */
		}
	}
	function check() {
		const current = session();
		if (!current || checkPending || Date.now() < nextCheckAt) return;
		checkPending = true;
		void transport()
			.viewer.checkPixivSession()
			.then(() => {
				if (session() === current) setNotice("");
			})
			.catch(() => {
				if (session() === current)
					setNotice(t("pixivAccount.couldNotVerifyThePixivConnection"));
			})
			.finally(() => {
				if (session() === current) {
					checkPending = false;
					nextCheckAt = Date.now() + SESSION_CHECK_INTERVAL_MS;
				}
			});
	}
	onSettled(() => {
		try {
			const parsed = pixivViewerSessionSchema(
				JSON.parse(sessionStorage.getItem(storageKey) ?? "null"),
			);
			if (
				allowed &&
				!(parsed instanceof type.errors) &&
				parsed.expiresAt > Date.now()
			) {
				checkRestoredSession = true;
				setSession(parsed);
			} else save(undefined);
		} catch {
			save(undefined);
		}
		setReady(true);
	});
	createEventListener(() => window, "focus", check);
	createEffect(session, (current) => {
		if (!current) return;
		if (checkRestoredSession) {
			checkRestoredSession = false;
			untrack(check);
		}
		const timeout = setTimeout(
			() => {
				save(undefined);
				setNotice(t("pixivAccount.thePixivConnectionExpired"));
			},
			Math.max(0, current.expiresAt - Date.now()),
		);
		return () => clearTimeout(timeout);
	});
	return {
		session,
		ready,
		notice,
		setNotice,
		transport,
		identity,
		supportsExtension: destination !== null,
		historyScope: () =>
			ready()
				? JSON.stringify([identity, session()?.userId ?? "guest"])
				: undefined,
		base: destination ?? t("desktop.localLibrary"),
		scope: () =>
			pixivQueryScope(identity, session()?.userId, session()?.expiresAt),
		async login(value: string, useCookie: boolean) {
			if (!allowed)
				throw new Error(t("pixivAccount.useAnHTTPSOrLocalhostServerToConnect"));
			const viewer = transport().viewer;
			let code = value.trim();
			if (useCookie) {
				const credential = pixivWebSessionSchema(code);
				if (credential instanceof type.errors)
					throw new Error(t("pixivAccount.checkYourPHPSESSIDValue"));
				code = (await viewer.issuePixivCode({ sessionId: credential })).code;
			}
			const input = pixivCodeSchema({ code });
			if (input instanceof type.errors)
				throw new Error(
					t("pixivAccount.enterTheConnectionCodeShownInXtracter"),
				);
			const next = await viewer.loginPixiv(input);
			save(next);
			setNotice("");
		},
		async logout() {
			await transport().viewer.logoutPixiv();
			save(undefined);
			setNotice("");
		},
	};
}

export function PixivAccountDialog(props: {
	account: ReturnType<typeof createPixivAccount>;
	openPixivLogin?: () => Promise<void>;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onCloseAutoFocus: (event: Event) => void;
}) {
	const account = props.account;
	const [code, setCode] = createSignal("");
	const [busy, setBusy] = createSignal(false);
	const [useCookie, setUseCookie] = createSignal(!account.supportsExtension);
	const [confirmDiscard, setConfirmDiscard] = createSignal(false);
	const isDirty = () => !account.session() && code().trim().length > 0;
	const forceClose = () => {
		setConfirmDiscard(false);
		setCode("");
		setUseCookie(!account.supportsExtension);
		props.onOpenChange(false);
	};
	const close = (value: boolean) => {
		if (!value && busy()) return;
		if (!value && isDirty()) {
			setConfirmDiscard(true);
			return;
		}
		props.onOpenChange(value);
		if (!value) {
			setConfirmDiscard(false);
			setCode("");
			setUseCookie(!account.supportsExtension);
		}
	};
	async function submit() {
		if (busy()) return;
		setBusy(true);
		try {
			if (account.session()) await account.logout();
			else {
				const value = code();
				if (useCookie()) setCode("");
				await account.login(value, useCookie());
			}
		} catch (error) {
			account.setNotice(
				error instanceof Error
					? error.message
					: t("pixivAccount.couldNotChangeTheConnection"),
			);
			return;
		} finally {
			setBusy(false);
		}
		forceClose();
	}
	return (
		<>
			<Dialog open={props.open} onOpenChange={close}>
				<DialogContent
					class="workspace-theme"
					closeDisabled={busy()}
					animateOnClose={false}
					onCloseAutoFocus={props.onCloseAutoFocus}
				>
					<DialogHeader>
						<DialogTitle>{t("pixivAccount.pixivAccount")}</DialogTitle>
						<DialogDescription>
							{account.session()
								? t("pixivAccount.theAccountUsedByThisTabSViewer")
								: t("pixivAccount.connectTheAccountSignedInOnTheOfficialPixiv")}
						</DialogDescription>
					</DialogHeader>
					<Show when={!account.session()}>
						<p class="text-sm text-muted-foreground">
							{t("pixivScreen.followLogin")}
						</p>
					</Show>
					<form
						class="grid gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							void submit();
						}}
					>
						<Show
							when={account.session()}
							fallback={
								<>
									<Show
										keyed
										when={props.openPixivLogin}
										fallback={
											<a
												class={buttonVariants({ variant: "outline" })}
												href="https://accounts.pixiv.net/login"
												target="_blank"
												rel="noopener noreferrer"
											>
												{t("pixivAccount.logInOnPixiv")}
											</a>
										}
									>
										{(openLogin) => (
											<Button
												type="button"
												variant="outline"
												onClick={() => {
													void openLogin().catch(() => {
														account.setNotice(
															t(
																"pixivAccount.couldNotOpenPixivInYourDefaultBrowser",
															),
														);
													});
												}}
											>
												{t("pixivAccount.logInOnPixiv")}
											</Button>
										)}
									</Show>
									<p class="break-all text-sm text-muted-foreground">
										{useCookie()
											? t(
													"pixivAccount.enterThePHPSESSIDFromYourBrowserCookiesToSend",
												) +
												account.base +
												t("pixivAccount.message")
											: t("pixivAccount.setTheXtracterExtensionDestinationTo") +
												account.base +
												t("pixivAccount.andGenerateAConnectionCode")}
									</p>
									<Show when={!useCookie()}>
										<p class="text-sm text-muted-foreground">
											{t("pixivConnection.keepTabsOpen")}
										</p>
									</Show>
									<div class="grid gap-2">
										<Label for="pixiv-code">
											{useCookie()
												? t("pixivAccount.pHPSESSID")
												: t("pixivAccount.connectionCode")}
										</Label>
										<Input
											id="pixiv-code"
											data-method={useCookie() ? "cookie" : "extension"}
											type="password"
											autocomplete="off"
											spellcheck={false}
											value={code()}
											onInput={(e) => setCode(e.currentTarget.value)}
											required
										/>
									</div>
									<Show when={account.supportsExtension}>
										<Button
											data-pixiv-switch-method=""
											type="button"
											variant="link"
											disabled={busy()}
											onClick={() => {
												setCode("");
												setUseCookie(!useCookie());
												account.setNotice("");
											}}
										>
											{useCookie()
												? t("pixivAccount.useConnectionCode")
												: t("pixivAccount.connectWithoutTheExtension")}
										</Button>
									</Show>
								</>
							}
						>
							{(connected) => (
								<>
									<p>
										{t("pixivAccount.pixivIDValue", {
											value0: connected().userId,
										})}
									</p>
									<Show when={connected().connection === "browser"}>
										<p class="text-sm text-muted-foreground">
											{t("pixivConnection.keepTabsOpen")}
										</p>
									</Show>
								</>
							)}
						</Show>
						<Show when={account.notice()}>
							<p role="alert" class="text-sm text-destructive">
								{account.notice()}
							</p>
						</Show>
						<DialogFooter>
							<Button
								type="button"
								variant="outline"
								disabled={busy()}
								onClick={() => close(false)}
							>
								{t("actions.cancel")}
							</Button>
							<Button
								type="submit"
								disabled={busy() || (!account.session() && !code().trim())}
							>
								{busy()
									? t("status.processing")
									: account.session()
										? t("pixivAccount.logOutOfThisViewer")
										: t("pixivAccount.connect")}
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
			<AlertDialog
				onOpenChange={setConfirmDiscard}
				open={props.open && confirmDiscard()}
			>
				<AlertDialogContent class="workspace-theme rounded-lg sm:max-w-dialog-xs">
					<AlertDialogHeader>
						<AlertDialogTitle>
							{t("dialogs.discardUnsavedChanges")}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{t("dialogs.theChangesInThisFormHaveNotBeenSaved")}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel class="min-h-11 sm:min-h-9">
							{t("configScreen.keepEditing")}
						</AlertDialogCancel>
						<AlertDialogAction
							class="min-h-11 sm:min-h-9"
							onClick={forceClose}
							variant="destructive"
						>
							{t("actions.discard")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}
