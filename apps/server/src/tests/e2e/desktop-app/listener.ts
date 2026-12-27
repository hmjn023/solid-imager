import type { Server } from "node:net";
import type { Plugin } from "vite";

// Let Vite bind the first available port and share it with HMR. Never advertise
// a candidate port: another listener may already be using it by startup time.
export function desktopSpaListener(): Plugin {
	// Vite installs CORS middleware before listening. Populate its allowlist
	// only once the OS has confirmed the port.
	const origins: string[] = [];
	function announce(server: Server | null) {
		if (!server) throw new Error("Desktop SPA requires an HTTP server");
		server.once("listening", () => {
			const address = server.address();
			if (!address || typeof address === "string")
				throw new Error("Missing Desktop SPA listening address");
			origins[0] = `http://127.0.0.1:${address.port}`;
			console.log(`Desktop SPA listening on ${address.port}`);
		});
	}
	return {
		name: "solid-imager-e2e-desktop-spa-listener",
		config() {
			const options = { host: "127.0.0.1" };
			return { server: options, preview: options };
		},
		configResolved(config) {
			config.server.cors = { origin: origins };
			config.preview.cors = { origin: origins };
		},
		configureServer(server) {
			announce(server.httpServer);
		},
		configurePreviewServer(server) {
			announce(server.httpServer);
		},
	};
}
