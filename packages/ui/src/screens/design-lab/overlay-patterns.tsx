import Ban from "@lucide/solid/icons/ban";
import ChevronDown from "@lucide/solid/icons/chevron-down";
import CircleAlert from "@lucide/solid/icons/triangle-exclamation-point";
import CircleCheck from "@lucide/solid/icons/circle-check";
import Clock3 from "@lucide/solid/icons/clock-3";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "../../primitives/alert-dialog";
import { Badge } from "../../primitives/badge";
import { Button } from "../../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "../../primitives/dialog";
import { Input } from "../../primitives/input";
import { Label } from "../../primitives/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "../../primitives/popover";
import { toast } from "../../primitives/toast";
import type { DrawerDraft } from "./mock-data";
import { DRAWER_FIELDS, EMPTY_DRAWER_DRAFT } from "./mock-data";
import { PatternCard } from "./patterns-preview";

export function OverlayPatternsScreen(props: { onOpenJobs: () => void }) {
	const [modalOpen, setModalOpen] = createSignal(false);
	const [modalTags, setModalTags] = createSignal("");
	const [drawerOpen, setDrawerOpen] = createSignal(false);
	const [discardTarget, setDiscardTarget] = createSignal<"modal" | "drawer">();
	const [drawerDraft, setDrawerDraft] = createSignal<DrawerDraft>({
		...EMPTY_DRAWER_DRAFT,
	});
	const isDrawerDirty = createMemo(() =>
		Object.values(drawerDraft()).some((value) => value.length > 0),
	);
	const isModalDirty = createMemo(() => modalTags().length > 0);

	function closeModal() {
		setDiscardTarget();
		setModalOpen(false);
		setModalTags("");
	}

	function requestModalClose() {
		if (isModalDirty()) {
			setDiscardTarget("modal");
			return false;
		}
		closeModal();
		return true;
	}

	function resetDrawerDraft() {
		setDrawerDraft({ ...EMPTY_DRAWER_DRAFT });
	}

	function closeDrawer() {
		setDiscardTarget();
		setDrawerOpen(false);
		resetDrawerDraft();
	}

	function requestDrawerClose() {
		if (isDrawerDirty()) {
			setDiscardTarget("drawer");
			return false;
		}
		closeDrawer();
		return true;
	}

	function updateDrawerDraft(key: keyof DrawerDraft, value: string) {
		setDrawerDraft((current) => ({ ...current, [key]: value }));
	}

	function discardPendingChanges() {
		if (discardTarget() === "modal") {
			closeModal();
			return;
		}
		closeDrawer();
	}

	function showSuccessToast() {
		toast.success("4件のメディアを取り込みました", {
			description: "Local assets に追加されています。",
			duration: 4000,
		});
	}

	function showJobToast() {
		toast.info("エクスポートをJobsへ追加しました", {
			action: {
				label: "Jobsを見る",
				onClick: props.onOpenJobs,
			},
			description: "処理中もライブラリで作業を続けられます。",
			duration: 7000,
		});
	}

	function showWarningToast() {
		toast.warning("Inboxとの接続が不安定です", {
			action: {
				label: "再接続",
				onClick: () =>
					toast.success("Inboxへ再接続しました", {
						description: "保留中の4件を同期しています。",
					}),
			},
			description: "新しい投稿の反映が遅れる可能性があります。",
			duration: 8000,
		});
	}

	function showErrorToast() {
		toast.error("タグ抽出を開始できませんでした", {
			action: {
				label: "再試行",
				onClick: () =>
					toast.info("タグ抽出をJobsへ追加しました", {
						description: "完了後にメディアへ自動反映します。",
					}),
			},
			description: "AIサービスへの接続を確認してください。",
			duration: 9000,
			important: true,
		});
	}

	return (
		<section class="flex min-h-0 min-w-0 flex-col bg-background">
			<header class="border-border border-b bg-background px-6 py-5">
				<p class="mb-1 font-medium text-primary text-xs">
					Design lab / Overlays
				</p>
				<h1 class="font-semibold text-foreground text-xl">
					重なって表示するUI
				</h1>
				<p class="mt-2 max-w-2xl text-muted-foreground text-sm leading-6">
					操作の重さと編集量で使い分けます。同じ用途を複数の形式で実装しません。
				</p>
			</header>

			<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6 scrollbar-stable">
				<div class="grid gap-4 lg:grid-cols-3">
					<PatternCard
						description="並び順や表示密度など、その場で完了する軽い設定。背面の内容は操作可能なままです。"
						label="LIGHT / NON-MODAL"
						title="Popover"
					>
						<Popover placement="bottom-start">
							<PopoverTrigger
								as={Button}
								class="w-full border-border bg-white shadow-none"
								variant="outline"
							>
								表示設定を開く
								<ChevronDown aria-hidden="true" size={14} />
							</PopoverTrigger>
							<PopoverContent class="w-72 border-border bg-background shadow-xl">
								<h3 class="font-semibold text-foreground text-sm">表示設定</h3>
								<p class="mt-1 text-muted-foreground text-xs">
									変更はすぐ一覧へ反映します。
								</p>
								<div class="mt-4 space-y-2">
									<Button
										class="w-full justify-between"
										size="sm"
										variant="ghost"
									>
										サムネイルを大きく
										<span class="text-primary">選択中</span>
									</Button>
									<Button
										class="w-full justify-between"
										size="sm"
										variant="ghost"
									>
										ファイル名を表示
										<span class="text-muted-foreground">オフ</span>
									</Button>
								</div>
							</PopoverContent>
						</Popover>
					</PatternCard>

					<PatternCard
						description="削除確認や一括変更など、回答するまで背面を触らせない短い作業。内容は一画面以内に収めます。"
						label="FOCUSED / MODAL"
						title="Modal"
					>
						<Dialog
							onOpenChange={(open, details) => {
								if (open) {
									setModalOpen(true);
								} else if (!requestModalClose()) {
									details.cancel();
								}
							}}
							open={modalOpen()}
						>
							<DialogTrigger as={Button} class="w-full hover:bg-primary">
								一括編集を開く
							</DialogTrigger>
							<DialogContent class="border-border bg-background motion-reduce:animate-none">
								<DialogHeader>
									<DialogTitle>選択した12件を一括編集</DialogTitle>
									<DialogDescription>
										入力したタグを、選択中のすべてのメディアへ追加します。
									</DialogDescription>
								</DialogHeader>
								<div class="space-y-2 py-2">
									<Label for="pattern-bulk-tags">追加するタグ</Label>
									<Input
										id="pattern-bulk-tags"
										onInput={(event) => setModalTags(event.currentTarget.value)}
										placeholder="タグを入力…"
										value={modalTags()}
									/>
								</div>
								<DialogFooter>
									<Button onClick={requestModalClose} variant="outline">
										キャンセル
									</Button>
									<Button
										class="bg-primary hover:bg-primary"
										onClick={closeModal}
									>
										12件に適用
									</Button>
								</DialogFooter>
							</DialogContent>
						</Dialog>
					</PatternCard>

					<PatternCard
						description="メディア情報や関連付けなど、一覧を見ながら続けたい長めの編集。内部だけが縦スクロールします。"
						label="CONTEXTUAL / MODAL"
						title="Drawer"
					>
						<Dialog
							onOpenChange={(open, details) => {
								if (open) {
									setDrawerOpen(true);
								} else if (!requestDrawerClose()) {
									details.cancel();
								}
							}}
							open={drawerOpen()}
						>
							<DialogTrigger
								as={Button}
								class="w-full border-border bg-white shadow-none"
								variant="outline"
							>
								詳細編集を開く
							</DialogTrigger>
							<DialogContent class="gap-0 bg-background p-0" placement="right">
								<DialogHeader class="border-border border-b px-5 py-4 pr-12">
									<div class="flex items-center gap-2">
										<DialogTitle class="text-base">
											メディア情報を編集
										</DialogTitle>
										<Show when={isDrawerDirty()}>
											<Badge
												class="border-warning-foreground bg-muted text-warning-foreground"
												variant="outline"
											>
												未保存
											</Badge>
										</Show>
									</div>
									<DialogDescription>
										一覧の選択状態を保ったまま編集します。
									</DialogDescription>
								</DialogHeader>
								<div class="min-h-0 overflow-y-auto overscroll-contain px-5 py-5">
									<div class="space-y-5">
										<div class="space-y-2">
											<Label for="pattern-description">Description</Label>
											<textarea
												class="min-h-28 w-full resize-y rounded-md border border-border bg-white px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
												id="pattern-description"
												onInput={(event) =>
													updateDrawerDraft(
														"description",
														event.currentTarget.value,
													)
												}
												placeholder="説明を入力…"
												value={drawerDraft().description}
											/>
										</div>
										<For each={DRAWER_FIELDS}>
											{(field) => (
												<div class="space-y-2 border-border border-t pt-5">
													<Label for={`pattern-${field.key}`}>
														{field.label}
													</Label>
													<Input
														id={`pattern-${field.key}`}
														onInput={(event) =>
															updateDrawerDraft(
																field.key,
																event.currentTarget.value,
															)
														}
														placeholder={`${field.label}を検索…`}
														value={drawerDraft()[field.key]}
													/>
												</div>
											)}
										</For>
									</div>
								</div>
								<DialogFooter class="border-border border-t px-5 py-4">
									<Button onClick={requestDrawerClose} variant="outline">
										キャンセル
									</Button>
									<Button
										class="bg-primary hover:bg-primary"
										onClick={closeDrawer}
									>
										変更を保存
									</Button>
								</DialogFooter>
							</DialogContent>
						</Dialog>
						<AlertDialog
							onOpenChange={(open) => {
								if (!open) setDiscardTarget();
							}}
							open={discardTarget() !== undefined}
						>
							<AlertDialogContent class="border-border bg-background">
								<AlertDialogHeader>
									<AlertDialogTitle>変更を破棄しますか？</AlertDialogTitle>
									<AlertDialogDescription>
										入力した内容は保存されていません。この操作は取り消せません。
									</AlertDialogDescription>
								</AlertDialogHeader>
								<AlertDialogFooter>
									<AlertDialogCancel aria-label="編集を続ける">
										編集を続ける
									</AlertDialogCancel>
									<AlertDialogAction
										aria-label="変更を破棄"
										class="bg-destructive text-white hover:bg-destructive"
										onClick={discardPendingChanges}
									>
										変更を破棄
									</AlertDialogAction>
								</AlertDialogFooter>
							</AlertDialogContent>
						</AlertDialog>
					</PatternCard>
				</div>

				<section class="mt-6 rounded-lg border border-border bg-white">
					<div class="flex flex-wrap items-start justify-between gap-3 border-border border-b px-5 py-4">
						<div>
							<p class="font-medium text-primary text-label-sm tracking-wide">
								STATUS / NON-MODAL
							</p>
							<h2 class="mt-1 font-semibold text-foreground text-sm">Toast</h2>
							<p class="mt-1 max-w-2xl text-muted-foreground text-xs leading-5">
								作業を止めずに結果を知らせます。次の操作が必要な時だけ、短いアクションを1つ添えます。
							</p>
						</div>
						<span class="rounded-full bg-muted px-2.5 py-1 text-muted-foreground text-label-sm">
							右上に最大4件
						</span>
					</div>
					<div class="grid gap-px bg-muted sm:grid-cols-2 xl:grid-cols-4">
						<div class="flex min-w-0 flex-col gap-3 bg-white p-4">
							<div class="flex items-start gap-3">
								<CircleCheck
									aria-hidden="true"
									class="mt-0.5 shrink-0 text-primary"
									size={16}
								/>
								<div>
									<h3 class="font-medium text-foreground text-xs">成功</h3>
									<p class="mt-1 text-muted-foreground text-xs leading-5">
										確認だけでよい結果。4秒で閉じます。
									</p>
								</div>
							</div>
							<Button
								class="mt-auto w-full"
								onClick={showSuccessToast}
								size="sm"
								variant="outline"
							>
								成功を表示
							</Button>
						</div>
						<div class="flex min-w-0 flex-col gap-3 bg-white p-4">
							<div class="flex items-start gap-3">
								<Clock3
									aria-hidden="true"
									class="mt-0.5 shrink-0 text-info-foreground"
									size={16}
								/>
								<div>
									<h3 class="font-medium text-foreground text-xs">Job投入</h3>
									<p class="mt-1 text-muted-foreground text-xs leading-5">
										処理先への導線を1つだけ表示します。
									</p>
								</div>
							</div>
							<Button
								class="mt-auto w-full"
								onClick={showJobToast}
								size="sm"
								variant="outline"
							>
								Job通知を表示
							</Button>
						</div>
						<div class="flex min-w-0 flex-col gap-3 bg-white p-4">
							<div class="flex items-start gap-3">
								<CircleAlert
									aria-hidden="true"
									class="mt-0.5 shrink-0 text-warning-foreground"
									size={16}
								/>
								<div>
									<h3 class="font-medium text-foreground text-xs">警告</h3>
									<p class="mt-1 text-muted-foreground text-xs leading-5">
										継続可能な問題と復旧操作を示します。
									</p>
								</div>
							</div>
							<Button
								class="mt-auto w-full"
								onClick={showWarningToast}
								size="sm"
								variant="outline"
							>
								警告を表示
							</Button>
						</div>
						<div class="flex min-w-0 flex-col gap-3 bg-white p-4">
							<div class="flex items-start gap-3">
								<Ban
									aria-hidden="true"
									class="mt-0.5 shrink-0 text-destructive"
									size={16}
								/>
								<div>
									<h3 class="font-medium text-foreground text-xs">失敗</h3>
									<p class="mt-1 text-muted-foreground text-xs leading-5">
										原因と再試行を示し、少し長く残します。
									</p>
								</div>
							</div>
							<Button
								class="mt-auto w-full"
								onClick={showErrorToast}
								size="sm"
								variant="outline"
							>
								失敗を表示
							</Button>
						</div>
					</div>
				</section>

				<section class="mt-6 rounded-lg border border-border bg-white">
					<div class="border-border border-b px-5 py-4">
						<h2 class="font-semibold text-foreground text-sm">共通の閉じ方</h2>
					</div>
					<dl class="grid gap-px bg-muted sm:grid-cols-3">
						<div class="bg-white p-4">
							<dt class="font-medium text-foreground text-xs">Escape</dt>
							<dd class="mt-1 text-muted-foreground text-xs leading-5">
								未変更なら閉じる・変更済みなら破棄確認
							</dd>
						</div>
						<div class="bg-white p-4">
							<dt class="font-medium text-foreground text-xs">外側クリック</dt>
							<dd class="mt-1 text-muted-foreground text-xs leading-5">
								未変更なら閉じる・変更済みなら破棄確認
							</dd>
						</div>
						<div class="bg-white p-4">
							<dt class="font-medium text-foreground text-xs">フォーカス</dt>
							<dd class="mt-1 text-muted-foreground text-xs leading-5">
								閉じたら起点のボタンへ戻す
							</dd>
						</div>
					</dl>
				</section>
			</div>
		</section>
	);
}
