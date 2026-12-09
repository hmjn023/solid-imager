import {
	InfiniteQueryObserver,
	notifyManager,
	QueryObserver,
	useQuery,
	useQueryClient,
	type InfiniteQueryObserverOptions,
	type QueryClient,
	type QueryKey,
	type UndefinedInitialDataOptions,
} from "@tanstack/solid-query";
import { isServer } from "@solidjs/web";
import {
	createEffect,
	createSignal,
	isHydrating,
	onSettled,
	untrack,
} from "solid-js";

type Observer<Options, Result> = {
	getCurrentResult: () => Result;
	setOptions: (next: Options) => void;
	subscribe: (listener: (result: Result) => void) => () => void;
};

function observe<Options, Result>(
	createObserver: (initial: Options) => Observer<Options, Result>,
	options: () => Options,
) {
	const observer = untrack(() => createObserver(options()));
	const [result, setResult] = createSignal(() => observer.getCurrentResult());
	createEffect(options, (next) => observer.setOptions(next));
	onSettled(() => {
		let mounted = true;
		const notify = notifyManager.batchCalls(() => {
			if (mounted) setResult(() => observer.getCurrentResult());
		});
		const unsubscribe = observer.subscribe(notify);
		setResult(() => observer.getCurrentResult());
		return () => {
			mounted = false;
			unsubscribe();
		};
	});
	return result;
}

/** Keeps client-side lists interactive while a page is still in flight. */
export function observeInfiniteQuery<
	Page,
	Error,
	Data,
	Key extends QueryKey,
	Cursor,
>(
	client: QueryClient,
	options: () => InfiniteQueryObserverOptions<Page, Error, Data, Key, Cursor>,
) {
	return observe(
		(initial) => new InfiniteQueryObserver(client, initial),
		options,
	);
}

/** Adopts the server's query during hydration and observes subsequent SPA views. */
export function useObservedQuery<TQueryData, TData = TQueryData>(
	options: UndefinedInitialDataOptions<TQueryData, Error, TData>,
) {
	if (isServer || isHydrating()) {
		const hydrated = useQuery(options);
		return () => hydrated;
	}
	const client = useQueryClient();
	return observe((initial) => new QueryObserver(client, initial), options);
}
