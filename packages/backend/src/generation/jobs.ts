import { bindJsonb } from "@solid-imager/db";
import { GenerationError } from "./errors";
import { type } from "arktype";
import { eq } from "drizzle-orm";
import { generationRuns } from "@solid-imager/db/schema";
import {
	generationOutput,
	generationSnapshot,
	type GenerationSettings,
} from "@solid-imager/core/generation-presets";
import { getExecutor } from "../db/executor";
import { comfyClient } from "./comfy";
import { prepareAnima, readProfile } from "./anima";

const job = type({ prompt_id: "string", status: "string" });
const files = type({
	outputs: type({
		"artifact_id?": "string",
		"name?": "string",
		node: "string",
		"generation?": {
			"row_index?": "number | null",
			"batch_index?": "number | null",
			"positive?": "string | null",
			"negative?": "string | null",
			"seed?": "string | null",
		},
	}).array(),
});
export async function prepare(settings: GenerationSettings) {
	const prepared = await prepareAnima(
		comfyClient(),
		await readProfile(),
		settings,
	);
	const [row] = await getExecutor()
		.insert(generationRuns)
		.values({ planId: prepared.planId, snapshot: bindJsonb(prepared.snapshot) })
		.returning({ id: generationRuns.id });
	return { id: row.id, snapshot: prepared.snapshot };
}
export async function getRun(id: string) {
	const [row] = await getExecutor()
		.select()
		.from(generationRuns)
		.where(eq(generationRuns.id, id));
	if (!row) throw new GenerationError("Unknown generation");
	return { ...row, snapshot: generationSnapshot.assert(row.snapshot) };
}
export async function submit(
	client: Pick<ReturnType<typeof comfyClient>, "call">,
	id: string,
	planId: string,
) {
	// Repeating a plan and request_id re-queries the owned prompt on comfy-mcp.
	const args = { request_id: id, plan_id: planId };
	try {
		return job.assert(await client.call("run_workflow", args));
	} catch (error) {
		if (!(error instanceof TypeError || error instanceof DOMException))
			throw error;
		return job.assert(await client.call("run_workflow", args));
	}
}
export async function generationAction(
	id: string,
	action: "run" | "status" | "cancel",
) {
	const row = await getRun(id);
	const client = comfyClient();
	let promptId = row.promptId;
	if (!promptId) {
		if (action !== "run")
			throw new GenerationError("Generation has not been submitted");
		const launched = await submit(client, id, row.planId);
		promptId = launched.prompt_id;
		await getExecutor()
			.update(generationRuns)
			.set({ promptId })
			.where(eq(generationRuns.id, id));
	}
	const args = { prompt_id: promptId };
	const current = job.assert(
		await client.call("job", {
			...args,
			action: action === "cancel" ? "cancel" : "status",
		}),
	);
	const status = current.status;
	if (["failed", "rejected", "lost", "unverified"].includes(status)) {
		const details = type({
			"error?": { "type?": "string", "exception_type?": "string" },
		})(await client.call("job", { ...args, action: "error" }));
		const reason =
			details instanceof type.errors
				? undefined
				: (details.error?.exception_type ?? details.error?.type);
		return { promptId, status, outputs: [], error: reason ?? status };
	}
	if (status !== "completed" && status !== "partial")
		return { promptId, status, outputs: [] };
	const result = files.assert(await client.call("fetch_outputs", args));
	const outputs = result.outputs.flatMap((o) => {
		if (!o.artifact_id || !o.name || !/[.](png|webp|jpe?g)$/i.test(o.name))
			return [];
		const meta = o.generation;
		return [
			generationOutput.assert({
				artifactId: o.artifact_id,
				node: o.node,
				row: meta?.row_index ?? null,
				batch: meta?.batch_index ?? null,
				positive: meta?.positive ?? null,
				negative: meta?.negative ?? null,
				seed: meta?.seed ?? null,
			}),
		];
	});
	return { promptId, status, outputs };
}
