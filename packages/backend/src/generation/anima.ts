import { GenerationError } from "./errors";
import { type } from "arktype";
import { readFile } from "node:fs/promises";
import {
	generationSnapshot,
	isUiGraph,
	workflowSchema,
	type GenerationSettings,
} from "@solid-imager/core/generation-presets";
import type { comfyClient } from "./comfy";

const slot = type({
	node: "string",
	type: "string",
	input: "string",
	"widget?": "number.integer >= 0",
});
const profileSchema = type({
	name: "string",
	revision: "string",
	positive: slot,
	negative: slot,
	seed: slot,
	model: slot,
	"rows?": { start: slot, count: slot },
	loras: type({
		name: slot,
		strength: slot,
		"clip?": slot,
		enabled: slot,
	}).array(),
	references: type({ image: slot, enabled: slot }).array(),
});
export async function readProfile() {
	const path = process.env.ANIMA_STACK_PROFILE;
	if (!path) throw new GenerationError("ANIMA_STACK_PROFILE");
	return profileSchema.assert(JSON.parse(await readFile(path, "utf8")));
}
type Slot = typeof slot.infer;
const saved = type({ workflow: "unknown", revision: "string" });
const models = type({
	items: type({ name: "string" }).array(),
	more: "boolean",
});
const validation = type({
	valid: "boolean",
	can_submit: "boolean",
	"plan_id?": "string",
});
export async function prepareAnima(
	client: Pick<ReturnType<typeof comfyClient>, "call" | "upload">,
	profile: typeof profileSchema.infer,
	settings: GenerationSettings,
) {
	const { presets } = settings;
	if (new Set(presets.map((p) => p.kind)).size !== presets.length)
		throw new GenerationError("Duplicate preset kind");
	const loras = settings.useLoras ? presets.flatMap((p) => p.loras) : [];
	const references = settings.useReferences
		? [
				...new Map(
					[
						...settings.references,
						...(settings.excludePresetReferences
							? []
							: presets.flatMap((p) => p.references)),
					].map((ref) => [ref.sourceId + "/" + ref.mediaId, ref]),
				).values(),
			]
		: [];
	if (
		loras.length > profile.loras.length ||
		references.length > profile.references.length
	)
		throw new GenerationError("LoRA / reference capacity exceeded");
	const { workflow, revision } = saved.assert(
		await client.call("workflows", { action: "get", name: profile.name }),
	);
	if (
		revision !== profile.revision ||
		(settings.revision && revision !== settings.revision)
	)
		throw new GenerationError("Workflow revision changed");
	const graph = workflowSchema.assert(structuredClone(workflow));
	const changes: string[] = [];
	const used = new Set<string>();
	function bind(target: Slot) {
		const { node, type: expected, input, widget } = target;
		const path = node + "." + input;
		const fail = () => new GenerationError("Workflow input changed: " + path);
		let values: Record<string, unknown> | unknown[];
		let key: string;
		if (isUiGraph(graph)) {
			const found = graph.nodes.find((n) => String(n.id) === node);
			if (
				!found ||
				found.type !== expected ||
				found.mode === 2 ||
				found.mode === 4 ||
				!found.widgets_values
			)
				throw fail();
			if (
				Array.isArray(found.inputs) &&
				found.inputs.some((i) => i.name === input && i.link != null)
			)
				throw fail();
			values = found.widgets_values;
			key = Array.isArray(values) ? String(widget) : input;
		} else {
			const found = graph[node];
			if (!found || found.class_type !== expected) throw fail();
			values = found.inputs;
			key = input;
		}
		const identity = node + "." + key;
		if (!Object.hasOwn(values, key) || used.has(identity)) throw fail();
		used.add(identity);
		const original = Array.isArray(values) ? values[Number(key)] : values[key];
		if (!["string", "number", "boolean"].includes(typeof original))
			throw fail();
		return {
			original,
			set(value: string | number | boolean) {
				if (typeof value !== typeof original) throw fail();
				if (original !== value) changes.push(path);
				if (Array.isArray(values)) values[Number(key)] = value;
				else values[key] = value;
			},
		};
	}
	const model = bind(profile.model).original;
	if (typeof model !== "string")
		throw new GenerationError("Invalid model input");
	const incompatible = presets.find(
		(p) => p.models.length && !p.models.includes(model),
	);
	if (incompatible)
		throw new GenerationError("Incompatible model: " + incompatible.name);
	const combine = (parts: string[]) =>
		parts
			.map((s) => s.trim())
			.filter(Boolean)
			.join(", ");
	const positive = combine([
		...presets.map((p) => p.positivePrompt),
		settings.positive,
	]);
	const negative = combine([
		...presets.map((p) => p.negativePrompt),
		settings.negative,
	]);
	bind(profile.positive).set(positive);
	bind(profile.negative).set(negative);
	bind(profile.seed).set(settings.seed);
	if (settings.row !== undefined) {
		if (!profile.rows)
			throw new GenerationError("Missing row bindings: start_index / max_rows");
		bind(profile.rows.start).set(settings.row);
		bind(profile.rows.count).set(1);
	}
	for (const [i, slot] of profile.loras.entries()) {
		const lora = loras[i];
		const enabled = bind(slot.enabled);
		if (enabled.original === "On" || enabled.original === "Off")
			enabled.set(lora ? "On" : "Off");
		else enabled.set(Boolean(lora));
		if (!lora) continue;
		bind(slot.name).set(lora.name);
		bind(slot.strength).set(lora.strength);
		if (slot.clip) bind(slot.clip).set(lora.clipStrength ?? lora.strength);
		else if (
			lora.clipStrength !== undefined &&
			lora.clipStrength !== lora.strength
		)
			throw new GenerationError("Missing CLIP strength slot");
	}
	const images = profile.references.map((slot, i) => {
		bind(slot.enabled).set(Boolean(references[i]));
		return bind(slot.image);
	});
	for (const name of new Set(loras.map((l) => l.name))) {
		let offset = 0;
		while (true) {
			const page = models.assert(
				await client.call("search_models", {
					folder: "loras",
					query: name,
					offset,
				}),
			);
			if (page.items.some((m) => m.name === name)) break;
			if (!page.more || !page.items.length)
				throw new GenerationError("Missing LoRA: " + name);
			offset += page.items.length;
		}
	}
	for (const [i, ref] of references.entries())
		images[i].set(await client.upload(ref));
	const checked = validation.assert(
		await client.call("validate_workflow", { workflow: graph, prepare: true }),
	);
	if (!checked.valid || !checked.can_submit || !checked.plan_id)
		throw new GenerationError(
			"Workflow validation failed or submission unavailable",
		);
	return {
		planId: checked.plan_id,
		snapshot: generationSnapshot.assert({
			settings,
			revision,
			model,
			positive,
			negative,
			loras,
			references,
			changes,
		}),
	};
}
