import { walkProcedureContractsSync } from "@orpc/server";
import { appContract } from "@solid-imager/core/contract";
import { writeFileSync } from "node:fs";
import { ipcOperations } from "../src/ipc-operations";

export const reportFile = new URL("../IPC.md", import.meta.url);

// These workflows use dedicated transports. Never treat them as general RPC grants.
const dedicated = new Map([
	["jobs.events", "Bun からのジョブ通知を WebView で購読"],
	["media.getContent", "ループバック HTTP で原画像を配信"],
	["media.getThumbnail", "ループバック HTTP でサムネイルを配信"],
	["sources.create", "ネイティブのフォルダ選択からローカルソースを登録"],
	[
		"sources.events",
		"Bun からのソース通知を WebView で購読（download-error を除く）",
	],
]);

export function contractOperations() {
	const names: string[] = [];
	const lazy = walkProcedureContractsSync(appContract, (_, path) => {
		names.push(path.join("."));
	});
	if (lazy.length) throw new Error("Unresolved lazy contracts");
	return names.sort();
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
	const groups = new Set(names.map((name) => name.split(".")[0]));
	function cells(group: string, paths: readonly string[]) {
		const entries = paths.filter((name) => name.split(".")[0] === group);
		return entries.length
			? `${entries.length} 件<br>` +
					entries.map((name) => "`" + name + "`").join("、")
			: "—";
	}
	return [
		"# Electrobun の API 対応状況",
		"",
		`共有 oRPC 契約 ${names.length} 件のうち、通常の IPC は ${direct.length} 件、専用経路は ${dedicated.size} 件、未公開は ${pending.length} 件。`,
		"",
		"操作名単位の一覧。入力制限や UI の対応範囲は含まない。未公開にはサーバー専用の操作も含むため、すべてを公開する必要はない。",
		"",
		"## 専用経路",
		"",
		...Array.from(
			dedicated,
			([key, description]) => "- `" + key + "` — " + description,
		),
		"",
		"## 通常の IPC と未公開の操作",
		"",
		"| 分類 | 通常の IPC | 未公開 |",
		"| --- | --- | --- |",
		...Array.from(
			groups,
			(group) =>
				`| ${group} | ${cells(group, direct)} | ${cells(group, pending)} |`,
		),
		"",
		"このファイルは自動生成。更新手順は [README](README.md#ipc-の棚卸し) を参照。",
		"",
	].join("\n");
}

if (import.meta.main)
	writeFileSync(reportFile, renderInventory(contractOperations()));
