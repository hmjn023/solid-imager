import { AsyncLocalStorage } from "node:async_hooks";

type JobEffects = {
	committed: Array<() => void>;
	rejected: Array<() => Promise<void>>;
};
// The HTTP handler and background worker may be built into separate SSR and
// Nitro modules. They must see the same claim scope when using the shared DB.
const slot = Symbol.for("solid-imager.jobEffects");
const host: typeof process & { [slot]?: AsyncLocalStorage<JobEffects> } =
	process;
export const jobEffects = (host[slot] ??= new AsyncLocalStorage<JobEffects>());

/** Emit immediately outside an attempt. An aborted registration discards its notifications. */
export function afterJobCommit(notify: () => void) {
	const scope = jobEffects.getStore();
	if (scope) scope.committed.push(notify);
	else notify();
}

/** Only undo publications when rollback is certain, while still holding the job row. */
export function onJobRejection(undo: () => Promise<void>) {
	jobEffects.getStore()?.rejected.push(undo);
}
