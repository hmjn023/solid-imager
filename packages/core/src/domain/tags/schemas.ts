import * as ark from "../../validation";

export const tagDataSchema = ark.object({
	name: ark.string(),
	description: ark.string().optional(),
	attribute: ark.string().optional(),
	color: ark.string().optional(),
	source: ark.string().optional(),
});
export type TagData = ark.Output<typeof tagDataSchema>;

export const TagsSchema = ark.object({
	positiveTags: ark.array(tagDataSchema),
	negativeTags: ark.array(tagDataSchema),
});

export type Tags = ark.Output<typeof TagsSchema>;

const nodeId = ark.union([ark.string(), ark.number()]);
// Match ComfyUI's parseInt-based slot check without rewriting saved strings.
const slotIndex = ark.union([
	ark.number().int(),
	ark.string().refine((value) => !Number.isNaN(Number.parseInt(value))),
]);
const linkSchema = ark.union([
	ark.tuple([nodeId, nodeId, slotIndex, nodeId, slotIndex, ark.unknown()]),
	ark.looseObject({
		id: nodeId,
		origin_id: nodeId,
		origin_slot: slotIndex,
		target_id: nodeId,
		target_slot: slotIndex,
		type: ark.unknown(),
	}),
]);

const inputValues = ark.record(ark.string(), ark.unknown());
const inputSlot = ark.looseObject({
	name: ark.string(),
	link: nodeId.nullish(),
	type: ark.unknown().optional(),
	widget: ark.unknown().optional(),
});
const outputSlot = ark.looseObject({
	type: ark.unknown().optional(),
	links: ark.array(nodeId).nullish(),
});

// Older embedded graphs can omit IDs and version or store inputs by name.
const uiNodeSchema = ark.looseObject({
	id: nodeId.optional(),
	type: ark.string(),
	title: ark.string().optional(),
	_meta: ark.looseObject({ title: ark.string().optional() }).optional(),
	mode: ark.number().optional(),
	properties: inputValues.optional(),
	widgets_values: ark.union([ark.array(ark.unknown()), inputValues]).optional(),
	inputs: ark.union([ark.array(inputSlot), inputValues]).optional(),
	outputs: ark.array(outputSlot).optional(),
});

const apiNodeSchema = ark.looseObject({
	class_type: ark.string(),
	title: ark.unknown().optional(),
	inputs: inputValues,
	_meta: ark.looseObject({ title: ark.string().optional() }).optional(),
});

export const workflowNodeSchema = ark.union([uiNodeSchema, apiNodeSchema]);
export type WorkflowNode = ark.Output<typeof workflowNodeSchema>;

const counters = {
	last_node_id: nodeId.optional(),
	last_link_id: nodeId.optional(),
	lastNodeId: nodeId.optional(),
	lastLinkId: nodeId.optional(),
};

const baseGraphSchema = ark.looseObject({
	...counters,
	id: ark.string().optional(),
	version: ark.number().optional(),
	state: ark.looseObject(counters).optional(),
	nodes: ark.array(uiNodeSchema),
	links: ark.array(linkSchema).optional(),
});

export type UiGraph = ark.Output<typeof baseGraphSchema> & {
	definitions?: { subgraphs?: UiGraph[] };
};
const uiGraphSchema: ark.Schema<UiGraph, unknown> = ark.lazy(() =>
	baseGraphSchema.extend({
		definitions: ark
			.looseObject({ subgraphs: ark.array(uiGraphSchema).optional() })
			.optional(),
	}),
);

export const apiPromptSchema = ark
	.record(ark.string(), apiNodeSchema)
	.refine((nodes) => Object.keys(nodes).length > 0);
export const workflowSchema = ark.union([uiGraphSchema, apiPromptSchema]);
export type Workflow = ark.Output<typeof workflowSchema>;

export function isUiGraph(workflow: Workflow): workflow is UiGraph {
	return Array.isArray(workflow.nodes);
}

export const newTagSchema = tagDataSchema.extend({
	name: ark.string().min(1, "Tag name cannot be empty"),
});
export type NewTag = ark.Output<typeof newTagSchema>;

export const updateTagSchema = tagDataSchema.partial();
export type UpdateTag = ark.Output<typeof updateTagSchema>;

/**
 * ArkType schema for tag API response (frontend)
 * Used for validating tag data returned from the API
 */
export const tagResponseSchema = ark.object({
	id: ark.uuid(),
	name: ark.string(),
	description: ark.string().nullable(),
	attribute: ark.string().nullable(),
	color: ark.string().nullable(),
	source: ark.string(),
	authorId: ark.uuid().nullable(),
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
});

export type TagResponse = ark.Output<typeof tagResponseSchema>;

/**
 * ArkType schema for tag list API response
 */
export const tagListResponseSchema = ark.array(tagResponseSchema);
export type TagListResponse = ark.Output<typeof tagListResponseSchema>;
