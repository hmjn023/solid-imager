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

describe("ComfyUI prompt recovery", () => {
	function read(graph: object) {
		return extractDataFromComments([
			{ keyword: "prompt", text: JSON.stringify(graph) },
		]).tags;
	}

	it("repairs Python numbers outside quoted strings and preserves the source", () => {
		const text = String.raw`{"1":{"class_type":"Poser3D","inputs":{},"is_changed":[NaN],"other":[Infinity,-Infinity]},"2":{"class_type":"CLIPTextEncode","inputs":{"text":"NaN, \"Infinity\", cat"}}}`;
		const result = extractDataFromComments([{ keyword: "prompt", text }]);
		expect(result.prompt).toBe(text);
		expect(result.workflow).toMatchObject({
			1: { is_changed: [null], other: [null, null] },
			2: { inputs: { text: 'NaN, "Infinity", cat' } },
		});
		expect(result.tags.map((tag) => tag.name)).toEqual([
			"NaN",
			"Infinity",
			"cat",
		]);
	});

	it("retains an independent workflow when the prompt cannot be repaired", () => {
		const workflow = {
			nodes: [{ type: "CLIPTextEncode", widgets_values: ["sky"] }],
		};
		const result = extractDataFromComments([
			{ keyword: "workflow", text: JSON.stringify(workflow) },
			{ keyword: "prompt", text: '{"broken":[NaN, invalid]}' },
		]);
		expect(result.workflow).toEqual(workflow);
		expect(result.tags).toEqual([{ name: "sky", type: "positive" }]);
	});

	it("follows the selected branch, join order, replacement and sampler polarity", () => {
		expect(
			read({
				1: {
					class_type: "PrimitiveStringMultiline",
					inputs: { value: "red coat" },
				},
				2: {
					class_type: "LazySwitchKJ",
					inputs: { switch: false, on_false: ["1", 0], on_true: "unselected" },
				},
				3: {
					class_type: "JoinStringMulti",
					inputs: {
						inputcount: 2,
						string_2: ["2", 0],
						string_1: "solo",
						string_3: "unused",
						delimiter: ", ",
					},
				},
				4: {
					class_type: "RegexReplace",
					inputs: { string: ["3", 0], regex_pattern: "red", replace: "blue" },
				},
				5: {
					class_type: "Anima38BV2Prompt",
					inputs: { prompt: ["4", 0], model: "ignored" },
				},
				6: { class_type: "CLIPTextEncode", inputs: { text: "blur" } },
				7: {
					class_type: "KSampler",
					inputs: { positive: ["5", 0], negative: ["6", 0] },
				},
			}),
		).toEqual([
			{ name: "solo", type: "positive" },
			{ name: "blue_coat", type: "positive" },
			{ name: "blur", type: "negative" },
		]);
	});

	it("resolves tuple and object UI links without reading stale text", () => {
		const graph = {
			nodes: [
				{
					id: 1,
					type: "PrimitiveStringMultiline",
					widgets_values: ["blue   sky"],
				},
				{
					id: 2,
					type: "LazySwitchKJ",
					widgets_values: [true],
					inputs: [{ name: "on_true", link: 1 }],
				},
				{
					id: 3,
					type: "JoinStringMulti",
					widgets_values: [2, ", ", false],
					inputs: [
						{ name: "string_1", link: 2 },
						{ name: "string_2", link: 3 },
					],
				},
				{
					id: 4,
					type: "RegexReplace",
					widgets_values: ["draft", "\\s+", " "],
					inputs: [{ name: "string", link: 4 }],
				},
				{
					id: 5,
					type: "CLIPTextEncode",
					widgets_values: ["draft"],
					inputs: [{ name: "text", link: 5 }],
				},
				{ id: 6, type: "PrimitiveStringMultiline", widgets_values: ["clouds"] },
				{
					id: 7,
					type: "Anima38BV2Prompt",
					title: "Negative",
					inputs: [{ name: "prompt", link: 6 }],
				},
			],
			links: [
				[1, 1, 0, 2, 0, "STRING"],
				[2, 2, 0, 3, 0, "STRING"],
				[3, 6, 0, 3, 1, "STRING"],
				[4, 3, 0, 4, 0, "STRING"],
				{
					id: 5,
					origin_id: 4,
					origin_slot: "0",
					target_id: 5,
					target_slot: 0,
					type: "STRING",
				},
				[6, 6, 0, 7, 0, "STRING"],
			],
		};
		expect(read(graph)).toEqual([
			{ name: "blue_sky", type: "positive" },
			{ name: "clouds", type: "positive" },
			{ name: "clouds", type: "negative" },
		]);
		const result = extractDataFromComments([
			{ keyword: "workflow", text: JSON.stringify(graph) },
			{
				keyword: "prompt",
				text: JSON.stringify({
					1: { class_type: "Anima38BV2Prompt", inputs: { prompt: "row two" } },
				}),
			},
		]);
		expect(result.tags).toEqual([{ name: "row_two", type: "positive" }]);
	});

	it.each([", ", " "])(
		"only recovers complete tags around an unresolved row with delimiter %j",
		(delimiter) => {
			const tags = read({
				1: {
					class_type: "CR Prompt List",
					inputs: { multiline_text: "red dress\nblue coat" },
				},
				2: {
					class_type: "JoinStringMulti",
					inputs: {
						inputcount: 2,
						string_1: "solo",
						string_2: ["1", 0],
						delimiter,
					},
				},
				3: { class_type: "CLIPTextEncode", inputs: { text: ["2", 0] } },
			});
			expect(tags).toEqual(
				delimiter === ", " ? [{ name: "solo", type: "positive" }] : [],
			);
		},
	);

	it.each([
		{
			class_type: "LazySwitchKJ",
			inputs: { switch: true, on_true: ["1", 0], on_false: "inactive" },
		},
		{
			class_type: "LazySwitchKJ",
			inputs: { switch: ["9", 0], on_true: "a", on_false: "b" },
		},
		{
			class_type: "CR Prompt List",
			inputs: { multiline_text: "row one\nrow two" },
		},
		{ class_type: "Unknown", inputs: { value: "guess" } },
		{
			class_type: "RegexReplace",
			inputs: { string: "abc", regex_pattern: "(a+)+$", replace: "unsafe" },
		},
	])("skips unresolved $class_type", (node) => {
		expect(
			read({
				1: node,
				2: { class_type: "CLIPTextEncode", inputs: { text: ["1", 0] } },
			}),
		).toEqual([]);
	});
});

