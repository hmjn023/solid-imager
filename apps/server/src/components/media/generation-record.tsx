import { For } from "solid-js";
import { t } from "@solid-imager/i18n";
import type { GenerationHistory } from "@solid-imager/core/generation-presets";
import { Preview, kindLabel } from "./generation-fields";

export function GenerationRecord(props: { record: GenerationHistory }) {
	const snapshot = () => props.record.snapshot;
	const output = () => props.record.output;
	const unknown = () => t("generation.unavailable");
	return (
		<details class="rounded-md border bg-muted p-3 text-sm">
			<summary class="cursor-pointer font-medium">
				{t("generation.history")}
			</summary>
			<dl class="mt-3 grid gap-2 break-all">
				<dt>{t("generation.positive")}</dt>
				<dd class="whitespace-pre-wrap">{output().positive ?? unknown()}</dd>
				<dt>{t("generation.negative")}</dt>
				<dd class="whitespace-pre-wrap">{output().negative ?? unknown()}</dd>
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
				<dt>{t("generation.submitted")}</dt>
				<dd>{snapshot().positive}</dd>
				<dd>{snapshot().negative}</dd>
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
	);
}
