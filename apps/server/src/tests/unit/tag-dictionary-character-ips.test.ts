import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readDictionaryCharacterIps } from "@solid-imager/backend/services/tag-dictionary-sources";
import { toolCatalog } from "@solid-imager/backend/mcp/catalog";

async function collectRows(content: string, expectedRowCount: number) {
	const dir = await mkdtemp(join(tmpdir(), "char-ip-test-"));
	try {
		const filename = join(dir, "character-tags.csv");
		await writeFile(filename, content, "utf8");
		const rows = [];
		for await (const batch of readDictionaryCharacterIps(
			filename,
			expectedRowCount,
		)) {
			rows.push(...batch);
		}
		return rows;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

describe("readDictionaryCharacterIps", () => {
	it("parses corrected character CSV rows with BOM, CRLF, quotes, and special characters", async () => {
		const csv = [
			"\uFEFFcharacter_tag,other_names,copyright,parent_tag,post_count,base_character",
			'"""sakura""_hime",,tsubasa_chronicle,,6,',
			"0-chan_(keigozoo),,original (zoo_(keigozoo)),,15,",
			'akiha_rumiho,"フェイリス・ニャンニャン, faris",steins;gate,,100,',
			"muma_(muma|rope),,muma|rope,,2,",
			"no_copyright_char,,,,5,",
			"Fate_Char,,fate/grand_order,,10,",
		].join("\r\n");

		expect(await collectRows(csv, 6)).toEqual([
			{ characterName: '"sakura"_hime', ipName: "tsubasa_chronicle" },
			{
				characterName: "0-chan_(keigozoo)",
				ipName: "original_(zoo_(keigozoo))",
			},
			{ characterName: "akiha_rumiho", ipName: "steins;gate" },
			{ characterName: "muma_(muma|rope)", ipName: "muma|rope" },
			{ characterName: "fate_char", ipName: "fate/grand_order" },
		]);
	});

	it("rejects unexpected headers and incomplete row counts", async () => {
		await expect(
			collectRows(
				"character_tag,other_names,copyright,parent_tag,post_count\n",
				0,
			),
		).rejects.toThrow("Unexpected character IP snapshot format");
		await expect(
			collectRows(
				"character_tag,other_names,copyright,parent_tag,post_count,base_character\nreimu,,touhou,,10,\n",
				2,
			),
		).rejects.toThrow("Incomplete character IP snapshot");
	});
});

describe("MCP tool catalog entries for tags", () => {
	it("exposes tags_dictionaryResolve as read-only and keeps tags_list with optional filters", () => {
		const resolve = toolCatalog.get("tags_dictionaryResolve");
		expect(resolve).toBeDefined();
		expect(resolve?.info.readOnly).toBe(true);

		const list = toolCatalog.get("tags_list");
		expect(list).toBeDefined();
		expect(list?.info.readOnly).toBe(true);
		expect(list?.info.inputSchema).toMatchObject({
			type: "object",
			properties: {
				query: { type: "string" },
				limit: { type: "integer" },
				offset: { type: "integer" },
			},
		});
	});
});
