import { tagsQueryKeys } from "@solid-imager/ui/query";
import { defaultState } from "@solid-imager/core/search";
import { t } from "@solid-imager/i18n";
import { toast } from "@solid-imager/ui/toast";
import { GenerationPresets } from "../media/generation-presets";
import { downloadCompletedJobArtifact } from "@solid-imager/client";
import {
	createManagerPageActions,
	createManagerScreenBindings,
	useManagerPage,
} from "@solid-imager/ui/manager";
import {
	ManagerScreen,
	type RelationTarget,
	type RelationSelection,
} from "@solid-imager/ui/screens/manager";
import { useQueryClient } from "@tanstack/solid-query";
import { Show, untrack } from "solid-js";
import { RegionReview } from "@solid-imager/ui/screens/region-review";
import { useWorkspaceNavigation } from "~/presentation/workspace-navigation";
import {
	ClientOnly,
	useLoaderData,
	useLocation,
	useNavigate,
	useSearch,
} from "@tanstack/solid-router";
import type { JSX } from "@solidjs/web";
import { useBatchJobEvents } from "~/hooks/use-batch-job-events";
import { orpc } from "~/infrastructure/api-clients/orpc-client";
import {
	allCharactersQueryOptions,
	allIpsQueryOptions,
	allProjectsQueryOptions,
	mediaSourcesQueryOptions,
} from "~/infrastructure/api-clients/queries";

declare module "@tanstack/solid-router" {
	interface HistoryState {
		relationTarget?: RelationSelection;
		returnEntity?: RelationTarget;
	}
}

const managerQueryOptions = {
	tags: () => ({
		queryKey: tagsQueryKeys.management(),
		queryFn: () => orpc.tags.managementList(),
	}),
	projects: allProjectsQueryOptions,
	ips: allIpsQueryOptions,
	characters: allCharactersQueryOptions,
	sources: mediaSourcesQueryOptions,
};

const managerActions = createManagerPageActions(orpc);

export function ManagerPage(): JSX.Element {
	const workspace = useWorkspaceNavigation();
	let returnToReview = untrack(workspace.regionReview);
	return (
		<Show
			when={workspace.regionReview()}
			fallback={
				<ManagerTools
					returnToReview={returnToReview}
					openReview={() => {
						returnToReview = true;
						workspace.setRegionReview(true);
					}}
				/>
			}
		>
			<ClientOnly>
				<ReviewPage close={() => workspace.setRegionReview(false)} />
			</ClientOnly>
		</Show>
	);
}

function ReviewPage(props: { close: () => void }) {
	const search = useSearch({ from: "/manager" });
	const navigate = useNavigate({ from: "/manager" });
	return (
		<RegionReview
			api={orpc.ai}
			location={{
				status: search().reviewStatus ?? "ready",
				page: search().reviewPage ?? 1,
				image: search().reviewImage,
			}}
			navigate={(location, replace) =>
				navigate({
					to: "/manager",
					replace,
					resetScroll: false,
					search: {
						review: true,
						reviewStatus: location.status,
						reviewPage: location.page,
						reviewImage: location.image,
					},
				})
			}
			activeDetection={async () =>
				(await orpc.jobs.activeBatches({})).find(
					(job) => job.type === "region_detection_parent",
				)?.id
			}
			details={(input) => orpc.media.getDetails(input)}
			close={props.close}
		/>
	);
}
function ManagerTools(props: {
	returnToReview: boolean;
	openReview: () => void;
}): JSX.Element {
	const search = useSearch({ from: "/manager" });
	const image = () => {
		const { presetMediaId: mediaId, presetSourceId: sourceId } = search();
		return mediaId && sourceId ? { sourceId, mediaId } : undefined;
	};
	const navigate = useNavigate({ from: "/manager" });
	const location = useLocation();
	const initialActiveBatches = useLoaderData({ from: "/manager" });
	const queryClient = useQueryClient();
	const openJobs = (jobId?: string) => {
		void navigate({ to: "/jobs", search: jobId ? { jobId } : {} });
	};
	const manager = useManagerPage({
		queryClient,
		queryOptions: managerQueryOptions,
		initialActiveBatches,
		actions: managerActions,
		useBatchJobEvents,
		onOpenJobs: openJobs,
	});
	const selectMedia = async (
		relationTarget: RelationSelection,
		viewOnly = false,
	) => {
		if (!viewOnly && !relationTarget.unlink) {
			void navigate({ to: "/search", state: { relationTarget } });
			return;
		}
		const field = {
			characters: "selectedCharacters",
			ips: "selectedIps",
			projects: "selectedProjects",
			tags: "selectedTags",
		} as const;
		try {
			const { id } = await orpc.searchSnapshots.capture({
				state: {
					...defaultState,
					[field[relationTarget.kind]]: [relationTarget.name],
				},
			});
			void navigate({
				to: "/search",
				search: { search: id },
				state: viewOnly ? {} : { relationTarget },
			});
		} catch {
			toast.error(t("relations.loadFailed"));
		}
	};
	const bindings = createManagerScreenBindings({
		client: orpc,
		queryClient,
		openJobs,
		openMedia: (mediaSourceId, mediaId) => {
			void navigate({
				to: "/sources/$mediaSourceId/$mediaId",
				params: { mediaSourceId, mediaId },
			});
		},
		downloadArtifact: (jobId) => downloadCompletedJobArtifact(orpc.jobs, jobId),
	});

	return (
		<ManagerScreen
			returnEntity={location().state.returnEntity}
			onViewMedia={(target) => void selectMedia(target, true)}
			onSelectMedia={(target) => void selectMedia(target)}
			returnToReview={props.returnToReview}
			openReview={props.openReview}
			openPresets={!!image()}
			renderPresets={() => <GenerationPresets image={image()} />}
			manager={manager}
			{...bindings}
		/>
	);
}
