import { createElementSize } from "@solid-primitives/resize-observer";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For } from "solid-js";
import { createVirtualizer, defaultRangeExtractor } from "../utils/virtualizer";

export function EntityVirtualList<T>(props: {
	items: readonly T[];
	label: string;
	resetKey: string;
	listRef: (node: HTMLDivElement) => void;
	children: (item: T) => JSX.Element;
}) {
	const [scroller, setScroller] = createSignal<HTMLDivElement | null>(null);
	const size = createElementSize(scroller);
	const columns = createMemo(() => ((size.width ?? 0) >= 560 ? 2 : 1));
	let focused: number | undefined;
	const virtualizer = createVirtualizer<HTMLDivElement, HTMLLIElement>({
		get count() {
			return Math.ceil(props.items.length / columns());
		},
		getScrollElement: scroller,
		estimateSize: () => 44,
		overscan: 4,
		useAnimationFrameWithResizeObserver: true,
		// Keep the active checkbox mounted when the user scrolls with a mouse.
		rangeExtractor(range) {
			const visible = defaultRangeExtractor(range);
			return focused !== undefined &&
				focused < range.count &&
				!visible.includes(focused)
				? [...visible, focused].sort((a, b) => a - b)
				: visible;
		},
	});
	createEffect(
		() => ({ key: props.resetKey, node: scroller() }),
		({ node }) => {
			node?.scrollTo(0, 0);
		},
	);
	createEffect(
		() => ({ width: size.width, items: props.items, node: scroller() }),
		({ node }) => {
			virtualizer.measure();
			const frame = requestAnimationFrame(() => {
				node
					?.querySelectorAll<HTMLLIElement>("[data-index]")
					.forEach((element) => virtualizer.measureElement(element));
			});
			return () => cancelAnimationFrame(frame);
		},
	);
	return (
		<div
			ref={(node) => {
				setScroller(node);
				props.listRef(node);
			}}
			class="min-h-28 flex-1 overflow-y-auto overscroll-contain border-y border-border"
			data-entity-candidates=""
		>
			<ul
				// oxlint-disable-next-line jsx-a11y/no-redundant-roles -- Keep list semantics when reset styles remove list markers.
				role="list"
				aria-label={props.label}
				class="relative h-(--entity-list-height) w-full"
				style={{ "--entity-list-height": virtualizer.getTotalSize() + "px" }}
			>
				<For each={virtualizer.getVirtualItems()} keyed={(row) => row.key}>
					{(row) => {
						const start = () => row().index * columns();
						return (
							<li
								role="presentation"
								data-index={row().index}
								ref={(node) => {
									// Refs run before Solid binds the data attribute needed by measureElement.
									node.setAttribute("data-index", String(row().index));
									virtualizer.measureElement(node);
								}}
								class="absolute top-0 left-0 w-full translate-y-(--entity-offset)"
								style={{ "--entity-offset": row().start + "px" }}
							>
								<ul
									role="presentation"
									class={columns() === 2 ? "grid grid-cols-2 divide-x" : "grid"}
								>
									<For each={props.items.slice(start(), start() + columns())}>
										{(item, index) => (
											<li
												// oxlint-disable-next-line jsx-a11y/no-redundant-roles -- Virtual row wrappers suppress the implicit listitem role.
												role="listitem"
												aria-posinset={start() + index() + 1}
												aria-setsize={props.items.length}
												class="min-w-0 border-b border-border"
												onFocusIn={() => {
													focused = row().index;
												}}
												onFocusOut={() => {
													focused = undefined;
												}}
											>
												{props.children(item)}
											</li>
										)}
									</For>
								</ul>
							</li>
						);
					}}
				</For>
			</ul>
		</div>
	);
}
