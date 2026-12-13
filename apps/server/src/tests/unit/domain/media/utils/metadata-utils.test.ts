import { extractDataFromComments } from "@solid-imager/core/media/metadata";
import { describe, expect, it } from "vitest";

describe("extractDataFromComments", () => {
	it("should extract positive and negative tags, prompt, and workflow from comments", () => {
		const comments = [
			{
				keyword: "prompt",
				text: JSON.stringify({
					nodes: [
						{
							type: "CR Combine Prompt",

							widgets_values: ["1girl, solo, smile"],
							title: "Positive Prompt",
						},
					],
				}),
			},
			{
				keyword: "workflow",
				text: JSON.stringify({
					nodes: [
						{
							type: "CR Combine Prompt",

							widgets_values: ["bad anatomy, ugly, disfigured"],
							title: "Negative Prompt",
						},
					],
				}),
			},
		];

		const result = extractDataFromComments(comments);

		expect(result.tags).toEqual([
			{ name: "1girl", type: "positive" },
			{ name: "solo", type: "positive" },
			{ name: "smile", type: "positive" },
			{ name: "bad_anatomy", type: "negative" },
			{ name: "ugly", type: "negative" },
			{ name: "disfigured", type: "negative" },
		]);
		expect(result.prompt).toBeTypeOf("string");
		expect(result.workflow).toBeTypeOf("object");
	});

	it("should handle comments with only prompt", () => {
		const comments = [
			{
				keyword: "prompt",
				text: JSON.stringify({
					nodes: [
						{
							type: "CR Combine Prompt",

							widgets_values: ["1girl, solo, smile"],
							title: "Positive Prompt",
						},
					],
				}),
			},
		];

		const result = extractDataFromComments(comments);

		expect(result.tags).toEqual([
			{ name: "1girl", type: "positive" },
			{ name: "solo", type: "positive" },
			{ name: "smile", type: "positive" },
		]);
		expect(result.prompt).toBeTypeOf("string");
		expect(result.workflow).toBeTypeOf("object");
	});

	it("should handle comments with only workflow", () => {
		const comments = [
			{
				keyword: "workflow",
				text: JSON.stringify({
					nodes: [
						{
							type: "CR Combine Prompt",

							widgets_values: ["bad anatomy, ugly"],
							title: "Negative Prompt",
						},
					],
				}),
			},
		];

		const result = extractDataFromComments(comments);

		expect(result.tags).toEqual([
			{ name: "bad_anatomy", type: "negative" },
			{ name: "ugly", type: "negative" },
		]);
		expect(result.prompt).toBeNull();
		expect(result.workflow).toBeTypeOf("object");
	});

	it("should handle comments with no prompt or workflow", () => {
		const comments: any[] = [
			{
				keyword: "other",
				text: "some other text",
			},
		];

		const result = extractDataFromComments(comments);

		expect(result.tags).toEqual([]);
		expect(result.prompt).toBeNull();
		expect(result.workflow).toBeNull();
	});

	it("should handle malformed JSON in prompt or workflow", () => {
		const comments = [
			{
				keyword: "prompt",
				text: "not a json",
			},
			{
				keyword: "workflow",
				text: "{invalid json",
			},
		];

		const result = extractDataFromComments(comments);

		expect(result.tags).toEqual([]);
		expect(result.prompt).toBe("not a json");
		expect(result.workflow).toBeNull();
	});

	it("should deduplicate tags", () => {
		const comments = [
			{
				keyword: "prompt",
				text: JSON.stringify({
					nodes: [
						{
							type: "CR Combine Prompt",

							widgets_values: ["1girl, solo, smile, 1girl"],
							title: "Positive Prompt",
						},
					],
				}),
			},
		];

		const result = extractDataFromComments(comments);

		expect(result.tags).toEqual([
			{ name: "1girl", type: "positive" },
			{ name: "solo", type: "positive" },
			{ name: "smile", type: "positive" },
		]);
	});

	it("should handle empty widgets_values", () => {
		const comments = [
			{
				keyword: "prompt",
				text: JSON.stringify({
					nodes: [
						{
							type: "CR Combine Prompt",

							widgets_values: [],
							title: "Positive Prompt",
						},
					],
				}),
			},
		];

		const result = extractDataFromComments(comments);
		expect(result.tags).toEqual([]);
	});

	it("should handle widgets_values with empty strings", () => {
		const comments = [
			{
				keyword: "prompt",
				text: JSON.stringify({
					nodes: [
						{
							type: "CR Combine Prompt",

							widgets_values: [""],
							title: "Positive Prompt",
						},
					],
				}),
			},
		];

		const result = extractDataFromComments(comments);
		expect(result.tags).toEqual([]);
	});

	it("should handle different casing for node title", () => {
		const comments = [
			{
				keyword: "workflow",
				text: JSON.stringify({
					nodes: [
						{
							type: "CR Combine Prompt",

							widgets_values: ["bad anatomy"],
							title: "NEGATIVE PROMPT",
						},
					],
				}),
			},
		];

		const result = extractDataFromComments(comments);
		expect(result.tags).toEqual([{ name: "bad_anatomy", type: "negative" }]);
	});

	it("should handle CLIPTextEncode node type", () => {
		const comments = [
			{
				keyword: "prompt",
				text: JSON.stringify({
					nodes: [
						{
							type: "CLIPTextEncode",

							widgets_values: ["1boy"],
							title: "Positive Prompt",
						},
					],
				}),
			},
		];

		const result = extractDataFromComments(comments);
		expect(result.tags).toEqual([{ name: "1boy", type: "positive" }]);
	});

	it("should handle multiple nodes", () => {
		const comments = [
			{
				keyword: "prompt",
				text: JSON.stringify({
					nodes: [
						{
							type: "CLIPTextEncode",

							widgets_values: ["1boy"],
							title: "Positive Prompt",
						},
						{
							type: "CR Combine Prompt",

							widgets_values: ["cat"],
							title: "Positive Prompt",
						},
						{
							type: "CR Combine Prompt",

							widgets_values: ["dog"],
							title: "NEGATIVE PROMPT",
						},
					],
				}),
			},
		];

		const result = extractDataFromComments(comments);
		expect(result.tags).toEqual([
			{ name: "1boy", type: "positive" },
			{ name: "cat", type: "positive" },
			{ name: "dog", type: "negative" },
		]);
	});
});

