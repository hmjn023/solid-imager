import { GenerationRecordContext } from "@solid-imager/ui/media-runtime";
import { toast } from "@solid-imager/ui/toast";
import { orpc } from "~/infrastructure/api-clients/orpc-client";
import { createSignal, onSettled, Show, type ParentProps } from "solid-js";
import { Button } from "@solid-imager/ui/button";
import { For } from "solid-js";
import { t } from "@solid-imager/i18n";
import type { GenerationHistory } from "@solid-imager/core/generation-presets";
import { Preview, kindLabel } from "./generation-fields";

export function GenerationHistoryProvider(
	props: ParentProps<{ mediaId: string; image: boolean }>,
) {
	const [history, setHistory] = createSignal<GenerationHistory | null>(null);
	const [failed, setFailed] = createSignal(false);
	onSettled(() => {
		if (props.image)
			void orpc.generation
				.history({ mediaId: props.mediaId })
				.then(setHistory)
				.catch(() => setFailed(true));
	});

	return (
		<GenerationRecordContext
			value={{
				available: () => !!history() || failed(),
				render: () => (
					<>
						<Show when={failed()}>
							<p role="alert">{t("generation.historyError")}</p>
						</Show>
						<Show when={history()}>
							{(record) => <GenerationRecord record={record()} />}
						</Show>
					</>
				),
			}}
		>
			{props.children}
		</GenerationRecordContext>
	);
}
function GenerationRecord(props: { record: GenerationHistory }) {
	async function copyRecord() {
		const { id, promptId, snapshot, output } = props.record;
		try {
			await navigator.clipboard.writeText(
				JSON.stringify({ id, promptId, snapshot, output }, null, 2),
			);
			toast.success(t("clipboardCopy.copiedToClipboard"));
		} catch {
			toast.error(t("clipboardCopy.failedToCopy"));
		}
	}
	const snapshot = () => props.record.snapshot;
	const output = () => props.record.output;
	const unknown = () => t("generation.unavailable");
	return (
		<section class="grid min-w-0 gap-3 border-b pb-3 text-sm">
			<h4 class="font-medium">{t("generation.record")}</h4>
			<dl class="grid grid-cols-2 gap-1 break-all">
				<For each={snapshot().settings.presets}>
					{(p) => (
						<>
							<dt class="text-muted-foreground">{kindLabel(p.kind)}</dt>
							<dd>{p.name}</dd>
						</>
					)}
				</For>
				<dt class="text-muted-foreground">{t("generation.model")}</dt>
				<dd>{snapshot().model}</dd>
				<dt class="text-muted-foreground">{t("generation.seed")}</dt>
				<dd>{output().seed ?? snapshot().settings.seed}</dd>
				<dt class="text-muted-foreground">{t("generation.loras")}</dt>
				<dd>{snapshot().loras.length}</dd>
			</dl>
			<Button variant="outline" onClick={() => void copyRecord()}>
				{t("generation.copyRecord")}
			</Button>
			<details>
				<summary class="cursor-pointer">{t("mediaSidebar.prompt")}</summary>
				<dl class="grid gap-2 break-all rounded-md bg-muted p-2">
					<dt>{t("generation.positive")}</dt>
					<dd class="whitespace-pre-wrap">{output().positive ?? unknown()}</dd>
					<dt>{t("generation.negative")}</dt>
					<dd class="whitespace-pre-wrap">{output().negative ?? unknown()}</dd>
					<dt>{t("generation.submitted")}</dt>
					<dd>{snapshot().positive}</dd>
					<dd>{snapshot().negative}</dd>
				</dl>
			</details>
			<details>
				<summary class="cursor-pointer">
					{t("generation.reference")} · {t("generation.loras")}
				</summary>
				<dl class="grid gap-2 break-all">
					<dt>{t("generation.lora")}</dt>
					<dd>
						<For each={snapshot().loras} fallback={t("generation.none")}>
							{(l) => (
								<p>
									{l.name} · {l.strength} / {l.clipStrength ?? l.strength}
								</p>
							)}
						</For>
					</dd>
					<dt>{t("generation.reference")}</dt>
					<dd>
						<For each={snapshot().references} fallback={t("generation.none")}>
							{(ref) => (
								<div class="flex items-center gap-2">
									<Preview image={ref} />
									{ref.mediaId}
								</div>
							)}
						</For>
					</dd>
				</dl>
			</details>
			<details>
				<summary class="cursor-pointer">{t("generation.execution")}</summary>
				<dl class="grid gap-1 break-all rounded-md bg-muted p-2">
					<dt>{t("generation.row")}</dt>
					<dd>{output().row ?? unknown()}</dd>
					<dt>{t("generation.batch")}</dt>
					<dd>{output().batch ?? unknown()}</dd>
					<dt>{t("generation.seed")}</dt>
					<dd>{output().seed ?? unknown()}</dd>
					<dt>{t("generation.model")}</dt>
					<dd>{snapshot().model}</dd>
					<dt>{t("generation.version")}</dt>
					<dd>{snapshot().revision}</dd>
					<dt>{t("generation.promptId")}</dt>
					<dd>{props.record.promptId}</dd>
					<dt>{t("generation.artifact")}</dt>
					<dd>{output().artifactId}</dd>
				</dl>
				<For each={snapshot().settings.presets}>
					{(p) => (
						<details class="mt-2 rounded-md border bg-card p-2">
							<summary class="cursor-pointer">
								{kindLabel(p.kind)} · {p.name}
							</summary>
							<pre class="whitespace-pre-wrap break-all text-xs">
								{JSON.stringify(p, null, 2)}
							</pre>
						</details>
					)}
				</For>
			</details>
		</section>
	);
}
