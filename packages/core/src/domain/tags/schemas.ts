import { z } from "zod";

export const tagDataSchema = z.object({
	name: z.string(),
	description: z.string().optional(),
	attribute: z.string().optional(),
	color: z.string().optional(),
	source: z.string().optional(),
});
export type TagData = z.infer<typeof tagDataSchema>;

export const TagsSchema = z.object({
	positiveTags: z.array(tagDataSchema),
	negativeTags: z.array(tagDataSchema),
});

export type Tags = z.infer<typeof TagsSchema>;

const nodeId = z.union([z.string(), z.number()]);
// Match ComfyUI's parseInt-based slot check without rewriting saved strings.
const slotIndex = z.union([
	z.number().int(),
	z.string().refine((value) => !Number.isNaN(Number.parseInt(value))),
]);
const linkSchema = z.union([
	z.tuple([nodeId, nodeId, slotIndex, nodeId, slotIndex, z.unknown()]),
	z.looseObject({
		id: nodeId,
		origin_id: nodeId,
		origin_slot: slotIndex,
		target_id: nodeId,
		target_slot: slotIndex,
		type: z.unknown(),
	}),
]);

const inputValues = z.record(z.string(), z.unknown());
const inputSlot = z.looseObject({
	name: z.string(),
	link: nodeId.nullish(),
	type: z.unknown().optional(),
	widget: z.unknown().optional(),
});
const outputSlot = z.looseObject({
	type: z.unknown().optional(),
	links: z.array(nodeId).nullish(),
});

// Older embedded graphs can omit IDs and version or store inputs by name.
const uiNodeSchema = z.looseObject({
	id: nodeId.optional(),
	type: z.string(),
	title: z.string().optional(),
	_meta: z.looseObject({ title: z.string().optional() }).optional(),
	mode: z.number().optional(),
	properties: inputValues.optional(),
	widgets_values: z.union([z.array(z.unknown()), inputValues]).optional(),
	inputs: z.union([z.array(inputSlot), inputValues]).optional(),
	outputs: z.array(outputSlot).optional(),
});

const apiNodeSchema = z.looseObject({
	class_type: z.string(),
	inputs: inputValues,
	_meta: z.looseObject({ title: z.string().optional() }).optional(),
});

export const workflowNodeSchema = z.union([uiNodeSchema, apiNodeSchema]);
export type WorkflowNode = z.infer<typeof workflowNodeSchema>;

const counters = {
	last_node_id: nodeId.optional(),
	last_link_id: nodeId.optional(),
	lastNodeId: nodeId.optional(),
	lastLinkId: nodeId.optional(),
};

// Subgraphs can use a different link representation from the parent graph.
const definitionsSchema = z.looseObject({
	get subgraphs(): z.ZodOptional<z.ZodArray<typeof uiGraphSchema>> {
		return z.array(uiGraphSchema).optional();
	},
});

const uiGraphSchema = z.looseObject({
	...counters,
	id: z.string().optional(),
	version: z.number().optional(),
	state: z.looseObject(counters).optional(),
	nodes: z.array(uiNodeSchema),
	links: z.array(linkSchema).optional(),
	definitions: definitionsSchema.optional(),
});

export type UiGraph = z.infer<typeof uiGraphSchema>;

export const apiPromptSchema = z
	.record(z.string(), apiNodeSchema)
	.refine((nodes) => Object.keys(nodes).length > 0);
export const workflowSchema = z.union([uiGraphSchema, apiPromptSchema]);
export type Workflow = z.infer<typeof workflowSchema>;

export function isUiGraph(workflow: Workflow): workflow is UiGraph {
	return Array.isArray(workflow.nodes);
}

export const newTagSchema = tagDataSchema.extend({
	name: z.string().min(1, "Tag name cannot be empty"),
});
export type NewTag = z.infer<typeof newTagSchema>;

export const updateTagSchema = tagDataSchema.partial();
export type UpdateTag = z.infer<typeof updateTagSchema>;

/**
 * Zod schema for tag API response (frontend)
 * Used for validating tag data returned from the API
 */
export const tagResponseSchema = z.object({
	id: z.uuid(),
	name: z.string(),
	description: z.string().nullable(),
	attribute: z.string().nullable(),
	color: z.string().nullable(),
	source: z.string(),
	authorId: z.uuid().nullable(),
	createdAt: z.coerce.date(),
	updatedAt: z.coerce.date(),
});

export type TagResponse = z.infer<typeof tagResponseSchema>;

/**
 * Zod schema for tag list API response
 */
export const tagListResponseSchema = z.array(tagResponseSchema);
export type TagListResponse = z.infer<typeof tagListResponseSchema>;
