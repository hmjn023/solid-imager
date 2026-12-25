import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createSignal, flush } from "solid-js";
import { expect, test, vi } from "vitest";
import { RelatedMedia } from "../media/related-media";
import { renderComponent } from "./render-component";

test("only queries recommendations for the image where rapid navigation stops", async ({
	onTestFinished,
}) => {
	const mediaSourceId = crypto.randomUUID();
	const [id, setId] = createSignal(crypto.randomUUID());
	const client = new QueryClient();
	const requested: string[] = [];
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	const dispose = renderComponent(() => (
		<QueryClientProvider client={client}>
			<RelatedMedia
				media={{ id: id(), mediaSourceId, mediaType: "image" }}
				queryOptions={(source, mediaId, seed) => ({
					queryKey: ["related", source, mediaId, seed],
					queryFn: async () => {
						requested.push(mediaId);
						return {
							items: [],
							recommendations: [],
							similarityStatus: "available" as const,
						};
					},
				})}
				renderThumbnail={() => null}
			/>
		</QueryClientProvider>
	));
	onTestFinished(() => {
		dispose();
		client.clear();
		vi.useRealTimers();
	});
	flush();
	await vi.advanceTimersByTimeAsync(60);
	setId(crypto.randomUUID());
	flush();
	await vi.advanceTimersByTimeAsync(60);
	setId(crypto.randomUUID());
	flush();
	expect(requested).toEqual([]);
	await vi.advanceTimersByTimeAsync(300);
	flush();
	expect(requested).toEqual([id()]);
});
