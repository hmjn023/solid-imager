import type { PixivCard } from "@solid-imager/core/external-viewer";
import { t } from "@solid-imager/i18n";
import { Show } from "solid-js";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "../primitives/alert-dialog";
import { EmptyState } from "../primitives/async-state";
import { Button } from "../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
	useDialogContext,
} from "../primitives/dialog";
import {
	ViewerResultsGrid,
	type ViewerGridItemDescription,
} from "./results-grid";

export type PixivViewingHistoryProps = {
	posts: PixivCard[];
	describePost: (post: PixivCard) => ViewerGridItemDescription;
	postHref: (id: number) => string;
	onOpenPost: (id: number) => void;
	onClear: () => void;
};

export function PixivViewingHistoryDialog(
	props: PixivViewingHistoryProps & {
		ready: boolean;
	},
) {
	return (
		<Dialog>
			<DialogTrigger
				as={Button}
				size="sm"
				class="min-h-11 md:h-9 md:min-h-9"
				variant="outline"
				disabled={!props.ready}
			>
				{t("pixivViewingHistory.title")}
			</DialogTrigger>
			<PixivViewingHistoryContent {...props} />
		</Dialog>
	);
}

export function PixivViewingHistoryContent(
	props: PixivViewingHistoryProps & {
		onCloseAutoFocus?: (event: Event) => void;
	},
) {
	const dialog = useDialogContext();
	let title: HTMLElement | undefined;
	return (
		<DialogContent
			class="workspace-theme flex max-w-4xl flex-col gap-3 overflow-hidden"
			animateOnClose={false}
			onCloseAutoFocus={props.onCloseAutoFocus}
		>
			<DialogHeader>
				<DialogTitle
					tabindex="-1"
					ref={(element: HTMLHeadingElement) => {
						title = element;
					}}
				>
					{t("pixivViewingHistory.title")}
				</DialogTitle>
			</DialogHeader>
			<div
				class="min-h-0 overflow-y-auto overscroll-contain scrollbar-stable"
				data-media-scroll="pixiv-history"
			>
				<Show
					when={props.posts.length}
					fallback={<EmptyState title={t("pixivViewingHistory.empty")} />}
				>
					<ViewerResultsGrid
						posts={props.posts}
						describe={props.describePost}
						postHref={props.postHref}
						onOpenPost={(id) => {
							void dialog.close();
							props.onOpenPost(id);
						}}
					/>
				</Show>
			</div>
			<DialogFooter>
				<AlertDialog>
					<AlertDialogTrigger
						as={Button}
						variant="outline"
						disabled={!props.posts.length}
					>
						{t("pixivViewingHistory.clear")}
					</AlertDialogTrigger>
					<AlertDialogContent
						class="workspace-theme"
						onCloseAutoFocus={() => {
							if (!props.posts.length) title?.focus({ preventScroll: true });
						}}
					>
						<AlertDialogHeader>
							<AlertDialogTitle>
								{t("pixivViewingHistory.confirmClear")}
							</AlertDialogTitle>
							<AlertDialogDescription>
								{t("pixivViewingHistory.clearDescription")}
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>{t("actions.cancel")}</AlertDialogCancel>
							<AlertDialogAction variant="destructive" onClick={props.onClear}>
								{t("pixivViewingHistory.clear")}
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>
			</DialogFooter>
		</DialogContent>
	);
}
