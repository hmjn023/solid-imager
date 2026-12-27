import type { DesktopBridge } from "@solid-imager/core/contract";
import { t } from "@solid-imager/i18n";
import { Button } from "@solid-imager/ui/button";
import { ManagementHeader } from "@solid-imager/ui/management-layout";
import { useQuery } from "@tanstack/solid-query";
import { createSignal, For, Show } from "solid-js";

export function DesktopModels(props: { models: DesktopBridge["models"] }) {
	const query = useQuery(() => ({
		queryKey: ["desktop", "models"],
		queryFn: () => props.models({ action: "list" }),
		refetchInterval: (query) =>
			query.state.data?.some((item) => item.status === "downloading")
				? 500
				: 3000,
	}));
	const [error, setError] = createSignal(false);
	const [confirm, setConfirm] = createSignal<string>();
	async function run(command: Parameters<DesktopBridge["models"]>[0]) {
		setError(false);
		setConfirm(undefined);
		try {
			await props.models(command);
			await query.refetch();
		} catch {
			setError(true);
		}
	}
	return (
		<section class="flex h-full min-h-0 min-w-0 flex-col bg-background">
			<ManagementHeader
				title={t("desktop.models")}
				description={t("desktop.modelsHint")}
			/>
			<div class="min-h-0 flex-1 overflow-y-auto px-4 py-5 lg:px-6">
				<div class="max-w-3xl divide-y rounded-lg border bg-card">
					<For each={query.data}>
						{(item) => (
							<div
								class="flex flex-wrap items-center gap-4 p-4"
								data-model={item.id}
								data-state={item.status}
							>
								<div class="min-w-48 flex-1 space-y-1">
									<h2 class="text-sm font-semibold">{item.name}</h2>
									<p class="text-sm text-muted-foreground">
										{t("desktop.modelSize", {
											size: Math.ceil(item.bytes / 1000000),
										})}
									</p>
									<Show when={item.status === "downloading"}>
										<progress
											aria-label={item.name}
											class="w-full accent-primary"
											value={item.received}
											max={item.bytes}
										/>
									</Show>
								</div>
								<output class="text-sm">
									{item.status === "ready"
										? t("desktop.ready")
										: item.status === "failed"
											? t("desktop.failed")
											: item.status === "missing"
												? t("desktop.missing")
												: t("desktop.downloading", {
														percent: Math.floor(
															(item.received / item.bytes) * 100,
														),
													})}
								</output>
								<Show
									when={item.status === "ready"}
									fallback={
										<Button
											data-model-action={
												item.status === "downloading" ? "cancel" : "download"
											}
											variant={
												item.status === "downloading" ? "outline" : "default"
											}
											onClick={() =>
												void run({
													id: item.id,
													action:
														item.status === "downloading"
															? "cancel"
															: "download",
												})
											}
										>
											{item.status === "downloading"
												? t("actions.cancel")
												: item.status === "failed"
													? t("actions.retry")
													: t("desktop.download")}
										</Button>
									}
								>
									<Show
										when={confirm() === item.id}
										fallback={
											<Button
												variant="outline"
												data-model-action="remove"
												onClick={() => setConfirm(item.id)}
											>
												{t("actions.delete")}
											</Button>
										}
									>
										<Button
											variant="outline"
											onClick={() => setConfirm(undefined)}
										>
											{t("actions.cancel")}
										</Button>
										<Button
											data-model-action="confirm"
											variant="destructive"
											onClick={() =>
												void run({ action: "remove", id: item.id })
											}
										>
											{t("desktop.removeModel")}
										</Button>
									</Show>
								</Show>
							</div>
						)}
					</For>
				</div>
				<Show when={error() || query.isError}>
					<p class="mt-3 text-sm text-destructive" role="alert">
						{t("desktop.modelError")}
					</p>
				</Show>
			</div>
		</section>
	);
}
