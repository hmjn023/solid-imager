import { differs, pass, type Observation } from "@tanstack/oracles";

type Output = (checkpoint: string, value: unknown) => void;
type JobDriver<H> = (history: H, observe: Output) => Promise<void>;

// Each adapter owns its isolated fixture. Emit logical request keys and presence
// flags instead of generated database identifiers and wall-clock timestamps.
export function jobDrivers<H>(
	law: string,
	drivers: Record<string, JobDriver<H>>,
) {
	const names = Object.keys(drivers);
	if (!names.length) throw new Error("At least one job driver is required");
	return {
		async driver(history: H, observe: Output) {
			for (const [name, run] of Object.entries(drivers)) {
				await run(structuredClone(history), (checkpoint, value) => {
					if (checkpoint === "reach") observe(checkpoint, value);
					else observe(checkpoint, { name, value: structuredClone(value) });
				});
			}
		},
		check(
			_history: H,
			trace: readonly Observation[],
			expected: readonly Observation[],
		) {
			const steps = trace.filter((step) => step.checkpoint !== "reach");
			const grouped = names.map((name) =>
				steps.filter(
					({ value }) =>
						value !== null &&
						typeof value === "object" &&
						"name" in value &&
						value.name === name,
				),
			);
			for (const [index, step] of expected.entries()) {
				for (const [offset, name] of names.entries()) {
					const actual = grouped[offset][index];
					const violation = differs(name + " " + step.checkpoint, law, actual, {
						checkpoint: step.checkpoint,
						value: { name, value: step.value },
					});
					if (violation) return violation;
				}
			}
			return (
				differs(
					"trace length",
					law,
					steps.length,
					names.length * expected.length,
				) ?? pass
			);
		},
	};
}
