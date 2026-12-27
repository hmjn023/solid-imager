import { afterEach, expect, it, vi } from "vitest";
import { createScrollBurst } from "./scroll-burst";

afterEach(() => vi.useRealTimers());

it("mounts only remaining rows after fast scroll and direction changes settle", () => {
	vi.useFakeTimers();
	const burst = createScrollBurst();
	const passed = vi.fn();
	const remaining = vi.fn();
	expect(burst.active()).toBe(false);
	burst.extend();
	const remove = burst.wait(passed);
	vi.advanceTimersByTime(90);
	burst.extend();
	remove();
	burst.wait(remaining);
	vi.advanceTimersByTime(90);
	expect(burst.active()).toBe(true);
	expect(remaining).not.toHaveBeenCalled();
	vi.advanceTimersByTime(30);
	expect(burst.active()).toBe(false);
	expect(passed).not.toHaveBeenCalled();
	expect(remaining).toHaveBeenCalledTimes(1);
	burst.extend();
	vi.runAllTimers();
	expect(remaining).toHaveBeenCalledTimes(1);
});

it("drops pending rows and the shared timer on navigation", () => {
	vi.useFakeTimers();
	const burst = createScrollBurst();
	const mount = vi.fn();
	burst.extend();
	burst.wait(mount);
	burst.dispose();
	expect(vi.getTimerCount()).toBe(0);
	expect(burst.active()).toBe(false);
	vi.runAllTimers();
	expect(mount).not.toHaveBeenCalled();
});
