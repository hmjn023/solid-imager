// A WebKitGTK wheel gesture includes small interpolated steps between jumps.
// Keep one timer for the grid, and never mount rows already scrolled past.
export function createScrollBurst() {
	const pending = new Set<() => void>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const flush = () => {
		timer = undefined;
		for (const mount of pending) mount();
		pending.clear();
	};
	return {
		active: () => timer !== undefined,
		extend() {
			clearTimeout(timer);
			timer = setTimeout(flush, 110);
		},
		wait(mount: () => void) {
			pending.add(mount);
			return () => {
				pending.delete(mount);
			};
		},
		dispose() {
			clearTimeout(timer);
			timer = undefined;
			pending.clear();
		},
	};
}

// WebKitGTK interpolates discrete wheel steps, dropping distance when the
// next step arrives before the previous animation completes. Keep native
// handling for smooth devices, horizontal scrolling and modified gestures.
export function bindGridWheel(element: HTMLElement) {
	let delta = 0;
	let frame: number | undefined;
	const wheel = (event: WheelEvent) => {
		if (
			!event.cancelable ||
			event.defaultPrevented ||
			event.ctrlKey ||
			event.metaKey ||
			event.altKey ||
			event.shiftKey ||
			event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
			event.deltaX ||
			!event.deltaY ||
			!("wheelDeltaY" in event) ||
			typeof event.wheelDeltaY !== "number" ||
			Math.abs(event.wheelDeltaY) !== 120 ||
			!(event.target instanceof Element) ||
			event.target.closest("[data-media-scroll]") !== element
		)
			return;
		event.preventDefault();
		delta += event.deltaY;
		if (frame !== undefined) return;
		frame = requestAnimationFrame(() => {
			frame = undefined;
			element.scrollTop += delta;
			delta = 0;
		});
	};
	element.addEventListener("wheel", wheel, { passive: false });
	return () => {
		element.removeEventListener("wheel", wheel);
		if (frame !== undefined) cancelAnimationFrame(frame);
	};
}
