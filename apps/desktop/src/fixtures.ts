import type { AppContractClient } from "@solid-imager/core/contract";
import { mediaThumbnailPath } from "@solid-imager/core/http";
import { strict as assert } from "node:assert";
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

export async function seed(
	client: AppContractClient,
	directory: string,
	origin: string,
	cookie: string,
) {
	const path = join(directory, "library");
	assert.equal((await fetch(origin + "/api/health")).status, 403);
	const document = await fetch(origin + "/search", { headers: { cookie } });
	assert.equal(document.status, 200);
	assert.equal(document.headers.get("referrer-policy"), "same-origin");
	const policy = document.headers.get("content-security-policy");
	const nonce = policy?.match(/script-src 'self' 'nonce-([a-f0-9]+)';/)?.[1];
	assert(nonce, "Expected a per-document script nonce");
	assert((await document.text()).includes('nonce="' + nonce + '"'));
	if (!(await client.sources.list()).length) {
		await writeProbeImage(path, "lagoon");
		await client.sources.create({
			name: "Electrobun",
			type: "local",
			description: null,
			connectionInfo: { path },
		});
	}
	const project =
		(await client.projects.list()).find((item) => item.name === "Electrobun") ??
		(await client.projects.create({ name: "Electrobun" }));
	assert.equal(
		(await client.projects.get({ id: project.id })).name,
		project.name,
	);
	for (let i = 0; i < 60; i++) {
		const [image] = (
			await client.media.search({
				params: { offset: 0, limit: 10, order: "desc" },
			})
		).media;
		if (image?.fileName === "lagoon.png") {
			const thumbnail = await fetch(
				origin +
					mediaThumbnailPath(image.mediaSourceId, image.id, { size: 512 }),
				{ headers: { cookie } },
			);
			if (
				thumbnail.ok &&
				thumbnail.headers.get("content-type") === "image/webp" &&
				(await thumbnail.arrayBuffer()).byteLength
			) {
				const ssr = await fetch(origin + "/search", { headers: { cookie } });
				assert.match(await ssr.text(), /<img\b[^>]*alt="lagoon\.png"/);
				return { mediaId: image.id, projectId: project.id };
			}
			await thumbnail.body?.cancel();
		}
		await Bun.sleep(500);
	}
	throw new Error("Image indexing timeout");
}

// The test upstream is this listener without the desktop cookie. Its 403
// exercises the offline path without depending on an external service.
export const verifyWebView = `
(async () => {
	if (document.documentElement.dataset.hydrated !== "true" || window.probePending) return;
	const bridge = window.solidImagerDesktop;
	const phase = sessionStorage.getItem("connectionPhase");
	if (location.pathname === "/servers" && phase === "add") {
		const name = document.querySelector("#server-name");
		const url = document.querySelector("#server-url");
		if (!name || !url) return;
		window.probePending = true;
		// Solid batches signal changes. Submit only after both input events settle.
		for (const [field,value] of [[name,"Offline"],[url,location.origin]]) {
			field.focus();
			field.value = value;
			field.dispatchEvent(new InputEvent("input",{bubbles:true,composed:true,data:value}));
			await new Promise(resolve => requestAnimationFrame(resolve));
		}
		sessionStorage.setItem("connectionPhase", "remote");
		name.form.requestSubmit();
		return;
	}
	if (location.pathname === "/servers") {
		const button = document.querySelector("[data-use-local]");
		if (!button) return;
		window.probePending = true;
		sessionStorage.setItem("connectionPhase", "local");
		button.click();
		return;
	}
	if (phase === "remote") {
		window.probePending = true;
		if ((await bridge.fetch(location.origin + "/api/sources")).status !== 403) throw Error("Unexpected IPC relay response");
		if ((await fetch("/api/sources")).status !== 403) throw Error("Unexpected HTTP relay response");
		location.replace("/servers");
		return;
	}
	if (!Array.from(document.images).some(i => i.alt === "lagoon.png" && i.naturalWidth > 0)) return;
	window.probePending = true;
	if (phase === "local") {
		sessionStorage.removeItem("connectionPhase");
		const key = "solid-imager:ipc-probe";
		const stored = localStorage.getItem(key);
		const result = await bridge.fetch(location.origin + "/api/projects" + (stored ? "/" + stored : ""),
			stored ? {} : {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"IPC persistence"})});
		if (!result.ok) throw Error("IPC project request failed: " + result.status);
		const project = await result.json();
		if (project.name !== "IPC persistence" || (stored && stored !== project.id)) throw Error("Incorrect IPC project");
		if (!stored) {
			localStorage.setItem(key,project.id);
			localStorage.setItem("solid-imager:theme","dark");
		} else if (document.documentElement.dataset.theme !== "dark") throw Error("Theme not restored");
		await bridge.invoke("ready", {id:project.id,restored:stored !== null});
		return;
	}
	sessionStorage.setItem("connectionPhase", "add");
	location.replace("/servers");
})().catch(error => window.solidImagerDesktop.invoke("failed",{error:String(error)}));
`;
