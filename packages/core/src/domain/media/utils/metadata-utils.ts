import "../../../ark.config";
import { type } from "arktype";
import type { ExtractedData } from "../schemas";
import {
	extractTagsFromWorkflow,
	type TagExtractionOptions,
} from "../../tags/extractor";
import {
	apiPromptSchema,
	isUiGraph,
	type Workflow,
	workflowSchema,
} from "../../tags/schemas";
import { isRecord } from "../../../utils/type-guards";

function parseWorkflow(text: string): Workflow | null {
	try {
		const value: unknown = JSON.parse(text);
		if (!isRecord(value)) return null;
		const parsed = workflowSchema(value);
		if (!(parsed instanceof type.errors)) return parsed;
		// Only the execution graph belongs in workflow, not the submission options.
		const prompt = apiPromptSchema(value.prompt);
		return prompt instanceof type.errors ? null : prompt;
	} catch {
		return null;
	}
}

export function extractDataFromComments(
	comments: { keyword: string; text: string }[],
	options?: TagExtractionOptions,
): ExtractedData {
	const data: ExtractedData = { tags: [], prompt: null, workflow: null };
	const uiGraphs: Workflow[] = [];
	const apiGraphs: Workflow[] = [];
	const seenTags = new Set<string>();
	for (const { keyword, text } of comments) {
		if (keyword !== "prompt" && keyword !== "workflow") continue;
		if (keyword === "prompt" && text) data.prompt = text;

		const graph = parseWorkflow(text);
		if (!graph) continue;
		// Prefer the editable graph regardless of PNG chunk order.
		if (
			!data.workflow ||
			!isUiGraph(data.workflow) ||
			(keyword === "workflow" && isUiGraph(graph))
		) {
			data.workflow = graph;
		}

		if (isUiGraph(graph)) uiGraphs.push(graph);
		else apiGraphs.push(graph);
	}

	// UI widgets may retain drafts overwritten by links at execution time.
	for (const graph of apiGraphs.length ? apiGraphs : uiGraphs) {
		const tags = extractTagsFromWorkflow(graph, options);
		if (!tags) continue;
		for (const type of ["positive", "negative"] as const) {
			for (const { name } of tags[`${type}Tags`]) {
				const key = `${type}:${name}`;
				if (seenTags.has(key)) continue;
				seenTags.add(key);
				data.tags.push({ name, type });
			}
		}
	}
	return data;
}
