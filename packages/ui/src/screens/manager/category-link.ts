import { MANAGER_CATEGORIES, type ManagerCategoryValue } from "./types";

const PENDING_CATEGORY_KEY = "solid-imager:manager:pending-category";
const CATEGORY_EVENT_NAME = "solid-imager:manager-category";

function isManagerCategoryValue(
	value: string | null | undefined,
): value is ManagerCategoryValue {
	return (
		typeof value === "string" &&
		MANAGER_CATEGORIES.some((category) => category.value === value)
	);
}

/** Requests that ManagerScreen open a specific category after navigating or immediately if mounted. */
export function requestManagerCategory(category: ManagerCategoryValue): void {
	try {
		if (typeof sessionStorage !== "undefined") {
			sessionStorage.setItem(PENDING_CATEGORY_KEY, category);
		}
	} catch {
		// Storage can be disabled.
	}
	if (typeof window !== "undefined") {
		window.dispatchEvent(
			new CustomEvent<ManagerCategoryValue>(CATEGORY_EVENT_NAME, {
				detail: category,
			}),
		);
	}
}

/** Consumes a pending Manager category request written before navigation. */
export function consumePendingManagerCategory(): ManagerCategoryValue | null {
	try {
		if (typeof sessionStorage === "undefined") return null;
		const value = sessionStorage.getItem(PENDING_CATEGORY_KEY);
		if (value === null) return null;
		sessionStorage.removeItem(PENDING_CATEGORY_KEY);
		return isManagerCategoryValue(value) ? value : null;
	} catch {
		return null;
	}
}

/** Subscribes to live Manager category navigation events while ManagerScreen is mounted. */
export function subscribeManagerCategoryRequests(
	onCategory: (category: ManagerCategoryValue) => void,
): () => void {
	if (typeof window === "undefined") return () => undefined;
	const handler = (event: Event) => {
		if (
			event instanceof CustomEvent &&
			typeof event.detail === "string" &&
			isManagerCategoryValue(event.detail)
		) {
			try {
				if (typeof sessionStorage !== "undefined") {
					sessionStorage.removeItem(PENDING_CATEGORY_KEY);
				}
			} catch {
				// Storage can be disabled.
			}
			onCategory(event.detail);
		}
	};
	window.addEventListener(CATEGORY_EVENT_NAME, handler);
	return () => window.removeEventListener(CATEGORY_EVENT_NAME, handler);
}