describe("Anima Studio Stack text path", () => {
	const cleanup = String.raw`^[,\s]+|[,\s]+$|,[ \t]*(?=,|\n)`;
	function tags(graph: object) {
		return extractDataFromComments([
			{ keyword: "prompt", text: JSON.stringify(graph) },
		]).tags;
	}
	it("recovers the original Blocks cleanup before the supplemental join", () => {
		expect(
			tags({
				98: {
					class_type: "RegexReplace",
					inputs: {
						string: " ,cat, \n, sky, ",
						regex_pattern: String.raw`^[,\s]+|[,\s]+$|,\s*(?=,)`,
						replace: "",
					},
				},
				99: {
					class_type: "JoinStringMulti",
					inputs: {
						inputcount: 2,
						delimiter: "\n",
						string_1: ["98", 0],
						string_2: "clouds",
					},
				},
				41: { class_type: "CLIPTextEncode", inputs: { text: ["99", 0] } },
			}),
		).toEqual(
			["cat", "sky", "clouds"].map((name) => ({ name, type: "positive" })),
		);
	});

	it("keeps shared Stack tags through the supplemental join and cleanup without guessing the row", () => {
		expect(
			tags({
				116: {
					class_type: "CR Prompt List",
					inputs: { multiline_text: "smiling\nlaughing" },
				},
				118: {
					class_type: "LazySwitchKJ",
					inputs: {
						switch: true,
						on_false: "standing",
						on_true: ["116", 0],
					},
				},
				97: {
					class_type: "JoinStringMulti",
					inputs: {
						inputcount: 3,
						delimiter: ", ",
						string_1: "solo",
						string_2: ["118", 0],
						string_3: "blue sky,",
					},
				},
				99: {
					class_type: "JoinStringMulti",
					inputs: {
						inputcount: 2,
						delimiter: "\n",
						string_1: ["97", 0],
						string_2: "clouds",
					},
				},
				98: {
					class_type: "RegexReplace",
					inputs: {
						string: ["99", 0],
						regex_pattern: cleanup,
						replace: "",
					},
				},
				41: { class_type: "CLIPTextEncode", inputs: { text: ["98", 0] } },
			}),
		).toEqual(
			["solo", "blue_sky", "clouds"].map((name) => ({
				name,
				type: "positive",
			})),
		);
	});

	it.each([false, true])(
		"keeps positive and negative prompts with supplemental text enabled=%s",
		(enabled) => {
			const api = {
				90: {
					class_type: "PrimitiveStringMultiline",
					inputs: { value: " ,cat,  , coat, " },
				},
				91: {
					class_type: "PrimitiveStringMultiline",
					inputs: { value: "sky, clouds" },
				},
				110: { class_type: "PrimitiveString", inputs: { value: "" } },
				96: {
					class_type: "LazySwitchKJ",
					inputs: { switch: enabled, on_false: ["110", 0], on_true: ["91", 0] },
				},
				97: {
					class_type: "JoinStringMulti",
					inputs: {
						inputcount: 2,
						string_1: ["90", 0],
						string_2: ["96", 0],
						delimiter: "\n",
						return_list: false,
					},
				},
				98: {
					class_type: "RegexReplace",
					inputs: {
						string: ["97", 0],
						regex_pattern: cleanup,
						replace: "",
						count: 0,
					},
				},
				99: { class_type: "Anima38BV2Prompt", inputs: { prompt: ["98", 0] } },
				100: {
					class_type: "CLIPTextEncode",
					inputs: { text: "blur" },
					_meta: { title: "Negative" },
				},
			};
			const expected = [
				...(enabled ? ["cat", "coat", "sky", "clouds"] : ["cat", "coat"]).map(
					(name) => ({ name, type: "positive" }),
				),
				{ name: "blur", type: "negative" },
			];
			expect(tags(api)).toEqual(expected);
			const nodes = [
				{
					id: 90,
					type: "PrimitiveStringMultiline",
					widgets_values: [api[90].inputs.value],
				},
				{
					id: 91,
					type: "PrimitiveStringMultiline",
					widgets_values: [api[91].inputs.value],
				},
				{ id: 110, type: "PrimitiveString", widgets_values: [""] },
				{
					id: 96,
					type: "LazySwitchKJ",
					widgets_values: [enabled],
					inputs: [
						{ name: "on_false", link: 1 },
						{ name: "on_true", link: 2 },
					],
				},
				{
					id: 97,
					type: "JoinStringMulti",
					widgets_values: [2, "\n", false],
					inputs: [
						{ name: "string_1", link: 3 },
						{ name: "string_2", link: 4 },
					],
				},
				{
					id: 98,
					type: "RegexReplace",
					widgets_values: ["", cleanup, "", true, false, false, 0],
					inputs: [{ name: "string", link: 5 }],
				},
				{
					id: 99,
					type: "Anima38BV2Prompt",
					inputs: [{ name: "prompt", link: 6 }],
				},
				{
					id: 100,
					type: "CLIPTextEncode",
					widgets_values: ["blur"],
					title: "Negative",
				},
			];
			expect(
				tags({
					nodes,
					links: [
						[1, 110, 0, 96, 0, "STRING"],
						[2, 91, 0, 96, 1, "STRING"],
						[3, 90, 0, 97, 0, "STRING"],
						[4, 96, 0, 97, 1, "STRING"],
						[5, 97, 0, 98, 0, "STRING"],
						[6, 98, 0, 99, 0, "STRING"],
					],
				}),
			).toEqual(expected);
		},
	);
	it.each([
		{
			class_type: "JoinStringMulti",
			inputs: {
				inputcount: 2,
				string_1: ["2", 0],
				string_2: " ears",
				delimiter: "",
			},
		},
		{
			class_type: "RegexReplace",
			inputs: { string: ["2", 0], regex_pattern: "cat", replace: "dog" },
		},
	])(
		"does not fabricate tags through $class_type after an unknown row",
		(node) => {
			expect(
				tags({
					1: { class_type: "CR Prompt List", inputs: {} },
					2: {
						class_type: "JoinStringMulti",
						inputs: {
							inputcount: 2,
							string_1: "cat",
							string_2: ["1", 0],
							delimiter: ",",
						},
					},
					3: node,
					4: { class_type: "CLIPTextEncode", inputs: { text: ["3", 0] } },
				}),
			).toEqual([]);
		},
	);
});

