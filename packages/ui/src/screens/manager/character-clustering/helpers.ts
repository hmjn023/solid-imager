import type {
	ClusteringGroupsResponse,
	ClusteringMediaResponse,
	ClusteringRunSummary,
} from "@solid-imager/core/characters";
import { t } from "@solid-imager/i18n";

export const GROUPS_PAGE_SIZE = 24;
export const IMAGES_PAGE_SIZE = 48;

const PREFERENCE_PREFIX = "solid-imager:character-clustering";

export function readClusteringPreference(name: string): string {
	try {
		return typeof sessionStorage === "undefined"
			? ""
			: (sessionStorage.getItem(`${PREFERENCE_PREFIX}:${name}`) ?? "");
	} catch {
		return "";
	}
}

export function writeClusteringPreference(name: string, value: string): void {
	try {
		if (typeof sessionStorage !== "undefined")
			sessionStorage.setItem(`${PREFERENCE_PREFIX}:${name}`, value);
	} catch {
		/* Storage can be disabled. */
	}
}

export function formatClusteringRunTitle(run: ClusteringRunSummary): string {
	const p = run.parameters;
	return t(
		"characterClustering.valueMinimumValueImagesDensityValueNeighborsValueValue",
		{
			value0: String(run.name.split("/").at(-1)),
			value1: String(p.minClusterSize),
			value2: String(p.minSamples),
			value3: String(p.neighbors),
			value4: String(p.selectionMethod),
		},
	);
}

export function nextGroupOffset(
	last: ClusteringGroupsResponse,
	pages: ClusteringGroupsResponse[],
): number | undefined {
	const count = pages.reduce((sum, page) => sum + page.groups.length, 0);
	return last.groups.length && count < last.total ? count : undefined;
}

export function nextMediaOffset(
	last: ClusteringMediaResponse,
	pages: ClusteringMediaResponse[],
): number | undefined {
	const count = pages.reduce((sum, page) => sum + page.media.length, 0);
	return last.media.length && count < last.total ? count : undefined;
}
