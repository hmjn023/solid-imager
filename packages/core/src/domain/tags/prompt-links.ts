import type { UiGraph } from "./schemas";

type Inputs = Record<string, unknown>;
type PromptNode = {
	id?: string;
	type: string;
	inputs: Inputs;
	title?: string;
};

export function isTextEncoder(type: string) {
	return type === "CLIPTextEncode" || type === "Anima38BV2Prompt";
}

const WIDGET_NAMES = new Map([
	["PrimitiveString", ["value"]],
	["PrimitiveStringMultiline", ["value"]],
	["PrimitiveBoolean", ["value"]],
	["LazySwitchKJ", ["switch"]],
	["JoinStringMulti", ["inputcount", "delimiter", "return_list"]],
	[
		"RegexReplace",
		[
			"string",
			"regex_pattern",
			"replace",
			"case_insensitive",
			"multiline",
			"dotall",
			"count",
		],
	],
	["CLIPTextEncode", ["text"]],
	["Anima38BV2Prompt", ["prompt"]],
]);

export function uiPromptNodes(graph: UiGraph): PromptNode[] {
	const links = new Map<
		string,
		{ source: unknown; target: string; slot: number }
	>();
	for (const link of graph.links ?? []) {
		const [id, origin, output, target, slot] = Array.isArray(link)
			? link
			: [
					link.id,
					link.origin_id,
					link.origin_slot,
					link.target_id,
					link.target_slot,
				];
		links.set(String(id), {
			source: [origin, output],
			target: String(target),
			slot: Number(slot),
		});
	}
	return graph.nodes
		.filter((node) => node.mode !== 2 && node.mode !== 4)
		.map((node) => {
			const id = node.id?.toString();
			const widgets = node.widgets_values;
			const inputs: Inputs = Array.isArray(widgets)
				? Object.fromEntries(
						(WIDGET_NAMES.get(node.type) ?? []).map((name, index) => [
							name,
							widgets[index],
						]),
					)
				: { ...widgets };
			if (Array.isArray(node.inputs)) {
				for (const [index, input] of node.inputs.entries()) {
					if (input.link == null) continue;
					const link = links.get(String(input.link));
					// A broken link still overrides the saved widget draft.
					inputs[input.name] =
						link && link.target === id && link.slot === index
							? link.source
							: null;
				}
			} else Object.assign(inputs, node.inputs);
			return {
				id,
				type: node.type,
				title: node.title ?? node._meta?.title,
				inputs,
			};
		});
}

function sourceId(value: unknown) {
	if (
		!Array.isArray(value) ||
		value.length !== 2 ||
		(value[1] !== 0 && value[1] !== "0")
	)
		return;
	if (typeof value[0] === "number" || typeof value[0] === "string")
		return String(value[0]);
}

// PNG metadata is untrusted. Only run fixed patterns or escaped literal searches,
// never arbitrary Python regexes. Bound intermediate expansion in shared graphs.
const MAX_LENGTH = 65536;
// One budget per image, including repeated comments and UI subgraphs. Count reads
// from the cache too: repeated consumers still split and materialize the text.
export function promptBudget() {
	return { steps: 8192, matches: 16384, units: 512 * 1024, output: 512 * 1024 };
}
type Budget = ReturnType<typeof promptBudget>;
type PartialTags = { partial: string };
function replaceText(
	inputs: Inputs,
	text: string | PartialTags,
	budget: Budget,
) {
	const {
		regex_pattern: pattern,
		replace,
		count = 0,
		case_insensitive: ignoreCase = true,
	} = inputs;
	if (
		typeof pattern !== "string" ||
		!pattern ||
		typeof replace !== "string" ||
		replace.includes("\\") ||
		typeof count !== "number" ||
		!Number.isInteger(count) ||
		count < 0 ||
		typeof ignoreCase !== "boolean"
	)
		return;
	// Only these two cleanup operations preserve the boundaries of partial tags.
	const blocks = pattern === String.raw`^[,\s]+|[,\s]+$|,\s*(?=,)`;
	if (
		(blocks || pattern === String.raw`^[,\s]+|[,\s]+$|,[ \t]*(?=,|\n)`) &&
		replace === "" &&
		count === 0 &&
		!inputs.multiline
	) {
		const value = typeof text === "string" ? text : text.partial;
		if ((budget.units -= value.length) < 0) return;
		// Avoid quadratic backtracking on long runs of internal whitespace.
		let end = value.length;
		while (end && /[,\s]/.test(value.charAt(end - 1))) end--;
		const cleaned = value
			.slice(0, end)
			.replace(/^[,\s]+/, "")
			.replace(blocks ? /,\s*(?=,)/g : /,[ \t]*(?=,|\n)/g, "");
		return typeof text === "string" ? cleaned : { partial: cleaned };
	}
	if (typeof text !== "string") return;
	const flags = ignoreCase ? "gi" : "g";
	let regex: RegExp;
	if (pattern === "\\s+") regex = /\s+/g;
	else if (pattern === ",+") regex = /,+/g;
	else if (pattern === ",\\s*") regex = /,\s*/g;
	else if (pattern.length <= 256 && !/[.*+?^${}()|[\]\\]/.test(pattern))
		regex = new RegExp(pattern, flags);
	else return;
	let result = "";
	let start = 0;
	let matches = 0;
	for (const match of text.matchAll(regex)) {
		const size = match.index - start + replace.length;
		if (
			--budget.matches < 0 ||
			(budget.units -= size) < 0 ||
			result.length + size > MAX_LENGTH
		)
			return;
		result += text.slice(start, match.index) + replace;
		if (result.length > MAX_LENGTH) return;
		start = match.index + match[0].length;
		if (++matches === count) break;
	}
	return result + text.slice(start);
}

