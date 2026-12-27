import type { SearchGroup } from "@solid-imager/core/search";
import { presets } from "@solid-imager/db/schema";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { handleApiRequest } from "~/infrastructure/api/http-handler";
import { db } from "@solid-imager/backend/db";

it("lists presets stored as JSONB objects and legacy JSONB strings together", async () => {
	const value: SearchGroup = {
		type: "group",
		operator: "and",
		children: [
			{ type: "criterion", target: "tag", operator: "equals", value: "sky" },
		],
	};
	await db.insert(presets).values([
		{ name: "Current", value },
		{ name: "Legacy", value: sql`to_jsonb(${JSON.stringify(value)}::text)` },
	]);

	const response = await handleApiRequest(
		new Request("http://localhost/api/presets"),
		() => {},
	);

	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject([
		{ name: "Current", value },
		{ name: "Legacy", value },
	]);
});
