import { createFileRoute, useRouterState } from "@tanstack/solid-router";
import { isServer } from "@solidjs/web";
import { MediaDetailPage } from "~/components/pages/media-detail-page";
import { mediaDetailsQueryOptions } from "~/infrastructure/api-clients/queries";
import type { RouteLoaderContext } from "~/infrastructure/router/route-types";

interface MediaRouteParams {
	mediaId: string;
	mediaSourceId: string;
}

export const Route = createFileRoute("/sources/$mediaSourceId/$mediaId/")({
	loader: async ({ context, params }: RouteLoaderContext<MediaRouteParams>) => {
		const details = context.queryClient
			.query(mediaDetailsQueryOptions(params.mediaSourceId, params.mediaId))
			.catch(() => undefined);
		if (isServer) await details;
	},
	component: MediaRoute,
});

function MediaRoute() {
	const initialParams = Route.useParams();
	const params = useRouterState({
		select: (state) =>
			state.matches.find(
				(match: { routeId: string; params: MediaRouteParams }) =>
					match.routeId === Route.id,
			)?.params,
	});
	const current = () => params() ?? initialParams();
	return (
		<MediaDetailPage
			mediaId={() => current().mediaId}
			mediaSourceId={() => current().mediaSourceId}
		/>
	);
}
