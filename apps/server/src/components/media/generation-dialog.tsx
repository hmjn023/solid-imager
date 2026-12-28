import {
	createSignal,
	For,
	Show,
	onCleanup,
	onSettled,
	type ParentProps,
} from "solid-js";
import { Button } from "@solid-imager/ui/button";
import { Input } from "@solid-imager/ui/input";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogDescription,
} from "@solid-imager/ui/dialog";
import type {
	GenerationSettings,
	GenerationPreset,
	GenerationHistory,
	GenerationSnapshot,
	GenerationOutput,
} from "@solid-imager/core/generation-presets";
import { t } from "@solid-imager/i18n";
import { orpc } from "~/infrastructure/api-clients/orpc-client";
import { useWorkspaceNavigation } from "~/presentation/workspace-navigation";
import {
	field,
	kindLabel,
	kinds,
	Preview,
	type Ref,
} from "./generation-fields";

type Image = { id: string; mediaSourceId: string; mediaType: string };
type Choice = GenerationSettings["presets"][number];
const api = orpc.generation;
export function GenerationTile(
	props: ParentProps<{ media: Image; bulk?: boolean }>,
) {
	return (
		<div class="group relative h-full w-full">
			{props.children}
			<Show when={!props.bulk && props.media.mediaType === "image"}>
				<div class="absolute right-1 top-1 z-10 opacity-0 focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
					<GenerationButton media={props.media} />
				</div>
			</Show>
		</div>
	);
}

export function GenerationButton(props: { media: Image }) {
	const [target, setTarget] = createSignal<Ref>();
	return (
		<>
			<Button
				variant="secondary"
				size="sm"
				onClick={() =>
					setTarget({
						sourceId: props.media.mediaSourceId,
						mediaId: props.media.id,
					})
				}
			>
				{t("generation.open")}
			</Button>
			<Show when={target()} keyed>
				{(image) => (
					<Dialog
						open
						onOpenChange={(open) => {
							if (!open) setTarget(undefined);
						}}
					>
						<DialogContent class="max-h-dvh overflow-y-auto sm:max-w-3xl">
							<DialogHeader>
								<DialogTitle>{t("generation.title")}</DialogTitle>
								<DialogDescription>
									{t("generation.priority")}
								</DialogDescription>
							</DialogHeader>
							<GenerationForm
								image={image}
								close={() => setTarget(undefined)}
							/>
						</DialogContent>
					</Dialog>
				)}
			</Show>
		</>
	);
}

