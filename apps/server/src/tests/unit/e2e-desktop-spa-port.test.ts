import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createBlocker } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, preview, type InlineConfig } from "vite";
import { expect, it, vi } from "vitest";
import { desktopSpaListener } from "../e2e/desktop-app/listener";

it.each(["dev", "preview"])(
	"announces the actual %s port when the requested port is occupied",
	async (mode) => {
		const root = mkdtempSync(join(tmpdir(), "desktop-spa-port-"));
		const blocker = createBlocker((_, response) =>
			response.writeHead(418).end(),
		);
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			writeFileSync(join(root, "index.html"), "<body>fixture</body>");
			blocker.listen(0, "127.0.0.1");
			await once(blocker, "listening");
			const occupied = blocker.address();
			if (!occupied || typeof occupied === "string")
				throw new Error("Expected a TCP port");
			const config: InlineConfig = {
				root,
				configFile: false,
				logLevel: "silent",
				plugins: [desktopSpaListener()],
				server: { port: occupied.port, watch: null },
				preview: { port: occupied.port },
				build: { outDir: root },
				optimizeDeps: { noDiscovery: true },
			};
			const server =
				mode === "dev"
					? await (await createServer(config)).listen()
					: await preview(config);
			try {
				const actual = server.httpServer?.address();
				if (!actual || typeof actual === "string")
					throw new Error("Expected a TCP port");
				expect(actual.port).not.toBe(occupied.port);
				expect(log).toHaveBeenCalledWith(
					`Desktop SPA listening on ${actual.port}`,
				);
				const origin = `http://127.0.0.1:${actual.port}`;
				const response = await fetch(origin, { headers: { Origin: origin } });
				expect(await response.text()).toContain("fixture");
				expect(response.headers.get("access-control-allow-origin")).toBe(
					origin,
				);
				const foreign = await fetch(origin, {
					headers: { Origin: `http://127.0.0.1:${occupied.port}` },
				});
				expect(foreign.headers.has("access-control-allow-origin")).toBe(false);
			} finally {
				await server.close();
			}
		} finally {
			log.mockRestore();
			blocker.close();
			rmSync(root, { recursive: true, force: true });
		}
	},
);
