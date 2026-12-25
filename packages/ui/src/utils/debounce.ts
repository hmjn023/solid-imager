import { debounce } from "@solid-primitives/scheduled";
import { createSignal } from "solid-js";

/** Creates a signal whose setter applies only the latest value after the delay; pending updates are cancelled on cleanup. */
export function createDebouncedSignal<T>(
	initialValue: T,
	delayMs: number,
): [() => T, (value: T) => void] {
	const [debounced, setDebounced] = createSignal<T>(() => initialValue);
	const setter = debounce((value: T) => setDebounced(() => value), delayMs);

	return [debounced, setter];
}
