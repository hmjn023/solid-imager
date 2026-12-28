import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { handleApiRequest } from "~/infrastructure/api/http-handler";
import profile from "../../../examples/anima.json";

const workflow = {
	90: { class_type: "PrimitiveStringMultiline", inputs: { value: "old" } },
	91: { class_type: "PrimitiveStringMultiline", inputs: { value: "" } },
	92: { class_type: "KSampler", inputs: { seed: 0 } },
	93: { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "anima" } },
	94: {
		class_type: "LoraStack",
		inputs: { switch_1: false, lora_name_1: "", strength_1: 0, clip_1: 0 },
	},
	95: { class_type: "LoadImage", inputs: { image: "blank.png" } },
	96: { class_type: "LazySwitchKJ", inputs: { switch: true } },
};
const preset = {
	id: crypto.randomUUID(),
	name: "Alice",
	kind: "character",
	positivePrompt: "alice",
	negativePrompt: "blur",
	references: [],
	models: ["anima"],
	loras: [{ name: "alice.safetensors", strength: 0.7 }],
};
const settings = {
	positive: "sky",
	negative: "",
	seed: 42,
	references: [],
	useReferences: false,
	useLoras: true,
	presets: [preset],
};
async function invoke(path: string, body?: object) {
	const res = await handleApiRequest(
		new Request("http://localhost/api/generation/" + path, {
			method: body ? "POST" : "GET",
			headers: { "content-type": "application/json" },
			body: body ? JSON.stringify(body) : undefined,
		}),
		() => {},
	);
	const data = await res.json();
	expect(res.status, JSON.stringify(data)).toBe(200);
	return data;
}
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});
function fakeMcp(loraSwitch: boolean | "On" | "Off" = false) {
	vi.stubEnv("COMFY_MCP_URL", "http://local.test/mcp");
	vi.stubEnv("COMFY_MCP_TOKEN", "only-on-server");
	vi.stubEnv(
		"ANIMA_STACK_PROFILE",
		fileURLToPath(new URL("../../../examples/anima.json", import.meta.url)),
	);
	const validated: (typeof workflow)[] = [];
	const submissions: string[] = [];
	vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
		expect(new Headers(init.headers).get("authorization")).toBe(
			"Bearer only-on-server",
		);
		if (typeof init.body !== "string") throw new Error("Expected JSON");
		const { id, params } = JSON.parse(init.body);
		const args = params.arguments;
		function reply(structuredContent: object) {
			return new Response(
				"data: " +
					JSON.stringify({
						jsonrpc: "2.0",
						id,
						result: { structuredContent },
					}) +
					"\n\n",
				{ headers: { "content-type": "text/event-stream" } },
			);
		}
		switch (params.name) {
			case "workflows":
				return reply({
					workflow: {
						...workflow,
						94: {
							...workflow[94],
							inputs: { ...workflow[94].inputs, switch_1: loraSwitch },
						},
					},
					revision: profile.revision,
				});
			case "search_models":
				return reply({ items: [{ name: "alice.safetensors" }], more: false });
			case "validate_workflow":
				validated.push(args.workflow);
				return reply({ valid: true, can_submit: true, plan_id: "plan" });
			case "run_workflow":
				submissions.push(args.request_id);
				if (submissions.length === 1) throw new TypeError("network");
				return reply({ prompt_id: "prompt", status: "pending" });
			case "job":
				return reply({
					prompt_id: "prompt",
					status: args.action === "cancel" ? "cancelled" : "completed",
				});
			case "fetch_outputs":
				return reply({
					outputs: [
						{
							node: "100",
							name: "z.png",
							artifact_id: "out",
							url: "sensitive",
							generation: { positive: "a", row_index: 1, seed: "123" },
						},
					],
				});
			default:
				throw new Error(params.name);
		}
	});
	return { validated, submissions };
}
it("keeps the character when swapping outfits and retries with the same request ID", async () => {
	const { validated, submissions } = fakeMcp();
	for (const outfit of ["coat", "dress"]) {
		const prepared = await invoke("prepare", {
			...settings,
			presets: [
				preset,
				{
					...preset,
					id: crypto.randomUUID(),
					kind: "outfit",
					positivePrompt: outfit,
					loras: [],
				},
			],
		});
		expect(prepared.snapshot.positive).toBe("alice, " + outfit + ", sky");
		const result = await invoke(prepared.id + "/run", {});
		expect(result.outputs).toMatchObject([
			{ artifactId: "out", row: 1, positive: "a" },
		]);
		expect(JSON.stringify(result)).not.toContain("sensitive");
		expect((await invoke(prepared.id + "/cancel", {})).status).toBe(
			"cancelled",
		);
	}
	expect(submissions).toHaveLength(3);
	expect(submissions[0]).toBe(submissions[1]);
	expect(validated.map((g) => g[90].inputs.value)).toEqual([
		"alice, coat, sky",
		"alice, dress, sky",
	]);
	expect(validated[0][94].inputs).toMatchObject({
		strength_1: 0.7,
		switch_1: true,
	});
	expect(validated[0][96].inputs.switch).toBe(false);
	expect(workflow[90].inputs.value).toBe("old");
});

it.each([
	{ initial: "Off", useLoras: true, expected: "On" },
	{ initial: "On", useLoras: false, expected: "Off" },
	{ initial: true, useLoras: false, expected: false },
] as const)(
	"sets a LoRA switch from $initial to $expected",
	async ({ initial, useLoras, expected }) => {
		const { validated } = fakeMcp(initial);
		await invoke("prepare", { ...settings, useLoras });
		expect(validated[0][94].inputs.switch_1).toBe(expected);
	},
);

it("rejects unreviewed revisions, missing LoRA and slot overflow before validation", async () => {
	const { validated, submissions } = fakeMcp();
	for (const input of [
		{ ...settings, revision: "previous" },
		{
			...settings,
			presets: [{ ...preset, loras: [{ name: "missing", strength: 1 }] }],
		},
		{
			...settings,
			presets: [{ ...preset, loras: [...preset.loras, ...preset.loras] }],
		},
	]) {
		const response = await handleApiRequest(
			new Request("http://localhost/api/generation/prepare", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(input),
			}),
			() => {},
		);
		expect(response.status).toBe(400);
	}
	expect(validated).toHaveLength(0);
	expect(submissions).toHaveLength(0);
});
