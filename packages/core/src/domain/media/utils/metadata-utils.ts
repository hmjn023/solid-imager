import "../../../ark.config";
import { promptBudget } from "../../tags/prompt-links";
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

// Python's JSON encoder permits non-finite numbers in e.g. Poser3D is_changed.
// Keep the raw PNG comment intact and retry only after strict parsing fails.
function parseComfyJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		let quoted = false;
		let start = 0;
		let repaired = "";
		const number = /(?:NaN|-?Infinity)(?=[\s,}\]])/y;
		for (let i = 0; i < text.length; i++) {
			if (quoted && text[i] === "\\") {
				i++;
			} else if (text[i] === '"') {
				quoted = !quoted;
			} else if (!quoted && /[NI-]/.test(text.charAt(i))) {
				number.lastIndex = i;
				if (!number.test(text)) continue;
				repaired += text.slice(start, i) + "null";
				start = number.lastIndex;
				i = start - 1;
			}
		}
		return start ? JSON.parse(repaired + text.slice(start)) : null;
	}
}

function parseWorkflow(text: string): Workflow | null {
	try {
		const value = parseComfyJson(text);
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
	const budget = promptBudget();
	for (const graph of apiGraphs.length ? apiGraphs : uiGraphs) {
		if (
			budget.steps < 0 ||
			budget.units < 0 ||
			budget.matches < 0 ||
			budget.output < 0
		)
			break;
		const tags = extractTagsFromWorkflow(graph, options, budget);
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
