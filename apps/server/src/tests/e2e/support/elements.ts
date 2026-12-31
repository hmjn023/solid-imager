import type {
	Locator as NativeLocator,
	Role,
	RoleAlias,
	RoleOptions,
	TextMatch,
	TextMatchOptions,
	TapOptions,
} from "@e2e-dev/core";
import { locatorInternals } from "@e2e-dev/core/lib/locator/screen";
import type { CdpSession, WebScreen } from "@e2e-dev/web/engine";

export class JSHandle<T> {
	declare readonly value: T;
	constructor(
		private readonly session: CdpSession,
		readonly objectId: string,
	) {}
	async evaluate<R>(fn: (value: T) => R) {
		return unwrap(
			await this.session.send<Remote<R>>("Runtime.callFunctionOn", {
				objectId: this.objectId,
				functionDeclaration: `function(){return (${fn.toString()})(this)}`,
				returnByValue: true,
			}),
		).value;
	}
	async dispose() {
		await this.session.send("Runtime.releaseObject", {
			objectId: this.objectId,
		});
	}
}

type Remote<T> = {
	result: { value: T; objectId: string };
	exceptionDetails?: { text: string; exception?: { description: string } };
};
function unwrap<T>({ result, exceptionDetails }: Remote<T>) {
	if (exceptionDetails)
		throw Error(
			exceptionDetails.exception?.description ?? exceptionDetails.text,
		);
	return result;
}

