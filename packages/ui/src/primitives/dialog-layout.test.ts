/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

const primitiveSources = import.meta.glob<string>("./**/*.{ts,tsx}", {
	query: "?raw",
	import: "default",
	eager: true,
});

import sourceListRaw from "../layouts/source-list.tsx?raw";

function readPrimitive(name: string): string {
	const content = primitiveSources[`./${name}`];
	if (typeof content !== "string") {
		throw new Error(`Missing primitive source: ${name}`);
	}
	return content;
}

/**
 * Match Tailwind class string literals that combine `sticky` with a negative
 * vertical margin (`-mt-*` or `-mb-*`, with or without variant prefixes such as
 * `sm:` or `group-data-[padded=md]/dialog:`).
 */
const STICKY_TOKEN_PATTERN =
	/(?:^|[\s"'`])(?:[\w[\]=/-]+:)*sticky(?=[\s"'`]|$)/;
const NEGATIVE_VERTICAL_MARGIN_PATTERN =
	/(?:^|[\s"'`])(?:[\w[\]=/-]+:)*-(?:mt|mb)-[^\s"'`]+/;

describe("primitives dialog and scroll layout guards", () => {
	it("forbids combining sticky with negative vertical margins across primitives", () => {
		const violations: string[] = [];
		const entries = Object.entries(primitiveSources)
			.filter(([path]) => !/\.test\.(ts|tsx)$/.test(path))
			.sort(([a], [b]) => a.localeCompare(b));
		expect(entries.length).toBeGreaterThan(0);

		for (const [path, content] of entries) {
			const stringLiterals =
				content.match(/"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g) ?? [];
			for (const literal of stringLiterals) {
				if (
					STICKY_TOKEN_PATTERN.test(literal) &&
					NEGATIVE_VERTICAL_MARGIN_PATTERN.test(literal)
				) {
					violations.push(`${path}: ${literal}`);
				}
			}
		}
		expect(violations).toEqual([]);
	});

	it("keeps AlertDialog and Dialog free of sticky headers/footers, negative margins, and phantom scroll offsets", () => {
		for (const fileName of ["alert-dialog.tsx", "dialog.tsx"]) {
			const source = readPrimitive(fileName);
			expect(source, fileName).not.toMatch(STICKY_TOKEN_PATTERN);
			expect(source, fileName).not.toMatch(NEGATIVE_VERTICAL_MARGIN_PATTERN);
			expect(source, fileName).not.toContain("scroll-pt-");
			expect(source, fileName).not.toContain("scroll-pb-");
			expect(source, fileName).not.toContain("scrollbar-stable");
			expect(source, fileName).toContain("flex-col");
			expect(source, fileName).toContain("workspace-theme");
		}
	});

	it("keeps Table, Popover, and SidebarContent on single-axis overflow rules", () => {
		const table = readPrimitive("table.tsx");
		expect(table).not.toMatch(/\boverflow-auto\b/);
		expect(table).toContain("overflow-x-auto");
		expect(table).toContain("overflow-y-hidden");

		const popover = readPrimitive("popover.tsx");
		expect(popover).not.toMatch(/\boverflow-auto\b/);
		expect(popover).toContain("overflow-y-auto");
		expect(popover).toContain("overflow-x-hidden");

		const sidebar = readPrimitive("sidebar.tsx");
		expect(sidebar).not.toMatch(/\boverflow-auto\b/);
		expect(sidebar).toContain("overflow-y-auto");
		expect(sidebar).toContain("overflow-x-hidden");
	});

	it("removes nested scroll traps and non-deterministic initial Date.now() from SourceList", () => {
		expect(sourceListRaw).not.toContain("max-h-menu-source");
		expect(sourceListRaw).not.toContain("overflow-y-auto");
		expect(sourceListRaw).not.toContain("overscroll-contain");
		expect(sourceListRaw).not.toContain("createSignal(Date.now())");
	});
});
