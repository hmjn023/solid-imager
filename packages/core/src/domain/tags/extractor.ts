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
	positiveNodeTypes: ["CLIPTextEncode", "CR Combine Prompt"],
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
 * @returns Positive and negative normalized tag lists.
 */
export function processWidgetValueTags(
	widgetValue: unknown,
	nodeTitle: string | undefined,
	negativeTagSet: Set<string>,
	options?: TagExtractionOptions,
): { positiveTags: string[]; negativeTags: string[] } {
	const negativeKeywords =
		options?.negativeKeywords ?? DEFAULT_OPTIONS.negativeKeywords;

	const newPositiveTags: string[] = [];
	const newNegativeTags: string[] = [];

	if (typeof widgetValue === "string") {
		const parts = widgetValue.split(",");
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

			if (isNegativeByTitle || isNegativeByTag) {
				newNegativeTags.push(...processedTags);
			} else {
				newPositiveTags.push(...processedTags);
			}
		}
	}
	return { positiveTags: newPositiveTags, negativeTags: newNegativeTags };
}

function* promptValues(workflow: Workflow, nodeTypes: string[]) {
	if (!isUiGraph(workflow)) {
		for (const node of Object.values(workflow)) {
			if (!nodeTypes.includes(node.class_type)) continue;
			const title =
				typeof node.title === "string" ? node.title : node._meta?.title;
			for (const value of Object.values(node.inputs)) yield { value, title };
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
		for (const node of graph.nodes) {
			const child = definitions.get(node.type);
			if (child) pending.push(child);
			if (!nodeTypes.includes(node.type)) continue;
			for (const value of Object.values(node.widgets_values ?? {})) {
				yield { value, title: node.title };
			}
			if (node.inputs && !Array.isArray(node.inputs)) {
				for (const value of Object.values(node.inputs))
					yield { value, title: node.title };
			}
		}
	}
}

/**
 * Extracts tags from supported ComfyUI workflow nodes in UI or API format.
 * Returns null when no tags were found.
 * @param workflow - Workflow containing nodes or an API-format node map.
 * @param options - Overrides for node types and negative classification rules.
 * @returns Extracted positive and negative tags, or null when both are empty.
 */
export function extractTagsFromWorkflow(
	workflow: Workflow,
	options?: TagExtractionOptions,
) {
	const positiveNodeTypes =
		options?.positiveNodeTypes ?? DEFAULT_OPTIONS.positiveNodeTypes;

	const positiveTags: TagData[] = [];
	const negativeTags: TagData[] = [];

	const negativeTagSet = new Set(
		options?.negativeTags ?? DEFAULT_OPTIONS.negativeTags,
	);
	for (const { value, title } of promptValues(workflow, positiveNodeTypes)) {
		const tags = processWidgetValueTags(value, title, negativeTagSet, options);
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
