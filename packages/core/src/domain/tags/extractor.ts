import {
	promptBudget,
	isTextEncoder,
	linkedPrompts,
	uiPromptNodes,
} from "./prompt-links";
import { isUiGraph } from "./schemas";
import type { TagData, Workflow, UiGraph } from "./schemas";

/**
 * Options for tag extraction from ComfyUI workflow
 */
export type TagExtractionOptions = {
	positiveNodeTypes?: string[];
	negativeKeywords?: string[];
	negativeTags?: string[];
};

const DEFAULT_OPTIONS: Required<TagExtractionOptions> = {
	positiveNodeTypes: [
		"CLIPTextEncode",
		"CR Combine Prompt",
		"Anima38BV2Prompt",
	],
	negativeKeywords: ["negative"],
	negativeTags: ["lowres"],
};

/**
 * Splits a widget string into normalized tags and classifies the entire value
 * as negative when its title or any tag matches the negative rules.
 * Spaces become underscores and double quotes are removed. Non-string values
 * produce empty lists.
 * @param widgetValue - ComfyUI widget or input value.
 * @param nodeTitle - Optional node title used for negative keyword matching.
 * @param negativeTagSet - Exact normalized tags that classify the value as negative.
 * @param options - Optional negative title keywords; defaults to `negative`.
 * @param polarity - Explicit conditioning connection, if known.
 * @returns Positive and negative normalized tag lists.
 */
export function processWidgetValueTags(
	widgetValue: unknown,
	nodeTitle: string | undefined,
	negativeTagSet: Set<string>,
	options?: TagExtractionOptions,
	polarity?: "negative" | "positive",
): { positiveTags: string[]; negativeTags: string[] } {
	const negativeKeywords =
		options?.negativeKeywords ?? DEFAULT_OPTIONS.negativeKeywords;

	const newPositiveTags: string[] = [];
	const newNegativeTags: string[] = [];

	if (typeof widgetValue === "string") {
		const parts = widgetValue.split(/[,\r\n]/);
		const processedTags: string[] = [];

		for (const part of parts) {
			const s = part.trim();
			if (s.length === 0) continue;
			// Combine replace(/ /g, "_") and replace(/"/g, "") in a single pass
			processedTags.push(s.replace(/[ "]/g, (ch) => (ch === " " ? "_" : "")));
		}

		if (processedTags.length > 0) {
			const isNegativeByTitle = negativeKeywords.some((keyword) =>
				nodeTitle?.toLowerCase().includes(keyword.toLowerCase()),
			);
			const isNegativeByTag = processedTags.some((tag) =>
				negativeTagSet.has(tag),
			);

			if (
				polarity
					? polarity === "negative"
					: isNegativeByTitle || isNegativeByTag
			) {
				newNegativeTags.push(...processedTags);
			} else {
				newPositiveTags.push(...processedTags);
			}
		}
	}
	return { positiveTags: newPositiveTags, negativeTags: newNegativeTags };
}

function* uiWidgetValues(node: UiGraph["nodes"][number]) {
	const values = node.widgets_values;
	if (!values) return;
	const connected = new Set<string>();
	if (Array.isArray(node.inputs)) {
		for (const input of node.inputs) {
			if (input.link == null) continue;
			const widget = input.widget;
			if (
				widget &&
				typeof widget === "object" &&
				"name" in widget &&
				typeof widget.name === "string"
			) {
				connected.add(widget.name);
			}
			if (widget || input.type === "STRING" || input.name === "text")
				connected.add(input.name);
		}
	}
	// Positional values have no reliable name mapping for custom nodes.
	if (Array.isArray(values) && connected.size > 0) return;
	for (const [name, value] of Object.entries(values)) {
		if (!connected.has(name)) yield value;
	}
}

function* promptValues(
	workflow: Workflow,
	nodeTypes: string[],
	budget: ReturnType<typeof promptBudget>,
) {
	if (!isUiGraph(workflow)) {
		yield* linkedPrompts(
			Object.entries(workflow).map(([id, node]) => ({
				id,
				type: node.class_type,
				inputs: node.inputs,
				title: typeof node.title === "string" ? node.title : node._meta?.title,
			})),
			nodeTypes,
			budget,
		);
		for (const node of Object.values(workflow)) {
			if (isTextEncoder(node.class_type)) continue;
			if (!nodeTypes.includes(node.class_type)) continue;
			const title =
				typeof node.title === "string" ? node.title : node._meta?.title;
			for (const value of Object.values(node.inputs))
				yield { value, title, polarity: undefined };
		}
		return;
	}

	// Follow only instantiated definitions, once each even for cyclic references.
	const pending = [workflow];
	const visited = new Set<UiGraph>();
	const definitions = new Map<string, UiGraph>();
	while (pending.length) {
		const graph = pending.pop();
		if (!graph || visited.has(graph)) continue;
		visited.add(graph);
		for (const subgraph of graph.definitions?.subgraphs ?? []) {
			if (subgraph.id) definitions.set(subgraph.id, subgraph);
		}
		yield* linkedPrompts(uiPromptNodes(graph), nodeTypes, budget);
		for (const node of graph.nodes) {
			if (isTextEncoder(node.type)) continue;
			// NEVER and BYPASS also disable traversal into a subgraph.
			if (node.mode === 2 || node.mode === 4) continue;
			const child = definitions.get(node.type);
			if (child) pending.push(child);
			if (!nodeTypes.includes(node.type)) continue;
			const title = node.title ?? node._meta?.title;
			for (const value of uiWidgetValues(node)) {
				yield { value, title, polarity: undefined };
			}
			if (node.inputs && !Array.isArray(node.inputs)) {
				for (const value of Object.values(node.inputs))
					yield { value, title, polarity: undefined };
			}
		}
	}
}

/**
 * Extracts tags from supported ComfyUI workflow nodes in UI or API format.
 * Returns null when no tags were found.
 * @param workflow - Workflow containing nodes or an API-format node map.
 * @param options - Overrides for node types and negative classification rules.
 * @param budget - Shared prompt limits for all graphs in one image.
 * @returns Extracted positive and negative tags, or null when both are empty.
 */
export function extractTagsFromWorkflow(
	workflow: Workflow,
	options?: TagExtractionOptions,
	budget = promptBudget(),
) {
	const positiveNodeTypes =
		options?.positiveNodeTypes ?? DEFAULT_OPTIONS.positiveNodeTypes;

	const positiveTags: TagData[] = [];
	const negativeTags: TagData[] = [];

	const negativeTagSet = new Set(
		options?.negativeTags ?? DEFAULT_OPTIONS.negativeTags,
	);
	for (const { value, title, polarity } of promptValues(
		workflow,
		positiveNodeTypes,
		budget,
	)) {
		// Also bound raw widgets and values emitted for both polarities.
		if (typeof value === "string" && (budget.output -= value.length) < 0) break;
		const tags = processWidgetValueTags(
			value,
			title,
			negativeTagSet,
			options,
			polarity,
		);
		for (const name of tags.positiveTags)
			positiveTags.push({ name, source: "extracted" });
		for (const name of tags.negativeTags)
			negativeTags.push({ name, source: "extracted" });
	}

	if (positiveTags.length > 0 || negativeTags.length > 0) {
		return { positiveTags, negativeTags };
	}

	return null;
}