it("bounds aggregate replacement work across a shared primitive and multiple consumers", () => {
	const graph: Record<string, object> = {
		source: {
			class_type: "PrimitiveString",
			inputs: { value: "x".repeat(4096) },
		},
	};
	for (let i = 0; i < 12; i++) {
		graph["replace" + i] = {
			class_type: "RegexReplace",
			inputs: { string: ["source", 0], regex_pattern: "x", replace: String(i) },
		};
		graph["out" + i] = {
			class_type: "CLIPTextEncode",
			inputs: { text: ["replace" + i, 0] },
		};
	}
	const { tags } = extractDataFromComments([
		{ keyword: "prompt", text: JSON.stringify(graph) },
	]);
	expect(tags.length).toBeGreaterThan(0);
	expect(tags.length).toBeLessThan(12);
	expect(tags.every((tag) => tag.name.length === 4096)).toBe(true);
});

it.each(["CLIPTextEncode", "CR Combine Prompt"])(
	"shares the %s extraction limit across PNG comments",
	(class_type) => {
		const comments = Array.from({ length: 12 }, (_, i) => ({
			keyword: "prompt",
			text: JSON.stringify({
				out: {
					class_type,
					inputs: { text: String.fromCharCode(97 + i).repeat(65536) },
				},
			}),
		}));
		const result = extractDataFromComments(comments);
		expect(result.tags).toHaveLength(8);
		expect(result.prompt).toBe(comments.at(-1)?.text);
		expect(extractDataFromComments(comments.slice(-1)).tags).toHaveLength(1);
	},
);

it("limits non-finite repairs across comments and preserves the unparsed source", () => {
	const comment = (count: number, tag: string) => ({
		keyword: "prompt",
		text:
			'{"1":{"class_type":"CLIPTextEncode","inputs":{"text":"' +
			tag +
			'"},"is_changed":[' +
			"NaN,".repeat(count - 1) +
			"NaN]}}",
	});
	const last = comment(2049, "second");
	const result = extractDataFromComments([comment(2048, "first"), last]);
	expect(result.tags.map((tag) => tag.name)).toEqual(["first"]);
	expect(result.prompt).toBe(last.text);
	expect(extractDataFromComments([comment(4097, "large")]).workflow).toBeNull();
});
it("bounds total UTF-8 bytes before parsing repeated workflow chunks", () => {
	const text = JSON.stringify({
		1: {
			class_type: "CLIPTextEncode",
			inputs: { text: "sky" },
			data: "あ".repeat(1500000),
		},
	});
	const last = text.replace("sky", "sea");
	const result = extractDataFromComments([
		{ keyword: "prompt", text },
		{ keyword: "prompt", text: last },
	]);
	expect(result.tags.map((tag) => tag.name)).toEqual(["sky"]);
	expect(result.prompt).toBe(last);
});
