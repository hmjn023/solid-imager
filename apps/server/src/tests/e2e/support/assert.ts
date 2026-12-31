import {
	expect as check,
	type AsyncExpectation,
	type BrowserScreenExpectation,
	type PassExpectation,
	type ValueExpectation,
} from "e2e";
import { Locator, Page, Response } from "./browser";
type Extra = {
	toHaveJSProperty(name: string, value: unknown): Promise<void>;
	toHaveCSS(name: string, value: string | RegExp): Promise<void>;
	toHaveAccessibleDescription(value: string | RegExp): Promise<void>;
};
type ElementCheck = Omit<AsyncExpectation, "not"> &
	Extra & { not: AsyncExpectation & Extra };
type ScreenCheck = Omit<BrowserScreenExpectation, "toHaveURL"> & {
	toHaveURL(
		match: string | RegExp | ((url: URL) => boolean),
		options?: { timeout?: number },
	): Promise<void>;
};
function assertion(value: Locator, message?: string): ElementCheck;
function assertion(value: Page, message?: string): ScreenCheck;
function assertion(
	value: Response,
	message?: string,
): { toBeOK(): Promise<void> };
function assertion<F extends () => unknown>(
	value: F,
	message?: string,
): PassExpectation<F>;
function assertion<T>(value: T, message?: string): ValueExpectation<T>;
function assertion(value: unknown, message?: string): unknown {
	if (value instanceof Page) {
		const screen = check(value.doc.screen, message);
		return Object.assign(Object.create(screen), {
			toHaveURL: (
				match: string | RegExp | ((url: URL) => boolean),
				options?: { timeout?: number },
			) =>
				typeof match === "function"
					? check
							.poll(
								async () => match(new URL(await value.doc.screen.url())),
								options,
							)
							.toBe(true)
					: screen.toHaveURL(
							typeof match === "string"
								? new URL(match, value.owner.engine.app.baseUrl).href
								: match,
							options,
						),
		});
	}
	if (value instanceof Response)
		return {
			async toBeOK() {
				check(value.ok(), message ?? `${value.status()} ${value.url()}`).toBe(
					true,
				);
			},
		};
	if (!(value instanceof Locator)) return check(value, message);
	const native = check(value.native, message);
	function extras(element: Locator, negate: boolean): Extra {
		const poll = (read: () => Promise<unknown>) => {
			const assertion = check.poll(read);
			return negate ? assertion.not : assertion;
		};
		const match = (read: () => Promise<string>, expected: string | RegExp) =>
			typeof expected === "string"
				? poll(read).toBe(expected)
				: poll(read).toMatch(expected);
		return {
			toHaveJSProperty: (name, expected) =>
				poll(() =>
					element.evaluate((node, key) => Reflect.get(node, key), name),
				).toEqual(expected),
			toHaveCSS: (name, expected) =>
				match(
					() =>
						element.evaluate(
							(node, key) => getComputedStyle(node).getPropertyValue(key),
							name,
						),
					expected,
				),
			toHaveAccessibleDescription: (expected) =>
				match(
					() =>
						element.evaluate(
							(node) =>
								node
									.getAttribute("aria-describedby")
									?.split(/\s+/)
									.map((id) => document.getElementById(id)?.textContent)
									.join(" ")
									.trim() ??
								node.getAttribute("aria-description") ??
								node.title,
						),
					expected,
				),
		};
	}
	return Object.defineProperty(
		Object.assign(Object.create(native), extras(value, false)),
		"not",
		{ value: Object.assign(Object.create(native.not), extras(value, true)) },
	);
}
export const expect = Object.assign(assertion, check);
