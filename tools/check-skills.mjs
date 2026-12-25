import { parseFrontmatter } from "@tanstack/intent";
import { listIntentSkills, loadIntentSkill } from "@tanstack/intent/core";
import manifest from "../package.json" with { type: "json" };
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const allowed = manifest.intent.skills;
const expected = new Set(allowed);
const { skills } = listIntentSkills({ cwd });
const found = new Set(skills.map(({ use }) => use));
const errors = [];

if (!expected.size) errors.push("intent.skills is empty");
if (expected.size !== allowed.length)
	errors.push("Duplicate intent.skills entries");
for (const use of expected) {
	if (!found.has(use)) errors.push(`Missing skill: ${use}`);
}

for (const { use } of skills) {
	if (!expected.has(use)) {
		errors.push(`Unexpected skill: ${use}`);
		continue;
	}
	try {
		const { path, content } = loadIntentSkill(use, { cwd });
		const metadata = parseFrontmatter(path);
		if (!metadata || !content.trim()) {
			errors.push(`${use}: invalid SKILL.md`);
			continue;
		}
		const requires = metadata.requires ?? [];
		if (!Array.isArray(requires)) {
			errors.push(`${use}: invalid requires`);
			continue;
		}
		for (const ref of requires) {
			const matches = skills.filter(
				(skill) => skill.use === ref || skill.skillName === ref,
			);
			if (matches.length !== 1) {
				errors.push(
					`${use}: ${matches.length ? "ambiguous" : "missing"} prerequisite ${ref}`,
				);
			}
		}
	} catch (error) {
		errors.push(
			`${use}: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

if (errors.length) {
	console.error(errors.join("\n"));
	process.exitCode = 1;
} else {
	console.log(
		`Verified ${expected.size} Intent skills and their prerequisites.`,
	);
}
