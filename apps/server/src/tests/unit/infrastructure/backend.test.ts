import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

// Use the actual Bun runtime and a private PGlite directory instead of Vitest's DB mock.
it("releases a real PGlite database on startup failure and restarts in process", async () => {
	const { stdout } = await promisify(execFile)(
		"bun",
		[join(import.meta.dirname, "../../rehearsal/backend-lifecycle.ts")],
		{ timeout: 55000 },
	);
	expect(stdout).toContain("Backend lifecycle passed");
}, 60000);
