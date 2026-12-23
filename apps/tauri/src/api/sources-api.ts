import type { mediaSourceInfoSchema } from "@solid-imager/core/sources";
import type * as ark from "@solid-imager/core/validation";
import { client } from "~/orpc-client";

export function fetchMediaSources() {
	return client.sources.list();
}

export function fetchMediaSource(id: string) {
	return client.sources.get({ id });
}

export function createMediaSource(
	data: ark.Output<typeof mediaSourceInfoSchema>,
) {
	return client.sources.create(data);
}

export function updateMediaSource(
	id: string,
	data: Partial<ark.Output<typeof mediaSourceInfoSchema>>,
) {
	return client.sources.update({ id, data });
}

export async function deleteMediaSource(id: string): Promise<void> {
	await client.sources.delete({ id });
}

export function syncMediaSources(ids: string[]) {
	return client.sources.sync({ ids });
}