export function* linkedPrompts(
	nodes: PromptNode[],
	types: string[],
	budget: Budget,
) {
	const byId = new Map<string, PromptNode>();
	const negative = new Set<string>();
	const positive = new Set<string>();
	for (const node of nodes) {
		if (node.id != null) byId.set(node.id, node);
		const neg = sourceId(node.inputs.negative);
		const pos = sourceId(node.inputs.positive);
		if (neg) negative.add(neg);
		if (pos) positive.add(pos);
	}

	// Keep partial tags marked until they reach a terminal encoder.
	type Resolved = string | boolean | PartialTags | undefined;
	const cache = new Map<string, Resolved>();
	function resolve(value: unknown, depth: number): Resolved {
		if (--budget.steps < 0 || budget.matches < 0 || budget.units < 0) return;
		const result = readValue(value, depth);
		const size =
			typeof result === "string"
				? result.length
				: typeof result === "object"
					? result.partial.length
					: 0;
		if ((budget.units -= size) < 0) return;
		return result;
	}
	function readValue(value: unknown, depth: number): Resolved {
		if (
			typeof value === "boolean" ||
			(typeof value === "string" && value.length <= MAX_LENGTH)
		)
			return value;
		const id = sourceId(value);
		if (!id || depth >= 64) return;
		if (cache.has(id)) return cache.get(id);
		const node = byId.get(id);
		if (!node) return;
		cache.set(id, undefined); // Break cycles, including indirect switches.
		const result = evaluate(node, depth + 1);
		if (
			budget.steps < 0 ||
			budget.matches < 0 ||
			budget.units < 0 ||
			(typeof result === "string" &&
				result.length > Math.min(MAX_LENGTH, budget.units))
		)
			return;
		cache.set(id, result);
		return result;
	}

	function evaluate({ type, inputs }: PromptNode, depth: number) {
		const read = (name: string) => resolve(inputs[name], depth);
		switch (type) {
			case "PrimitiveString":
			case "PrimitiveStringMultiline":
			case "PrimitiveBoolean":
				return read("value");
			case "LazySwitchKJ": {
				const enabled = read("switch");
				if (typeof enabled !== "boolean") return;
				return read(enabled ? "on_true" : "on_false");
			}
			case "JoinStringMulti": {
				const { inputcount: count } = inputs;
				if (
					inputs.return_list ||
					typeof count !== "number" ||
					!Number.isInteger(count) ||
					count < 1 ||
					count > 1000
				)
					return;
				const delimiter =
					inputs.delimiter === undefined ? " " : read("delimiter");
				if (typeof delimiter !== "string") return;
				let result = "";
				let partial = false;
				const separated = delimiter.trim() === "," || delimiter === "\n";
				if ((budget.steps -= count) < 0) return;
				for (let i = 1; i <= count; i++) {
					const name = "string_" + i;
					if (i > 1 && !(name in inputs)) continue;
					const value = read(name);
					if (typeof value !== "string") {
						if (!separated) return;
						partial = true;
						if (typeof value !== "object") continue;
					}
					const part = typeof value === "string" ? value : value.partial;
					if (part) {
						const size = part.length + (i > 1 ? delimiter.length : 0);
						if (result.length + size > MAX_LENGTH || (budget.units -= size) < 0)
							return;
						result += (i > 1 ? delimiter : "") + part;
					}
					if (result.length > MAX_LENGTH) return;
				}
				return partial ? { partial: result } : result;
			}
			case "RegexReplace": {
				const text = read("string");
				if (typeof text === "string" || typeof text === "object")
					return replaceText(inputs, text, budget);
				return;
			}
			// CR Prompt List has no unambiguous row in the saved graph.
			default:
				return;
		}
	}

	for (const { id, type, inputs, title } of nodes) {
		if (budget.steps < 0 || budget.matches < 0 || budget.units < 0) return;
		if (!types.includes(type)) continue;
		if (!isTextEncoder(type)) continue;
		const resolved = resolve(
			type === "CLIPTextEncode" ? inputs.text : inputs.prompt,
			0,
		);
		const value = typeof resolved === "object" ? resolved.partial : resolved;
		if (typeof value !== "string") continue;
		if (id && positive.has(id))
			yield { value, title, polarity: "positive" as const };
		if (id && negative.has(id))
			yield { value, title, polarity: "negative" as const };
		if (!id || (!positive.has(id) && !negative.has(id)))
			yield { value, title, polarity: undefined };
	}
}
