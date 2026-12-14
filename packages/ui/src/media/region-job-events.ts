import type { JobEvent } from "@solid-imager/core/events";
import type { JobDto } from "@solid-imager/core/jobs";

type JobReader = {
	get: (input: { id: string }) => Promise<Pick<JobDto, "status">>;
};
const pending = new Map<string, { mediaId: string; reader: JobReader }>();
const listeners = new Set<(mediaId: string) => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;

// The app-wide job stream outlives the dialog that submitted the work.
export function watchRegionTags(listener: (mediaId: string) => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
		if (!listeners.size) {
			clearTimeout(timer);
			timer = undefined;
			pending.clear();
		}
	};
}
export function trackRegionTags(
	mediaId: string,
	ids: string[],
	reader: JobReader,
) {
	if (!listeners.size) return;
	for (const id of ids) pending.set(id, { mediaId, reader });
	scheduleCheck();
}
function finish(id: string) {
	const entry = pending.get(id);
	if (!entry) return;
	pending.delete(id);
	if (!pending.size) {
		clearTimeout(timer);
		timer = undefined;
	}
	for (const listener of listeners) listener(entry.mediaId);
}
export function handleRegionJobEvent(event: JobEvent) {
	if (
		event.data.jobId &&
		["job-completed", "job-failed", "job-cancelled"].includes(event.event)
	)
		finish(event.data.jobId);
}
// Recover missed events, including jobs completed before the queue response.
function scheduleCheck() {
	if (!pending.size || timer !== undefined || running) return;
	timer = setTimeout(() => void checkPending(), 5000);
}
async function checkPending() {
	timer = undefined;
	running = true;
	try {
		for (const [id, entry] of pending) {
			try {
				const { status } = await entry.reader.get({ id });
				if (status !== "pending" && status !== "in_progress") finish(id);
			} catch (error) {
				if (
					error instanceof Error &&
					"code" in error &&
					error.code === "NOT_FOUND"
				)
					finish(id);
			}
		}
	} finally {
		running = false;
		scheduleCheck();
	}
}