// The pinned e2e beta has no locator.evaluate. Resolve its DOM references in
// the reader world and pass the same nodes into the application's realm.
export class DocumentSession {
	constructor(
		readonly screen: WebScreen,
		readonly session: CdpSession,
	) {}
	async evaluate<T>(
		fn: (...args: never[]) => unknown,
		args: unknown[],
		locator?: NativeLocator,
		all = false,
		handle = false,
	) {
		const group = crypto.randomUUID();
		try {
			const params = [];
			if (locator) {
				const internals = locatorInternals(locator);
				if (!internals) throw Error("Expected e2e locator");
				if (!all) await locator.waitFor({ state: "attached" });
				const nodes = await internals.context.engine.readAllNow(
					internals.expression,
				);
				if (!all && nodes.length !== 1)
					throw Error(
						`Expected one element, got ${nodes.length} for ${JSON.stringify(internals.expression)}`,
					);
				const { frameTree } = await this.session.send<{
					frameTree: { frame: { id: string } };
				}>("Page.getFrameTree");
				const { executionContextId } = await this.session.send<{
					executionContextId: number;
				}>("Page.createIsolatedWorld", {
					frameId: frameTree.frame.id,
					worldName: "__e2e_web__",
				});
				for (const nodeMatch of nodes) {
					const { ref } = nodeMatch;
					const isolated = unwrap(
						await this.session.send<Remote<Element>>("Runtime.evaluate", {
							expression: `globalThis[Symbol.for("e2e.dom.refs")]?.get(${JSON.stringify("registryId" in nodeMatch ? nodeMatch.registryId : ref.id)})?.deref()`,
							contextId: executionContextId,
							objectGroup: group,
						}),
					);
					if (!isolated.objectId) throw Error("Stale DOM reference " + ref.id);
					const { node } = await this.session.send<{
						node: { backendNodeId: number };
					}>("DOM.describeNode", { objectId: isolated.objectId });
					const { object } = await this.session.send<{
						object: { objectId: string };
					}>("DOM.resolveNode", {
						backendNodeId: node.backendNodeId,
						objectGroup: group,
					});
					params.push({ objectId: object.objectId });
				}
			}
			const count = params.length;
			const receiver = unwrap(
				await this.session.send<Remote<Window>>("Runtime.evaluate", {
					expression: "globalThis",
					objectGroup: group,
				}),
			);
			const declaration = `function(...args){const __name=(value)=>value;return (${fn.toString()})(${all ? `args.slice(0,${count}),...args.slice(${count})` : "...args"})}`;
			const result = unwrap(
				await this.session.send<Remote<T>>("Runtime.callFunctionOn", {
					objectId: receiver.objectId,
					objectGroup: handle ? crypto.randomUUID() : group,
					functionDeclaration: declaration,
					arguments: [
						...params,
						...args.map((arg) =>
							arg instanceof JSHandle
								? { objectId: arg.objectId }
								: { value: arg },
						),
					],
					returnByValue: !handle,
					awaitPromise: true,
					userGesture: true,
				}),
			);
			return result;
		} finally {
			await this.session.send("Runtime.releaseObjectGroup", {
				objectGroup: group,
			});
		}
	}
}
export type Arg<A> = A | JSHandle<A>;
export class Queries {
	constructor(
		readonly doc: DocumentSession,
		private readonly scope?: NativeLocator,
	) {}
	getByRole(role: Role | RoleAlias, opts: RoleOptions = {}) {
		return new Locator(
			this.doc,
			(this.scope ?? this.doc.screen).getByRole(role, {
				exact: false,
				...opts,
			}),
		);
	}
	getByText(name: TextMatch, opts?: TextMatchOptions) {
		return new Locator(
			this.doc,
			(this.scope ?? this.doc.screen).getByText(name, {
				exact: false,
				...opts,
			}),
		);
	}
	getByLabel(name: TextMatch, opts?: TextMatchOptions) {
		return new Locator(
			this.doc,
			(this.scope ?? this.doc.screen).getByLabel(name, {
				exact: false,
				...opts,
			}),
		);
	}
	getByTestId(name: TextMatch) {
		return new Locator(
			this.doc,
			(this.scope ?? this.doc.screen).getByTestId(name),
		);
	}
	getByPlaceholder(name: TextMatch, opts?: TextMatchOptions) {
		return new Locator(
			this.doc,
			(this.scope ?? this.doc.screen).getByPlaceholder(name, opts),
		);
	}
	getByAltText(name: string, _options?: TextMatchOptions) {
		return this.locator(`[alt=${JSON.stringify(name)}]`);
	}
	locator(selector: string, options?: Filter) {
		const locator = new Locator(
			this.doc,
			this.doc.screen.locator(
				selector.startsWith("..") ? "xpath=" + selector : selector,
				{ within: this.scope },
			),
		);
		return options ? locator.filter(options) : locator;
	}
}
type Filter = {
	hasText?: TextMatch;
	hasNotText?: TextMatch;
	has?: Locator;
	hasNot?: Locator;
};
export class Locator extends Queries {
	constructor(
		doc: DocumentSession,
		readonly native: NativeLocator,
	) {
		super(doc, native);
	}
	first() {
		return new Locator(this.doc, this.native.first());
	}
	last() {
		return new Locator(this.doc, this.native.last());
	}
	nth(i: number) {
		return new Locator(this.doc, this.native.nth(i));
	}
	or(other: Locator) {
		return new Locator(this.doc, this.native.or(other.native));
	}
	filter({ has, hasNot, ...opts }: Filter) {
		return new Locator(
			this.doc,
			this.native.filter({
				...opts,
				...(has && { has: has.native }),
				...(hasNot && { hasNot: hasNot.native }),
			}),
		);
	}
	async evaluate<T, A = undefined, E extends Element = HTMLElement>(
		fn: (node: E, arg: A) => T,
		arg?: Arg<A>,
	) {
		return (await this.doc.evaluate<Awaited<T>>(fn, [arg], this.native)).value;
	}
	async evaluateAll<T, A = undefined, E extends Element = HTMLElement>(
		fn: (nodes: E[], arg: A) => T,
		arg?: Arg<A>,
	) {
		return (await this.doc.evaluate<Awaited<T>>(fn, [arg], this.native, true))
			.value;
	}
	async evaluateHandle<T>(fn: (node: Element) => T) {
		const result = await this.doc.evaluate<T>(fn, [], this.native, false, true);
		return new JSHandle<T>(this.doc.session, result.objectId);
	}
	click(options?: TapOptions & { button?: "right" }) {
		return options?.button === "right"
			? this.native.secondaryTap()
			: this.native.click(options);
	}
	dispatchEvent(type: string, event: KeyboardEventInit) {
		return this.evaluate(
			(node, { type, event }) =>
				node.dispatchEvent(
					new KeyboardEvent(type, {
						bubbles: true,
						cancelable: true,
						...event,
					}),
				),
			{ type, event },
		);
	}
	innerText() {
		return this.evaluate((el) => el.innerText);
	}
	scrollIntoViewIfNeeded() {
		return this.native.scrollIntoView();
	}
	async all() {
		return (await this.native.all()).map((n) => new Locator(this.doc, n));
	}
	count(...args: Parameters<NativeLocator["count"]>) {
		return this.native.count(...args);
	}
	tap(...args: Parameters<NativeLocator["tap"]>) {
		return this.native.tap(...args);
	}
	fill(...args: Parameters<NativeLocator["fill"]>) {
		return this.native.fill(...args);
	}
	press(...args: Parameters<NativeLocator["press"]>) {
		return this.native.press(...args);
	}
	hover(...args: Parameters<NativeLocator["hover"]>) {
		return this.native.hover(...args);
	}
	waitFor(...args: Parameters<NativeLocator["waitFor"]>) {
		return this.native.waitFor(...args);
	}
	inputValue(...args: Parameters<NativeLocator["inputValue"]>) {
		return this.native.inputValue(...args);
	}
	getAttribute(...args: Parameters<NativeLocator["getAttribute"]>) {
		return this.native.getAttribute(...args);
	}
	isVisible(...args: Parameters<NativeLocator["isVisible"]>) {
		return this.native.isVisible(...args);
	}
	isHidden(...args: Parameters<NativeLocator["isHidden"]>) {
		return this.native.isHidden(...args);
	}
	isEnabled(...args: Parameters<NativeLocator["isEnabled"]>) {
		return this.native.isEnabled(...args);
	}
	isChecked(...args: Parameters<NativeLocator["isChecked"]>) {
		return this.native.isChecked(...args);
	}
	focus(...args: Parameters<NativeLocator["focus"]>) {
		return this.native.focus(...args);
	}
	blur(...args: Parameters<NativeLocator["blur"]>) {
		return this.native.blur(...args);
	}
	boundingBox(...args: Parameters<NativeLocator["boundingBox"]>) {
		return this.native.boundingBox(...args);
	}
	check(...args: Parameters<NativeLocator["check"]>) {
		return this.native.check(...args);
	}
	uncheck(...args: Parameters<NativeLocator["uncheck"]>) {
		return this.native.uncheck(...args);
	}
	selectOption(...args: Parameters<NativeLocator["selectOption"]>) {
		return this.native.selectOption(...args);
	}
	setInputFiles(...args: Parameters<NativeLocator["setInputFiles"]>) {
		return this.native.setInputFiles(...args);
	}
	allTextContents(...args: Parameters<NativeLocator["allTextContents"]>) {
		return this.native.allTextContents(...args);
	}
	textContent(...args: Parameters<NativeLocator["textContent"]>) {
		return this.native.textContent(...args);
	}
	pressSequentially(...args: Parameters<NativeLocator["pressSequentially"]>) {
		return this.native.pressSequentially(...args);
	}
	dblclick(...args: Parameters<NativeLocator["dblclick"]>) {
		return this.native.dblclick(...args);
	}
	clear(...args: Parameters<NativeLocator["clear"]>) {
		return this.native.clear(...args);
	}
}
