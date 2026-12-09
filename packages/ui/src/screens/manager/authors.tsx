import type { Author, NewAuthor } from "@solid-imager/core/authors";
import { t } from "@solid-imager/i18n";
import { useQuery, useQueryClient } from "@tanstack/solid-query";
import { createMemo, createSignal, Show } from "solid-js";
import { Alert, AlertDescription } from "../../primitives/alert";
import { ErrorState } from "../../primitives/async-state";
import { readQueryData } from "../../shared/query-state";
import { AuthorDetailPanel } from "./authors/author-detail-panel";
import {
	type AuthorConfirmationAction,
	AuthorConfirmationDialog,
} from "./authors/author-dialogs";
import { AuthorMediaSection } from "./authors/author-media-section";
import { AuthorPicker } from "./authors/author-picker";
import { RegisterAuthorSection } from "./authors/register-author-section";
import type { AuthorManagementActions } from "./authors.types";
import { ManagerTableSkeleton } from "./entity-panel";
import { MANAGER_CARD_CLASS, ManagerSectionHeader } from "./section-header";

export function AuthorManagementPanel(props: {
	actions: AuthorManagementActions;
	sources: { id: string; name: string }[];
}) {
	const [sourceId, setSourceId] = createSignal<string | null>(null);
	const [targetId, setTargetId] = createSignal<string | null>(null);
	const [mediaSourceId, setMediaSourceId] = createSignal<string | undefined>();
	const [offset, setOffset] = createSignal(0);
	const [selected, setSelected] = createSignal(new Set<string>());
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal("");
	const [status, setStatus] = createSignal("");
	const [confirmation, setConfirmation] =
		createSignal<AuthorConfirmationAction | null>(null);

	const client = useQueryClient();
	const authorsKey = ["authors", "management"] as const;
	const authors = useQuery(() => ({
		queryKey: authorsKey,
		queryFn: props.actions.list,
	}));
	const authorList = createMemo(() => {
		// Index the committed response without tracking every field of every author.
		const { dataUpdatedAt: _dataUpdatedAt } = authors;
		return client.getQueryData<Author[]>(authorsKey) ?? [];
	});
	const authorsById = createMemo(
		() => new Map(authorList().map((author) => [author.id, author])),
	);
	const source = () => authorsById().get(sourceId() ?? "") ?? null;
	const target = () => authorsById().get(targetId() ?? "") ?? null;
	const media = useQuery(() => ({
		queryKey: ["authors", "media", sourceId(), mediaSourceId(), offset()],
		enabled: Boolean(sourceId()),
		queryFn: () =>
			props.actions.listMedia({
				authorId: sourceId() ?? "",
				mediaSourceId: mediaSourceId(),
				offset: offset(),
				limit: 50,
			}),
	}));

	const resetSelection = () => {
		setSelected(new Set<string>());
		setOffset(0);
		setStatus("");
		setError("");
	};
	const run = async (action: () => Promise<void>) => {
		if (busy()) return;
		setBusy(true);
		setError("");
		setStatus("");
		try {
			await action();
		} catch (failure) {
			setError(
				failure instanceof Error
					? failure.message
					: t("authors.theOperationFailed"),
			);
		} finally {
			setBusy(false);
		}
	};
	const createAuthor = (input: NewAuthor, onSuccess: () => void) =>
		run(async () => {
			const author = await props.actions.create(input);
			await authors.refetch();
			setTargetId(author.id);
			onSuccess();
			setStatus(t("authors.destinationAuthorRegistered"));
		});
	const handleVerificationSaved = async () => {
		await authors.refetch();
		await media.refetch();
		setStatus(t("authors.stableIDVerifiedFutureImportsWillUseItTo"));
	};
	const apply = () =>
		run(async () => {
			const current = source();
			const replacement = target();
			const operation = confirmation();
			if (!current || !operation) return;
			if (operation === "merge") {
				if (!replacement) return;
				const result = await props.actions.merge({
					sourceAuthorId: current.id,
					targetAuthorId: replacement.id,
				});
				setSourceId(replacement.id);
				setTargetId(null);
				setSelected(new Set<string>());
				setOffset(0);
				setStatus(
					t("authors.authorsMergedValueMediaItems", {
						value0: String(result.changedCount),
					}),
				);
			} else {
				const result = await props.actions.correctMedia({
					mediaIds: [...selected()],
					sourceAuthorId: current.id,
					targetAuthorId:
						operation === "remove" ? null : (replacement?.id ?? null),
				});
				setSelected(new Set<string>());
				// Stay on a valid page after removing the final rows on the current page.
				const remaining = Math.max(
					0,
					(readQueryData(media)?.total ?? 0) - result.changedCount,
				);
				setOffset(
					Math.min(offset(), Math.max(0, Math.ceil(remaining / 50) - 1) * 50),
				);
				setStatus(
					t("authors.updatedAuthorsForValueItems", {
						value0: String(result.changedCount),
					}),
				);
			}
			setConfirmation(null);
			await authors.refetch();
			await media.refetch();
		});

	return (
		<div class="space-y-5">
			<ManagerSectionHeader
				description={t(
					"authors.verifyEarlierRegistrationsAgainstTheOriginalPostsDisplayNames",
				)}
				title={t("types.authorsAndExternalAccounts")}
			/>
			<Show when={authors.isError}>
				<ErrorState
					title={t("authors.couldNotLoadAuthors")}
					onRetry={() => void authors.refetch()}
				/>
			</Show>
			<Show when={authors.isPending}>
				<ManagerTableSkeleton label={t("authors.loadingAuthors")} />
			</Show>
			<div class={`grid gap-4 lg:grid-cols-2 ${MANAGER_CARD_CLASS}`}>
				<AuthorPicker
					label={t("authors.authorToCorrect")}
					options={authorList()}
					value={source()}
					disabled={busy()}
					onChange={(author) => {
						setSourceId(author?.id ?? null);
						if (author?.id === targetId()) setTargetId(null);
						resetSelection();
					}}
				/>
				<AuthorPicker
					label={t("authors.correctAuthorDestination")}
					options={authorList().filter((author) => author.id !== sourceId())}
					value={target()}
					disabled={busy()}
					onChange={(author) => setTargetId(author?.id ?? null)}
				/>
			</div>
			<Show when={source()}>
				{(current) => (
					<AuthorDetailPanel
						author={current()}
						actions={props.actions}
						busy={busy()}
						onVerificationSaved={handleVerificationSaved}
						onUpdateName={(nextName) => {
							void run(async () => {
								await props.actions.updateName({
									id: current().id,
									name: nextName,
								});
								await authors.refetch();
								await media.refetch();
								setStatus(t("authors.authorManagementNameUpdated"));
							});
						}}
					/>
				)}
			</Show>
			<RegisterAuthorSection
				busy={busy()}
				onCreate={(input, onSuccess) => void createAuthor(input, onSuccess)}
			/>
			<Show when={sourceId()}>
				<AuthorMediaSection
					actions={props.actions}
					sources={props.sources}
					mediaSourceId={mediaSourceId()}
					mediaPage={readQueryData(media)}
					isPending={media.isPending}
					isError={media.isError}
					isFetching={media.isFetching}
					offset={offset()}
					selected={selected()}
					hasTarget={Boolean(target())}
					busy={busy()}
					onChangeMediaSource={(nextSourceId) => {
						setMediaSourceId(nextSourceId);
						resetSelection();
					}}
					onRetryMedia={() => void media.refetch()}
					onReloadList={() =>
						void run(async () => {
							resetSelection();
							await authors.refetch();
							await media.refetch();
						})
					}
					onSelectPage={(ids) => setSelected(new Set(ids))}
					onClearSelection={() => setSelected(new Set<string>())}
					onToggleItem={(id, checked) =>
						setSelected((previous) => {
							const next = new Set(previous);
							if (checked) next.add(id);
							else next.delete(id);
							return next;
						})
					}
					onPreviousPage={() => {
						setOffset(Math.max(0, offset() - 50));
						setSelected(new Set<string>());
					}}
					onNextPage={() => {
						setOffset(offset() + 50);
						setSelected(new Set<string>());
					}}
					onRequestAction={setConfirmation}
				/>
			</Show>
			<Show when={error()}>
				<Alert variant="destructive">
					<AlertDescription class="break-words">{error()}</AlertDescription>
				</Alert>
			</Show>
			<Show when={status()}>
				<output class="block text-sm">{status()}</output>
			</Show>
			<AuthorConfirmationDialog
				confirmation={confirmation()}
				sourceName={source()?.name}
				targetName={target()?.name}
				selectedCount={selected().size}
				busy={busy()}
				error={error()}
				onClose={() => setConfirmation(null)}
				onConfirm={() => void apply()}
			/>
		</div>
	);
}
