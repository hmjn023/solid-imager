import { walkProcedureContractsSync } from "@orpc/server";
import { appContract } from "@solid-imager/core/contract";
import { writeFileSync } from "node:fs";
import { ipcOperations } from "../src/ipc-operations";
import { priorities } from "./ipc-priorities";

export const reportFile = new URL("../IPC.md", import.meta.url);

// These workflows use dedicated transports. Never treat them as general RPC grants.
export const dedicated = new Map([
	["ai.segmentRegion", "ファイル専用のループバック OpenAPI"],
	["imports.events", "取り込み通知を WebView に配信"],
	["jobs.downloadArtifact", "ファイル専用のループバック OpenAPI"],
	["media.upload", "ファイル専用のループバック OpenAPI"],
	["sources.enqueueImport", "ファイル専用のループバック OpenAPI"],
	["viewer.checkPixivSession", "セッション対応のループバック OpenAPI"],
	["viewer.danbooruThumbnail", "セッション対応のループバック OpenAPI"],
	["viewer.issuePixivCode", "セッション対応のループバック OpenAPI"],
	["viewer.loginPixiv", "セッション対応のループバック OpenAPI"],
	["viewer.logoutPixiv", "セッション対応のループバック OpenAPI"],
	["viewer.pixivAnimation", "セッション対応のループバック OpenAPI"],
	["viewer.pixivArtwork", "セッション対応のループバック OpenAPI"],
	["viewer.pixivBookmarkState", "セッション対応のループバック OpenAPI"],
	["viewer.pixivBookmarkTags", "セッション対応のループバック OpenAPI"],
	["viewer.pixivBookmarks", "セッション対応のループバック OpenAPI"],
	["viewer.pixivImage", "セッション対応のループバック OpenAPI"],
	["viewer.pixivRelated", "セッション対応のループバック OpenAPI"],
	["viewer.pixivRelatedPage", "セッション対応のループバック OpenAPI"],
	["viewer.search", "セッション対応のループバック OpenAPI"],
	["viewer.setPixivBookmark", "セッション対応のループバック OpenAPI"],
	["viewer.suggestTags", "セッション対応のループバック OpenAPI"],

	["jobs.events", "Bun からのジョブ通知を WebView で購読"],
	[
		"media.getContent",
		"ループバック HTTP で画像・動画・音声の原本を配信（Range 対応）",
	],
	["media.getThumbnail", "ループバック HTTP でサムネイルを配信"],
	["sources.create", "ネイティブのフォルダ選択からローカルソースを登録"],
	["sources.events", "Bun からのソース通知を WebView で購読"],
]);

export function contractOperations() {
	const names: string[] = [];
	const lazy = walkProcedureContractsSync(appContract, (_, path) => {
		names.push(path.join("."));
	});
	if (lazy.length) throw new Error("Unresolved lazy contracts");
	return names.sort();
}

function quote(path: string) {
	return "`" + path + "`";
}

export function renderInventory(names: readonly string[]) {
	const contract = new Set(names);
	if (contract.size !== names.length)
		throw new Error("Duplicate contract path");
	for (const key of [...ipcOperations, ...dedicated.keys()]) {
		if (!contract.has(key)) throw new Error("Missing contract: " + key);
		if (ipcOperations.has(key) && dedicated.has(key))
			throw new Error("Conflicting transports: " + key);
	}
	const direct = names.filter((name) => ipcOperations.has(name));
	const pending = names.filter(
		(name) => !ipcOperations.has(name) && !dedicated.has(name),
	);
	const remaining = new Set(pending);
	const sections: string[] = [];
	for (const [priority, groups] of Object.entries(priorities)) {
		const count = groups.reduce((sum, group) => sum + group.paths.length, 0);
		sections.push(`## ${priority}（${count} 件）`, "");
		for (const { reason, paths } of groups) {
			for (const path of paths) {
				if (!remaining.delete(path))
					throw new Error("Duplicate or obsolete IPC priority: " + path);
			}
			sections.push(
				`### ${reason}（${paths.length} 件）`,
				"",
				[...paths].sort().map(quote).join("、"),
				"",
			);
		}
	}
	if (remaining.size)
		throw new Error(
			"Unclassified IPC operations: " + [...remaining].join(", "),
		);
	return [
		"# Electrobun の API 対応状況",
		"",
		`共有 oRPC 契約 ${names.length} 件のうち、通常の IPC は ${direct.length} 件、専用経路は ${dedicated.size} 件、未公開は ${pending.length} 件。`,
		"",
		"未公開の分類は [デスクトップ移行記録](TAURI-RETIREMENT.md) に基づく提案。必須は利用手順の維持を指す。通常 IPC の公開許可や画面の動作保証を意味しない。",
		"",
		"## 専用経路",
		"",
		...Array.from(
			dedicated,
			([key, description]) => "- `" + key + "` — " + description,
		),
		"",
		"## 通常の IPC",
		"",
		...Array.from(
			new Set(direct.map((name) => name.split(".")[0])),
			(group) =>
				"- " +
				direct
					.filter((name) => name.split(".")[0] === group)
					.map(quote)
					.join("、"),
		),
		"",
		...sections,
		"このファイルは自動生成。更新手順は [README](README.md#ipc-の棚卸し) を参照。",
		"",
	].join("\n");
}

if (import.meta.main)
	writeFileSync(reportFile, renderInventory(contractOperations()));
