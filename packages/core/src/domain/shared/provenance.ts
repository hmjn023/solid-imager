export const PROVENANCE = {
	MANUAL: "manual",
	LEGACY_USER_PROVIDED: "user_provided",
	DANBOORU: "danbooru",
	DICTIONARY: "dictionary",
	PIXIV: "pixiv",
	COMFYUI_WORKFLOW: "comfyui_workflow",
	RESTORED: "restored",
	AI: "AI",
	CHARACTER_LINK: "character_link",
} as const;

export type ProvenanceSource = (typeof PROVENANCE)[keyof typeof PROVENANCE];

export const DEFAULT_PROVENANCE = PROVENANCE.MANUAL;

/**
 * Precedence order across media_tags, media_characters, media_ips, and character_ips:
 * manual (and legacy user_provided) > external imports > AI > character_link.
 */
export const PROVENANCE_RANK: Readonly<Record<ProvenanceSource, number>> = {
	[PROVENANCE.CHARACTER_LINK]: 10,
	[PROVENANCE.AI]: 20,
	[PROVENANCE.DANBOORU]: 30,
	[PROVENANCE.DICTIONARY]: 30,
	[PROVENANCE.PIXIV]: 30,
	[PROVENANCE.COMFYUI_WORKFLOW]: 30,
	[PROVENANCE.RESTORED]: 30,
	[PROVENANCE.LEGACY_USER_PROVIDED]: 40,
	[PROVENANCE.MANUAL]: 40,
};

/** Unknown non-AI sources are placed at the external-import tier so they cannot clobber manual rows. */
export const EXTERNAL_PROVENANCE_RANK = 30;

function isKnownProvenance(source: string): source is ProvenanceSource {
	return Object.hasOwn(PROVENANCE_RANK, source);
}

/** Normalize omitted, blank, or legacy provenance values to canonical write values. */
export function normalizeProvenance(source?: string | null): string {
	const trimmed = source?.trim();
	if (!trimmed || trimmed === PROVENANCE.LEGACY_USER_PROVIDED) {
		return DEFAULT_PROVENANCE;
	}
	return trimmed;
}

/** True for current manual provenance and legacy user_provided rows. */
export function isManualProvenance(source: string): boolean {
	return (
		source === PROVENANCE.MANUAL || source === PROVENANCE.LEGACY_USER_PROVIDED
	);
}

export function getProvenanceRank(source: string): number {
	return isKnownProvenance(source)
		? PROVENANCE_RANK[source]
		: EXTERNAL_PROVENANCE_RANK;
}

/** Higher rank replaces lower rank; equal rank updates in place; lower rank never overwrites higher rank. */
export function shouldOverwriteProvenance(
	existingSource: string,
	incomingSource: string,
): boolean {
	return getProvenanceRank(incomingSource) >= getProvenanceRank(existingSource);
}

/** Deduplicate batch items by conflict key, keeping the highest-ranked provenance (ties keep the later item). */
export function dedupeByProvenance<T>(
	items: readonly T[],
	getKey: (item: T) => string,
	getSource: (item: T) => string,
): T[] {
	const winners = new Map<string, T>();
	for (const item of items) {
		const key = getKey(item);
		const existing = winners.get(key);
		if (
			!existing ||
			shouldOverwriteProvenance(getSource(existing), getSource(item))
		) {
			winners.set(key, item);
		}
	}
	return [...winners.values()];
}
