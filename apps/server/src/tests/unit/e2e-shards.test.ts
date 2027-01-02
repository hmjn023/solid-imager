import { expect, it } from "vitest";
import { selectShard } from "../../../scripts/e2e-shards";

it("balances long specs without splitting a file within a target or losing new specs", () => {
	const files = [
		"pixiv.responsive.spec.ts",
		"new.spec.ts",
		"new.responsive.spec.ts",
		"video-ai.spec.ts",
	];
	const targets = ["desktop", "responsive-desktop", "responsive-320"];
	const collect = (shard?: string) => {
		const select = selectShard(files, targets, shard);
		return targets.flatMap((target) =>
			select(target).map((file) => target + ":" + file),
		);
	};
	const first = collect("1/2");
	const second = collect("2/2");
	expect([...first, ...second].sort()).toEqual(collect().sort());
	expect(first).toContain("responsive-desktop:pixiv.responsive.spec.ts");
	expect(second).toContain("responsive-320:pixiv.responsive.spec.ts");
	expect(collect()).toHaveLength(6);
	expect(() => collect("3/2")).toThrow("Invalid E2E_TIMED_SHARD");
});
