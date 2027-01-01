import { setTimeout as delay } from "node:timers/promises";

export async function waitUntil<T>(
	check: () => Promise<T>,
	timeout: number,
	message: string,
	interval = 150,
) {
	const end = Date.now() + timeout;
	while (true) {
		const result = await check();
		if (result) return result;
		if (Date.now() >= end) throw Error(message);
		await delay(interval);
	}
}