describe("ComfyUI metadata", () => {
	const api = {
		"7:2": {
			class_type: "CLIPTextEncode",
			inputs: { text: "bad anatomy", clip: ["1", 0] },
			_meta: { title: "Negative", extension: true },
		},
	};
	const ui = {
		version: 0.4,
		nodes: [
			{ id: 1, type: "Loader", outputs: [{ type: "CLIP", links: [3] }] },
			{
				id: "2",
				type: "CLIPTextEncode",
				inputs: [{ name: "clip", type: "CLIP", link: 3 }],
				widgets_values: ["blue sky", { extension: true }],
				pos: [0, 10],
			},
		],
		links: [[3, 1, 0, "2", 0, "CLIP"]],
		extra: { extension: true },
	};

	it.each([true, false])(
		"keeps the UI graph and raw prompt in either order (reverse=%s)",
		(reverse) => {
			const comments = [
				{ keyword: "workflow", text: JSON.stringify(ui) },
				{ keyword: "prompt", text: JSON.stringify(api) },
			];
			const result = extractDataFromComments(
				reverse ? comments.reverse() : comments,
			);
			expect(result.workflow).toEqual(ui);
			expect(result.prompt).toBe(JSON.stringify(api));
			expect(result.tags).toEqual([{ name: "bad_anatomy", type: "negative" }]);
		},
	);

	function readUi(graph: object) {
		return extractDataFromComments([
			{ keyword: "workflow", text: JSON.stringify(graph) },
		]);
	}

	it.each([
		{ version: 0.4, links: [[3, 1, "0", "2", "0", "CLIP"]] },
		{
			version: 1,
			links: [
				{
					id: 3,
					origin_id: 1,
					origin_slot: "0",
					target_id: "2",
					target_slot: "0",
					type: "CLIP",
				},
			],
		},
	])("preserves string slot indices for UI $version", (links) => {
		const graph = { ...ui, ...links };
		const result = readUi(graph);
		expect(result.workflow).toEqual(graph);
		expect(result.tags).toEqual([{ name: "blue_sky", type: "positive" }]);
	});

	it.each([2, 4])(
		"excludes mode %i nodes and subgraphs from tags only",
		(mode) => {
			const graph = {
				nodes: [
					{ type: "CLIPTextEncode", mode, widgets_values: ["old draft"] },
					{ type: "disabled", mode },
					{ type: "CLIPTextEncode", mode: 0, widgets_values: ["active"] },
				],
				definitions: { subgraphs: [{ ...ui, id: "disabled" }] },
			};
			const result = readUi(graph);
			expect(result.workflow).toEqual(graph);
			expect(result.tags).toEqual([{ name: "active", type: "positive" }]);
		},
	);

	it("ignores linked text drafts and retains unconnected named widgets", () => {
		const inputs = [
			{ name: "text", type: "STRING", link: 0, widget: { name: "text" } },
		];
		const graph = {
			nodes: [
				{ type: "CLIPTextEncode", inputs, widgets_values: ["old draft"] },
				{
					type: "CR Combine Prompt",
					inputs,
					widgets_values: { text: "old", other: "active" },
				},
			],
		};
		expect(readUi(graph).tags).toEqual([{ name: "active", type: "positive" }]);
	});

	it("does not fall back to UI drafts for unresolved API links", () => {
		const prompt = {
			2: { class_type: "CLIPTextEncode", inputs: { text: ["1", 0] } },
		};
		const result = extractDataFromComments([
			{ keyword: "prompt", text: JSON.stringify(prompt) },
			{ keyword: "workflow", text: JSON.stringify(ui) },
		]);
		expect(result.tags).toEqual([]);
		expect(result.workflow).toEqual(ui);
	});

	it("uses UI metadata titles unless the node has its own title", () => {
		const node = {
			type: "CLIPTextEncode",
			_meta: { title: "Negative" },
			widgets_values: ["bad anatomy"],
		};
		expect(readUi({ nodes: [node] }).tags).toEqual([
			{ name: "bad_anatomy", type: "negative" },
		]);
		expect(readUi({ nodes: [{ ...node, title: "Positive" }] }).tags).toEqual([
			{ name: "bad_anatomy", type: "positive" },
		]);
	});

	it("reads wrapped API prompts without copying request fields into the graph", () => {
		const text = JSON.stringify({ prompt: api, client_id: "old" });
		expect(extractDataFromComments([{ keyword: "prompt", text }])).toEqual({
			prompt: text,
			workflow: api,
			tags: [{ name: "bad_anatomy", type: "negative" }],
		});
	});

	it("preserves v1 state and object links and follows only referenced subgraphs", () => {
		const graph = {
			version: 1,
			state: { lastNodeId: 2 },
			nodes: [{ id: 2, type: "used" }],
			definitions: {
				subgraphs: [
					{ id: "unused", nodes: ui.nodes },
					{
						id: "used",
						nodes: [
							{ id: 1, type: "used" },
							{
								id: 2,
								type: "CLIPTextEncode",
								widgets_values: { text: "forest" },
							},
						],
						links: [
							{
								id: 3,
								origin_id: 1,
								origin_slot: 0,
								target_id: 2,
								target_slot: 0,
								type: "CLIP",
							},
						],
					},
				],
			},
		};
		const result = extractDataFromComments([
			{ keyword: "workflow", text: JSON.stringify(graph) },
		]);
		expect(result.workflow).toEqual(graph);
		expect(result.tags).toEqual([{ name: "forest", type: "positive" }]);
	});

	it.each([
		{},
		{ prompt: "plain" },
		{ 1: { class_type: "CLIPTextEncode" } },
		{ ...api, bad: 1 },
	])("rejects non-graphs and malformed API nodes", (value) => {
		const text = JSON.stringify(value);
		expect(extractDataFromComments([{ keyword: "prompt", text }])).toEqual({
			prompt: text,
			workflow: null,
			tags: [],
		});
	});
});