function GenerationForm(props: { image: Ref; close: () => void }) {
	const navigation = useWorkspaceNavigation();
	const [items, setItems] = createSignal<GenerationPreset[]>([]);
	const [history, setHistory] = createSignal<GenerationHistory | null>(null);
	const [restoredReferences, setRestoredReferences] = createSignal<Ref[]>([]);
	const [settings, setSettings] = createSignal<GenerationSettings>({
		presets: [],
		positive: "",
		negative: "",
		useReferences: true,
		useLoras: true,
		references: [props.image],
		seed: crypto.getRandomValues(new Uint32Array(1))[0],
	});
	const [preview, setPreview] = createSignal<{
		id: string;
		snapshot: GenerationSnapshot;
	}>();
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal("");
	const [status, setStatus] = createSignal("");
	const [outputs, setOutputs] = createSignal<GenerationOutput[]>([]);
	const key = "generation.run." + props.image.mediaId;
	const [active, setActive] = createSignal(sessionStorage.getItem(key) ?? "");
	let timer: ReturnType<typeof setTimeout> | undefined;
	let disposed = false;
	onCleanup(() => {
		disposed = true;
		clearTimeout(timer);
	});
	const chosen = (kind: Choice["kind"]) =>
		settings().presets.find((p) => p.kind === kind);
	function change(update: Partial<GenerationSettings>) {
		setPreview(undefined);
		setError("");
		setSettings((s) => ({ ...s, ...update }));
	}
	function choose(p: Choice) {
		const old = chosen(p.kind);
		const list = settings().presets;
		const presets =
			old?.id === p.id
				? list.filter((item) => item.kind !== p.kind)
				: old
					? list.map((item) => (item.kind === p.kind ? p : item))
					: [...list, p];
		change({ presets });
	}
	function restore(record: GenerationHistory) {
		const { settings: original, revision } = record.snapshot;
		setRestoredReferences(original.references);
		const seed =
			record.output.seed === null ? original.seed : Number(record.output.seed);
		setPreview(undefined);
		setError("");
		setSettings({
			...original,
			revision,
			seed: Number.isSafeInteger(seed) ? seed : original.seed,
			row: record.output.row ?? original.row,
		});
	}
	async function work(action: () => Promise<void>) {
		if (busy()) return;
		setBusy(true);
		setError("");
		try {
			await action();
		} catch (e) {
			setError(e instanceof Error ? e.message : t("generation.failed"));
		} finally {
			setBusy(false);
		}
	}
	onSettled(() => {
		void work(async () => {
			const [list, record] = await Promise.all([
				orpc.generationPresets.list({}),
				api.history({ mediaId: props.image.mediaId }),
			]);
			setItems(list);
			setHistory(record);
			if (active() && !disposed) await refresh("status");
		});
	});
	const pending = () =>
		["pending", "in_progress", "running", "cancelling", "sending"].includes(
			status(),
		);
	async function refresh(action: "run" | "status" | "cancel", id = active()) {
		clearTimeout(timer);
		const result = await api[action]({ id });
		if (disposed) return;
		setStatus(result.status);
		setOutputs(result.outputs);
		if (result.error) setError(result.error);
		if (
			["pending", "in_progress", "running", "cancelling", "sending"].includes(
				result.status,
			)
		)
			timer = setTimeout(() => void work(() => refresh("status")), 1800);
	}
	function submit(id: string) {
		sessionStorage.setItem(key, id);
		setActive(id);
		void work(() => refresh("run", id));
	}
	function reset() {
		clearTimeout(timer);
		setActive("");
		setStatus("");
		setOutputs([]);
		setPreview(undefined);
		setError("");
		sessionStorage.removeItem(key);
	}
	function openOutput(artifactId: string) {
		void work(async () => {
			const result = await api.importOutput({
				id: active(),
				artifactId,
				sourceId: props.image.sourceId,
			});
			if (disposed) return;
			props.close();
			await navigation.open({
				kind: "media",
				sourceId: result.sourceId,
				mediaId: result.mediaId,
			});
		});
	}
	const refs = () => [
		...new Map(
			[
				props.image,
				...settings().references,
				...restoredReferences(),
				...items().flatMap((p) => p.references),
			].map((ref) => [ref.mediaId, ref]),
		).values(),
	];
	return (
		<div class="grid gap-3 text-sm">
			<Show when={error()}>
				<p role="alert" class="break-words text-destructive">
					{error()}
				</p>
			</Show>
			<Show when={busy()}>
				<output>{t("generation.working")}</output>
			</Show>
			<Show
				when={!active()}
				fallback={
					<>
						<output>
							{t("generation.state", {
								status: status() || t("generation.unavailable"),
							})}
						</output>
						<Show when={pending()}>
							<progress class="w-full" aria-label={t("generation.title")} />
						</Show>
						<div class="flex flex-wrap gap-2">
							<Button
								disabled={busy()}
								variant="outline"
								onClick={() => void work(() => refresh("status"))}
							>
								{t("actions.refresh")}
							</Button>
							<Show when={!status()}>
								<Button disabled={busy()} onClick={() => submit(active())}>
									{t("generation.retryRun")}
								</Button>
							</Show>
							<Show when={pending() || status() === "unknown"}>
								<Button
									disabled={busy()}
									variant="destructive"
									onClick={() => void work(() => refresh("cancel"))}
								>
									{t("generation.cancel")}
								</Button>
							</Show>
							<Show when={!busy() && (!status() || status() === "unknown")}>
								<Button
									variant="outline"
									onClick={() => {
										if (window.confirm(t("generation.discardWarning"))) reset();
									}}
								>
									{t("generation.discard")}
								</Button>
							</Show>
							<Show when={!pending() && status() && status() !== "unknown"}>
								<Button disabled={busy()} variant="outline" onClick={reset}>
									{t("generation.again")}
								</Button>
							</Show>
						</div>
						<For each={outputs()}>
							{(out) => (
								<Button
									variant="outline"
									disabled={busy()}
									onClick={() => openOutput(out.artifactId)}
								>
									{t("generation.result", {
										row: out.row ?? t("generation.unavailable"),
										id: out.artifactId.slice(-8),
									})}
								</Button>
							)}
						</For>
					</>
				}
			>
				<fieldset disabled={busy()} class="grid min-w-0 gap-3">
					<Show when={history()}>
						{(record) => (
							<Button variant="secondary" onClick={() => restore(record())}>
								{t("generation.restore")}
							</Button>
						)}
					</Show>
					<For each={kinds}>
						{(kind) => (
							<section class="space-y-1">
								<h3 class="font-medium">{kindLabel(kind)}</h3>
								<div class="flex flex-wrap gap-2">
									<Show when={chosen(kind)}>
										{(current) => (
											<Button
												variant="default"
												class="h-auto sm:h-auto"
												aria-pressed={true}
												onClick={() => choose(current())}
											>
												<Preview image={current().thumbnail} />
												{current().name} ×
											</Button>
										)}
									</Show>
									<For
										each={items().filter(
											(p) => p.kind === kind && p.id !== chosen(kind)?.id,
										)}
									>
										{(item) => (
											<Button
												variant="outline"
												class="h-auto sm:h-auto"
												aria-pressed={false}
												onClick={() => choose(item)}
											>
												<Preview image={item.thumbnail} />
												{item.name}
												<Show
													when={
														item.missingReferences.length ||
														item.missingCharacter
													}
												>
													{t("generation.missing")}
												</Show>
											</Button>
										)}
									</For>
									<Show
										when={
											!chosen(kind) && !items().some((p) => p.kind === kind)
										}
									>
										<p class="text-muted-foreground">{t("generation.none")}</p>
									</Show>
								</div>
							</section>
						)}
					</For>
					<div class="flex flex-wrap gap-3">
						<label>
							<input
								type="checkbox"
								checked={settings().useLoras}
								onChange={(e) => change({ useLoras: e.currentTarget.checked })}
							/>{" "}
							{t("generation.useLoras")}
						</label>
						<label>
							<input
								type="checkbox"
								checked={settings().useReferences}
								onChange={(e) =>
									change({ useReferences: e.currentTarget.checked })
								}
							/>{" "}
							{t("generation.useRefs")}
						</label>
					</div>
					<Show when={settings().row !== undefined}>
						<div>
							{t("generation.rowHint", { row: settings().row ?? 0 })}
							<Button
								variant="ghost"
								onClick={() => change({ row: undefined })}
							>
								{t("actions.remove")}
							</Button>
						</div>
					</Show>
					<Show when={settings().useReferences}>
						<label>
							<input
								type="checkbox"
								checked={settings().excludePresetReferences ?? false}
								onChange={(e) =>
									change({ excludePresetReferences: e.currentTarget.checked })
								}
							/>{" "}
							{t("generation.skipRef")}
						</label>
						<div class="flex flex-wrap gap-2">
							<For each={refs()}>
								{(ref) => {
									const selected = () =>
										settings().references.some(
											(r) => r.mediaId === ref.mediaId,
										);
									return (
										<Button
											aria-label={t("generation.toggleRef", {
												id: ref.mediaId,
											})}
											aria-pressed={selected()}
											class="h-auto sm:h-auto"
											variant={selected() ? "default" : "outline"}
											onClick={() =>
												change({
													references: selected()
														? settings().references.filter(
																(r) => r.mediaId !== ref.mediaId,
															)
														: [...settings().references, ref],
												})
											}
										>
											<Preview image={ref} />
										</Button>
									);
								}}
							</For>
						</div>
					</Show>
					<label>
						{t("generation.positive")}
						<textarea
							class={field}
							value={settings().positive}
							onInput={(e) => change({ positive: e.currentTarget.value })}
						/>
					</label>
					<label>
						{t("generation.negative")}
						<textarea
							class={field}
							value={settings().negative}
							onInput={(e) => change({ negative: e.currentTarget.value })}
						/>
					</label>
					<label>
						{t("generation.seed")}
						<Input
							type="number"
							min="0"
							step="1"
							value={settings().seed}
							onInput={(e) => change({ seed: e.currentTarget.valueAsNumber })}
						/>
					</label>
					<Button
						disabled={
							!Number.isSafeInteger(settings().seed) || settings().seed < 0
						}
						onClick={() =>
							void work(async () => {
								setPreview(await api.prepare(settings()));
							})
						}
					>
						{t("generation.prepare")}
					</Button>
					<Show when={preview()}>
						{(plan) => (
							<section class="grid gap-2 rounded-md border bg-muted p-3">
								<h3>{t("generation.submitted")}</h3>
								<p class="whitespace-pre-wrap">{plan().snapshot.positive}</p>
								<p class="whitespace-pre-wrap">{plan().snapshot.negative}</p>
								<p>
									{plan().snapshot.model} · {plan().snapshot.settings.seed}
								</p>
								<For each={plan().snapshot.loras}>
									{(l) => (
										<p>
											{l.name} · {l.strength} / {l.clipStrength ?? l.strength}
										</p>
									)}
								</For>
								<div class="flex flex-wrap gap-2">
									<For each={plan().snapshot.references}>
										{(ref) => <Preview image={ref} />}
									</For>
								</div>
								<p class="break-all">
									{t("generation.changes", {
										inputs:
											plan().snapshot.changes.join(", ") ||
											t("generation.none"),
									})}
								</p>
								<Button onClick={() => submit(plan().id)}>
									{t("generation.run")}
								</Button>
							</section>
						)}
					</Show>
				</fieldset>
			</Show>
		</div>
	);
}
