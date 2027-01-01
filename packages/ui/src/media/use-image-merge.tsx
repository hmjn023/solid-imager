import type { SafeMediaSource } from "@solid-imager/core/sources";
import type { Media } from "@solid-imager/core/media";
import { createMemo, createSignal, lazy, Loading, Show } from "solid-js";
import type { SourceMediaPageActions } from "../hooks/source-media-page.types";
import { t } from "@solid-imager/i18n";
import { exceedsInputLimit } from "./image-merge";
import { toast } from "../primitives/toast";

const ImageMergeDialog = lazy(async () => ({
	default: (await import("./image-merge-dialog")).ImageMergeDialog,
}));
export type MergeOperations = Pick<
	SourceMediaPageActions,
	"uploadMedia" | "searchMedia"
>;

export function useImageMerge(options: {
	media: () => Media[];
	selected: () => ReadonlySet<string> | undefined;
	listSources: () => Promise<SafeMediaSource[]>;
	operations: MergeOperations;
	onSaved: (sourceId: string) => void;
	onOpen?: (media: Media) => void;
}) {
	const [draft, setDraft] = createSignal<Media[]>();
	const selection = createMemo(() => {
		const ids = options.selected();
		if (!ids || ids.size < 2) return;
		const byId = new Map(options.media().map((item) => [item.id, item]));
		const result: Media[] = [];
		for (const id of ids) {
			const media = byId.get(id);
			if (media?.mediaType !== "image") return;
			result.push(media);
		}
		return result;
	});
	const start = () => {
		const items = selection();
		if (!items) return;
		if (exceedsInputLimit(items)) {
			toast.error(t("merge.large"));
			return;
		}
		setDraft(items);
	};
	const openSaved = async (sourceId: string, filePath: string) => {
		try {
			const { media } = await options.operations.searchMedia(sourceId, {
				order: "desc",
				offset: 0,
				limit: 1,
				condition: {
					type: "group",
					operator: "and",
					children: [
						{
							type: "criterion",
							target: "filePath",
							operator: "equals",
							value: filePath,
						},
					],
				},
			});
			if (!media[0]) throw new Error(t("merge.openFailed"));
			options.onOpen?.(media[0]);
		} catch {
			toast.error(t("merge.openFailed"));
		}
	};
	const save = async (sourceId: string, file: File) => {
		const result = await options.operations.uploadMedia(sourceId, file, {
			filename: file.name,
			description: "",
			overwrite: false,
			autoIncrement: false,
		});
		if (!result.success) throw new Error(t("merge.failed"));
		setDraft(undefined);
		options.onSaved(sourceId);
		toast.success(t("merge.saved"), {
			action: options.onOpen
				? {
						label: t("merge.open"),
						onClick: () => void openSaved(sourceId, result.filePath),
					}
				: undefined,
		});
	};
	return {
		action: () => (selection() ? start : undefined),
		dialog: () => (
			<Show when={draft()} keyed>
				{(images) => (
					<Loading>
						<ImageMergeDialog
							images={images}
							available={options.media()}
							listSources={options.listSources}
							onSave={save}
							onClose={() => setDraft(undefined)}
						/>
					</Loading>
				)}
			</Show>
		),
	};
}
