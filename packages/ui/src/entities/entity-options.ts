export type EntityOption = {
	id: string;
	name: string;
	ips?: readonly { name: string }[];
	description?: string | null;
	accountId?: string | null;
};

export function entityDetail(item: EntityOption) {
	return (
		item.ips?.map((ip) => ip.name).join(" / ") ||
		item.accountId ||
		item.description ||
		""
	);
}

const normalize = (value: string) =>
	value.normalize("NFKC").trim().toLowerCase();

export const sameEntityName = (a: string, b: string) =>
	normalize(a) === normalize(b);

export function entitySearchFields(item: EntityOption) {
	return { name: normalize(item.name), detail: normalize(entityDetail(item)) };
}

// Rank names before secondary fields. Each word may match a different field.
export function entityMatcher(query: string) {
	const text = normalize(query);
	const terms = text.split(/\s+/);
	return ({ name, detail }: ReturnType<typeof entitySearchFields>) => {
		if (!text) return 1;
		if (name === text) return 5;
		if (name.startsWith(text)) return 4;
		if (name.includes(text)) return 3;
		if (terms.every((term) => name.includes(term))) return 2;
		return terms.every((term) => name.includes(term) || detail.includes(term))
			? 1
			: false;
	};
}

export function entityScore(item: EntityOption, query: string) {
	return entityMatcher(query)(entitySearchFields(item));
}
