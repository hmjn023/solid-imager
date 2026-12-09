import { t } from "@solid-imager/i18n";
import {
	QueryClient,
	QueryClientProvider,
	useQuery,
} from "@tanstack/solid-query";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { ApiActivityIndicator } from "../primitives/api-activity-indicator";
import { renderComponent } from "./render-component";

test("clears the foreground wait while a cached refresh and a prefetch remain pending", async () => {
	const client = new QueryClient();
	const foreground = Promise.withResolvers<string>();
	const refresh = Promise.withResolvers<string>();
	const prefetch = Promise.withResolvers<string>();
	client.setQueryData(["cached"], "existing data");
	void client
		.query({
			queryKey: ["preload"],
			queryFn: () => prefetch.promise,
		})
		.catch(() => undefined);

	function Queries() {
		useQuery(() => ({
			queryKey: ["foreground"],
			queryFn: () => foreground.promise,
		}));
		useQuery(() => ({
			queryKey: ["cached"],
			queryFn: () => refresh.promise,
		}));
		return <ApiActivityIndicator />;
	}

	const dispose = renderComponent(() => (
		<QueryClientProvider client={client}>
			<Queries />
		</QueryClientProvider>
	));
	try {
		const waiting = page.getByText(
			t("apiActivityIndicator.waitingForTheAPIResponse"),
			{ exact: true },
		);
		await expect.element(waiting).toBeVisible();
		foreground.resolve("foreground data");
		await expect.element(waiting).not.toBeInTheDocument();
		expect(client.isFetching({ queryKey: ["cached"] })).toBe(1);
		expect(client.isFetching({ queryKey: ["preload"] })).toBe(1);
	} finally {
		dispose();
		client.clear();
		refresh.resolve("refreshed data");
		prefetch.resolve("preloaded data");
		foreground.resolve("foreground data");
	}
});
