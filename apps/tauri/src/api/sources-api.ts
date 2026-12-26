import type { MediaSourceInfo } from "@solid-imager/core/sources";
import { client } from "~/orpc-client";

export function fetchMediaSources() {
	return client.sources.list();
}

export function fetchMediaSource(id: string) {
	return client.sources.get({ id });
}

export function createMediaSource(data: MediaSourceInfo) {
	return client.sources.create(data);
}

export function updateMediaSource(id: string, data: Partial<MediaSourceInfo>) {
	return client.sources.update({ id, data });
}

export async function deleteMediaSource(id: string): Promise<void> {
	await client.sources.delete({ id });
}

export function syncMediaSources(ids: string[]) {
	return client.sources.sync({ ids });
}
