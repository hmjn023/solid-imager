import "../../ark.config";
import { scope, type } from "arktype";
import {
	coercedDateSchema,
	isSafeRecord,
	uuidSchema,
} from "../shared/primitives";

export const tagDataSchema = type({
	name: "string",
	"description?": "string",
	"attribute?": "string",
	"color?": "string",
	"source?": "string",
});
export type TagData = typeof tagDataSchema.infer;

export const TagsSchema = type({
	positiveTags: tagDataSchema.array(),
	negativeTags: tagDataSchema.array(),
});

export type Tags = typeof TagsSchema.infer;

const safeLooseObject = type("object").narrow(isSafeRecord);
const nodeId = type("string | number");
// Match ComfyUI's parseInt-based slot check without rewriting saved strings.
const slotIndex = type("number.integer & number.safe").or(
	type("string").narrow(
		(value, ctx) =>
			!Number.isNaN(Number.parseInt(value)) ||
			ctx.reject({ message: "Must be a numeric slot index string" }),
	),
);
const linkTupleSchema = type([
	nodeId,
	nodeId,
	slotIndex,
	nodeId,
	slotIndex,
	"unknown",
]);
const linkObjectSchema = safeLooseObject.and({
	"+": "ignore",
	id: nodeId,
	origin_id: nodeId,
	origin_slot: slotIndex,
	target_id: nodeId,
	target_slot: slotIndex,
	type: "unknown",
});
const linkSchema = linkTupleSchema.or(linkObjectSchema);

const inputValues = safeLooseObject.and({
	"+": "ignore",
	"[string]": "unknown",
});
const metaSchema = safeLooseObject.and({
	"+": "ignore",
	"title?": "string",
});
const inputSlot = safeLooseObject.and({
	"+": "ignore",
	name: "string",
	"link?": nodeId.or("null"),
	"type?": "unknown",
	"widget?": "unknown",
});
const outputSlot = safeLooseObject.and({
	"+": "ignore",
	"type?": "unknown",
	"links?": nodeId.array().or("null"),
});

// Older embedded graphs can omit IDs and version or store inputs by name.
const uiNodeSchema = safeLooseObject.and({
	"+": "ignore",
	"id?": nodeId,
	type: "string",
	"title?": "string",
	"_meta?": metaSchema,
	"mode?": "number",
	"properties?": inputValues,
	"widgets_values?": type("unknown[]").or(inputValues),
	"inputs?": inputSlot.array().or(inputValues),
	"outputs?": outputSlot.array(),
});

const apiNodeSchema = safeLooseObject.and({
	"+": "ignore",
	class_type: "string",
	"title?": "unknown",
	inputs: inputValues,
	"_meta?": metaSchema,
});

export const workflowNodeSchema = uiNodeSchema.or(apiNodeSchema);
export type WorkflowNode = typeof workflowNodeSchema.infer;

const graphStateSchema = safeLooseObject.and({
	"+": "ignore",
	"last_node_id?": nodeId,
	"last_link_id?": nodeId,
	"lastNodeId?": nodeId,
	"lastLinkId?": nodeId,
});

const uiGraphScope = scope({
	Definitions: [
		{ "+": "ignore", "subgraphs?": "UiGraph[]" },
		":",
		isSafeRecord,
	],
	UiGraph: [
		{
			"+": "ignore",
			"last_node_id?": nodeId,
			"last_link_id?": nodeId,
			"lastNodeId?": nodeId,
			"lastLinkId?": nodeId,
			"id?": "string",
			"version?": "number",
			"state?": graphStateSchema,
			nodes: uiNodeSchema.array(),
			"links?": linkSchema.array(),
			"definitions?": "Definitions",
		},
		":",
		isSafeRecord,
	],
}).export();

const uiGraphSchema = uiGraphScope.UiGraph;
export type UiGraph = typeof uiGraphSchema.infer;

export const apiPromptSchema = safeLooseObject
	.and({ "+": "ignore", "[string]": apiNodeSchema })
	.narrow(
		(nodes, ctx) =>
			Object.keys(nodes).length > 0 ||
			ctx.reject({ message: "Workflow prompt must contain at least one node" }),
	);

export const workflowSchema = type("object")
	.narrow(isSafeRecord)
	.pipe((value, ctx) => {
		const graph = uiGraphSchema(value);
		if (!(graph instanceof type.errors)) return graph;
		const prompt = apiPromptSchema(value);
		if (!(prompt instanceof type.errors)) return prompt;
		return ctx.error("a ComfyUI workflow graph or API prompt");
	})
	.configure({ jsonSchema: { type: "object" } });
export type Workflow = typeof workflowSchema.infer;

export function isUiGraph(workflow: Workflow): workflow is UiGraph {
	return Array.isArray(workflow.nodes);
}

export const newTagSchema = tagDataSchema.merge({
	name: type.string.atLeastLength(1, "Tag name cannot be empty"),
});
export type NewTag = typeof newTagSchema.infer;

export const updateTagSchema = tagDataSchema.partial();
export type UpdateTag = typeof updateTagSchema.infer;

/**
 * ArkType schema for tag API response (frontend)
 * Used for validating tag data returned from the API
 */
export const tagResponseSchema = type({
	id: uuidSchema,
	name: "string",
	description: "string | null",
	attribute: "string | null",
	color: "string | null",
	source: "string",
	authorId: uuidSchema.or("null"),
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
});

export const managedTagSchema = tagResponseSchema.merge({
	mediaCount: "0 <= number.integer <= 9007199254740991",
});
export type ManagedTag = typeof managedTagSchema.infer;
export type TagResponse = typeof tagResponseSchema.infer;

/**
 * ArkType schema for tag list API response
 */
export const tagListResponseSchema = tagResponseSchema.array();
export type TagListResponse = typeof tagListResponseSchema.infer;

export const tagListInputSchema = type({
	"query?": "string <= 200",
	"limit?": "1 <= number.integer <= 1000",
	"offset?": "0 <= number.integer <= 1000000",
}).or("undefined");
export type TagListInput = typeof tagListInputSchema.infer;
