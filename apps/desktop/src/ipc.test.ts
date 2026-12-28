import { describe, expect, it, vi } from "vitest";
import { createIpcHandlers, isJsonPath } from "./ipc";

const origin = "http://127.0.0.1:43182";
function setup(
	dispatch = vi.fn(async (request: Request) =>
		Response.json(
			{ path: new URL(request.url).pathname },
			{
				status: 201,
				headers: { "set-cookie": "private=1", "retry-after": "2" },
			},
		),
	),
) {
	const invoke = vi.fn(async () => true);
	const ipc = createIpcHandlers(origin, dispatch, invoke);
	const token = ipc.beginDocument();
	const call = { token, path: "/api/projects", method: "GET", id: "a" };
	return { ...ipc, ...ipc.handlers, call, invoke, dispatch };
}

describe("desktop IPC", () => {
	it("retains method, query, JSON body and status without passing cookies", async () => {
		const { requests, call, dispatch } = setup();
		const result = await requests.api({
			...call,
			path: "/api/projects?limit=1",
			method: "POST",
			body: '{"name":"A"}',
			contentType: "application/json",
		});
		const request = dispatch.mock.calls[0][0];
		expect(request.url).toBe(origin + "/api/projects?limit=1");
		expect(request.method).toBe("POST");
		expect(await request.json()).toEqual({ name: "A" });
		expect(result.status).toBe(201);
		expect(result.headers["retry-after"]).toBe("2");
		expect(result.headers["set-cookie"]).toBeUndefined();
		expect(result.body).toBe('{"path":"/api/projects"}');
	});
	it("rejects stale documents for native operations and API calls", async () => {
		const { requests, call, beginDocument, invoke, dispatch, reset } = setup();
		const command = { token: call.token, action: "profiles", input: {} };
		await requests.invoke(command);
		beginDocument();
		await expect(requests.invoke(command)).rejects.toThrow();
		await expect(requests.api(call)).rejects.toThrow();
		reset();
		await expect(requests.api(call)).rejects.toThrow();
		expect(invoke).toHaveBeenCalledTimes(1);
		expect(dispatch).not.toHaveBeenCalled();
	});
	it.each([
		"https://example.org/api/projects",
		"//example.org/api/users",
		"/api/../_desktop/bridge.js",
		"/api/%2e%2e/search",
		"/api/jobs/events",
		"/api/jobs/a/artifact",
		"/api/utils/fetch-url",
		"/api/utils/fetch-url/",
		"/api/viewer/pixiv/image",
		"/api/viewer/pixiv/animations/1",
		"/api/sources/s/media/m/content",
		"/api/sources/s/media/m/thumbnail",
	])("keeps %s outside RPC", async (path) => {
		const { requests, call, dispatch } = setup();
		await expect(requests.api({ ...call, path })).rejects.toThrow();
		expect(dispatch).not.toHaveBeenCalled();
	});
	it("accepts JSON routes with similar names", () => {
		expect(isJsonPath("/api/thumbnails/generation")).toBe(true);
		expect(isJsonPath("/api/ai/embeddings/image")).toBe(true);
	});
	it.each(["cancel", "profile change"])(
		"aborts in-flight calls on %s",
		async (reason) => {
			const { requests, messages, call, dispatch, reset } = setup();
			const pending = requests.api(call);
			const request = dispatch.mock.calls[0][0];
			messages.cancel({ token: "stale", id: call.id });
			expect(request.signal.aborted).toBe(false);
			if (reason === "cancel") messages.cancel(call);
			else reset();
			expect(request.signal.aborted).toBe(true);
			await expect(pending).rejects.toThrow();
		},
	);
});
