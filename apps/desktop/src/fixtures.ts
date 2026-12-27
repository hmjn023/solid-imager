import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

/** Only create files. Registration, indexing and thumbnail publication use the normal backend. */
export async function writeProbeImage(path: string, name: "lagoon" | "sunset") {
	await mkdir(path, { recursive: true });
	const color = name === "lagoon" ? "#08766a" : "#d46030";
	const fileName = name + ".png";
	const file = join(path, fileName);
	await sharp(
		Buffer.from(
			`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="960" height="640" fill="${color}"/><circle cx="636" cy="220" r="114" fill="#ffe5a1"/><path d="M0 500 L300 166 L760 640 H0Z" fill="#102a3f"/><path d="M0 580 L960 330 V640 H0Z" fill="#5cabb1"/></svg>`,
		),
	)
		.png()
		.toFile(file);
}
