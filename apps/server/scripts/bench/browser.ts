import { launch, prepare } from "@e2e-dev/core";
import { surfaceOf, web } from "@e2e-dev/web/engine";

export function benchmarkBrowser(url: string) {
	return prepare(
		web({
			app: { url },
			viewport: { width: 1440, height: 900 },
			locale: "ja-JP",
			deviceScaleFactor: 1,
			reducedMotion: "reduce",
		}),
		{ timeout: 12000 },
	);
}

export async function openBenchmark(
	browser: ReturnType<typeof benchmarkBrowser>,
) {
	const context = await launch(browser);
	try {
		const page = context.screen;
		await page.navigate("about:blank");
		const session = surfaceOf(context)?.page();
		if (!session) throw Error("Missing Chromium session");
		const errors: string[] = [];
		session.on<{ type: string; response: { status: number; url: string } }>(
			"Network.responseReceived",
			({ type, response }) => {
				if (type === "Image" && response.status >= 400)
					errors.push(response.url);
			},
		);
		session.on<{ exceptionDetails: { text: string } }>(
			"Runtime.exceptionThrown",
			({ exceptionDetails }) => errors.push(exceptionDetails.text),
		);
		return { context, page, session, errors };
	} catch (error) {
		await context.dispose();
		throw error;
	}
}
