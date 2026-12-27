import {
	desktopBuild,
	desktopRequest,
	useLocalDesktop,
} from "~/infrastructure/desktop";
import { t } from "@solid-imager/i18n";
import { toast } from "@solid-imager/ui/toast";
import { SCALAR_DOCS_PATH } from "@solid-imager/core/http";
import { mediaSourceInfoSchema } from "@solid-imager/core/sources";
import { readQueryData } from "@solid-imager/ui/query";
import { useSourcesPage } from "@solid-imager/ui/sources";
import { AppShell as SharedAppShell } from "@solid-imager/ui/app-shell";
import { useQuery, useQueryClient } from "@tanstack/solid-query";
import { useNavigate } from "@tanstack/solid-router";
import type { ParentProps } from "solid-js";
import type { JSX } from "@solidjs/web";
import { PendingDownloadsIndicator } from "~/components/imports/pending-downloads-indicator";
import { createServerTransport } from "~/hooks/use-media-source-events";
import { mediaSourcesQueryOptions } from "~/infrastructure/api-clients/queries";
import {
	createMediaSource,
	deleteMediaSource,
	syncMediaSources,
	updateMediaSource,
} from "~/infrastructure/api-clients/sources-api";

type AppShellProps = ParentProps<{
	statusIndicator?: JSX.Element;
}>;

/** Server adapter for the shared workspace shell. */
export function AppShell(props: AppShellProps) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const mediaSources = useQuery(mediaSourcesQueryOptions);
	const sourceEventTransport = createServerTransport(() => "*");
	const sourcePage = useSourcesPage({
		actions: {
			createMediaSource: (data: unknown) =>
				createMediaSource(mediaSourceInfoSchema.assert(data)),
			updateMediaSource: (id: string, data: unknown) =>
				updateMediaSource(id, mediaSourceInfoSchema.assert(data)),
			deleteMediaSource,
			syncMediaSources,
		},
		queryClient,
		invalidateQueryKey: mediaSourcesQueryOptions().queryKey,
		get registerEvents() {
			return sourceEventTransport().listen;
		},
		getSourceIds: () =>
			(readQueryData(mediaSources) ?? []).flatMap((source) =>
				source.id ? [source.id] : [],
			),
	});

	const local = useLocalDesktop();
	const addLocalFolder = async () => {
		try {
			const result = await desktopRequest("folder");
			if (result === "cancelled") return;
			if (result === "failed") {
				toast.error(t("useSourcesPage.failedToSaveSource"));
				return;
			}
			if (result === "existing")
				toast.info(t("desktop.sourceAlreadyRegistered"));
			await queryClient.invalidateQueries({
				queryKey: mediaSourcesQueryOptions().queryKey,
			});
		} catch {
			toast.error(t("useSourcesPage.failedToSaveSource"));
		}
	};
	return (
		<SharedAppShell
			serverConnectionsHref={desktopBuild ? "/servers" : undefined}
			lockSourcePath={local()}
			apiDocsHref={SCALAR_DOCS_PATH}
			mediaSources={() => readQueryData(mediaSources) ?? []}
			onNavigate={(to) => void navigate({ to })}
			renderPendingDownloadsIndicator={(compact) => (
				<PendingDownloadsIndicator compact={compact()} />
			)}
			sourcePage={{
				...sourcePage,
				handleAddSource: () =>
					local() ? void addLocalFolder() : sourcePage.handleAddSource(),
			}}
			statusIndicator={props.statusIndicator}
		>
			{props.children}
		</SharedAppShell>
	);
}
