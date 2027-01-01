import type { Project } from "@solid-imager/core/projects";
import type { AppContractClient } from "@solid-imager/core/contract";
import { t } from "@solid-imager/i18n";
import { useQueryClient } from "@tanstack/solid-query";
import { createMemo, createSignal, onCleanup, Show } from "solid-js";
import type { createViewerImports } from "./viewer-imports";
import { Button } from "../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../primitives/dialog";
import { Input } from "../primitives/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "../primitives/select";
import { projectsQueryKeys } from "../query-options/projects-query";
import { createRequest } from "../utils/create-request";
import type { ViewerBatch, ViewerProgress } from "./bulk-import";

export type ViewerBulkOperations = {
	projects: Pick<AppContractClient["projects"], "list" | "create">;
	imports: ReturnType<typeof createViewerImports>;
};
export type ViewerImportPlan = {
	enqueue: ViewerBatch;
	title: string;
	description: string;
	pixiv: boolean;
};
export function BulkImportDialog(
	props: ViewerBulkOperations & {
		plan: ViewerImportPlan;
		onClose: (changed: boolean) => void;
	},
) {
	const client = useQueryClient();
	const projects = createRequest(
		() => true,
		() => props.projects.list(),
	);
	const [choice, setChoice] = createSignal("");
	const [name, setName] = createSignal("");
	const [mount, setMount] = createSignal<HTMLDivElement>();
	const [progress, setProgress] = createSignal<ViewerProgress>({
		added: 0,
		skipped: 0,
	});
	const [phase, setPhase] = createSignal<
		"ready" | "running" | "stopping" | "stopped" | "done" | "limited" | "error"
	>("ready");
	const [error, setError] = createSignal("");
	const busy = () => phase() === "running" || phase() === "stopping";
	const complete = () =>
		phase() === "done" || phase() === "limited" || phase() === "stopped";
	const [created, setCreated] = createSignal<Project>();
	const allProjects = createMemo(() => {
		const saved = created();
		const entries = projects.data() ?? [];
		return saved
			? [saved, ...entries.filter((p) => p.id !== saved.id)]
			: entries;
	});
	const options = createMemo(() => [
		{ id: "", name: t("generation.none") },
		...allProjects().filter((project) => !project.archivedAt),
		{ id: "new", name: t("viewerBulk.create") },
	]);
	const selected = () => options().find((option) => option.id === choice());
	const duplicate = () =>
		choice() === "new" &&
		!!name().trim() &&
		allProjects().some((project) => project.name === name().trim());
	const canStart = () =>
		!busy() &&
		!complete() &&
		!!selected() &&
		(choice() !== "new" || (!!name().trim() && !duplicate()));
	let controller: AbortController | undefined;
	onCleanup(() => controller?.abort());
	const close = () => {
		if (!busy()) props.onClose(complete() || progress().added > 0);
	};
	async function start() {
		if (controller || !canStart()) return;
		const run = new AbortController();
		controller = run;
		setPhase("running");
		setError("");

		try {
			let project = choice() ? selected()?.name : undefined;
			if (choice() === "new") {
				const saved = await props.projects.create({ name: name().trim() });
				setCreated(saved);
				setChoice(saved.id);
				project = saved.name;
				void client.invalidateQueries({ queryKey: projectsQueryKeys.all() });
			}
			const result = await props.plan.enqueue({
				signal: run.signal,
				addBatch: props.imports.addBatch,
				project,
				onProgress: setProgress,
			});
			setPhase(result.limited ? "limited" : "done");
		} catch (reason) {
			if (run.signal.aborted) setPhase("stopped");
			else {
				setError(
					reason instanceof Error ? reason.message : t("detail.pleaseRetry"),
				);
				setPhase("error");
			}
		} finally {
			controller = undefined;
		}
	}
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			<DialogContent showCloseButton={!complete()} closeDisabled={busy()}>
				<DialogHeader>
					<DialogTitle>{props.plan.title}</DialogTitle>
					<DialogDescription class="break-words">
						{props.plan.description}
					</DialogDescription>
				</DialogHeader>
				<Show when={!complete()}>
					<div ref={setMount} class="min-w-0 space-y-2">
						<Select
							class="grid gap-2"
							options={options()}
							value={selected()}
							optionTextValue="name"
							optionValue="id"
							onChange={(value) => setChoice(value.id)}
							disabled={busy() || progress().added > 0 || projects.loading()}
							disallowEmptySelection
							itemComponent={(item) => (
								<SelectItem item={item.item}>
									{item.item.rawValue.name}
								</SelectItem>
							)}
						>
							<SelectLabel>{t("viewerBulk.project")}</SelectLabel>
							<SelectTrigger>
								<SelectValue>{() => selected()?.name}</SelectValue>
							</SelectTrigger>
							<SelectContent portalMount={mount()} />
						</Select>
						<Show when={projects.error()}>
							<Button
								variant="outline"
								size="sm"
								onClick={() => void projects.refetch().catch(() => undefined)}
							>
								{t("viewerBulk.retryProjects")}
							</Button>
						</Show>
						<Show when={choice() === "new"}>
							<label class="grid gap-1 text-sm">
								{t("viewerBulk.name")}
								<Input
									disabled={busy()}
									value={name()}
									onInput={(e) => setName(e.currentTarget.value)}
								/>
							</label>
							<Show when={duplicate()}>
								<p class="text-sm text-destructive" role="alert">
									{t("viewerBulk.duplicate")}
								</p>
							</Show>
						</Show>
					</div>
					<p class="text-sm text-muted-foreground">
						{props.plan.pixiv
							? t("viewerBulk.pixivHint")
							: t("viewerBulk.hint")}
					</p>
				</Show>
				<Show when={phase() !== "ready"}>
					<output class="grid gap-1 text-sm">
						{t("viewerBulk.progress", progress())}
						<Show when={phase() === "limited"}>{t("viewerBulk.limit")}</Show>
						<Show when={phase() === "stopped"}>{t("viewerBulk.stopped")}</Show>
						<Show when={complete()}>
							{t("detail.chooseADestinationFromTheSidebarImportInboxTo")}
						</Show>
					</output>
				</Show>
				<Show when={error()}>
					<p role="alert" class="break-words text-sm text-destructive">
						{error()}
					</p>
				</Show>
				<DialogFooter>
					<Show
						when={busy()}
						fallback={
							<>
								<Button variant="outline" onClick={close}>
									{complete() ? t("actions.close") : t("actions.cancel")}
								</Button>
								<Show when={!complete()}>
									<Button disabled={!canStart()} onClick={() => void start()}>
										{phase() === "error"
											? t("actions.retry")
											: choice() === "new"
												? t("viewerBulk.createAndAdd")
												: t("viewerBulk.add")}
									</Button>
								</Show>
							</>
						}
					>
						<Button
							variant="outline"
							disabled={phase() === "stopping"}
							onClick={() => {
								setPhase("stopping");
								controller?.abort();
							}}
						>
							{phase() === "stopping"
								? t("viewerBulk.stopping")
								: t("viewerBulk.stop")}
						</Button>
					</Show>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
