import Bot from "@lucide/solid/icons/bot";
import BriefcaseBusiness from "@lucide/solid/icons/briefcase-business";
import CircleCheck from "@lucide/solid/icons/circle-check";
import DownloadCloud from "@lucide/solid/icons/cloud-download";
import HardDrive from "@lucide/solid/icons/hard-drive";
import Image from "@lucide/solid/icons/image";
import Logs from "@lucide/solid/icons/logs";
import type { JSX } from "@solidjs/web";
import { createSignal, createStore, For, Show } from "solid-js";
import { Button } from "../../primitives/button";
import { Input } from "../../primitives/input";
import { Label } from "../../primitives/label";
import {
	Switch,
	SwitchControl,
	SwitchLabel,
	SwitchThumb,
} from "../../primitives/switch";
import type { SettingsCategory, SettingsDraft } from "./mock-data";
import { INITIAL_SETTINGS_DRAFT } from "./mock-data";

export const SETTINGS_CATEGORIES: Array<{
	description: string;
	label: string;
	value: SettingsCategory;
}> = [
	{
		description: "並列数と自動処理",
		label: "Jobs",
		value: "jobs",
	},
	{
		description: "推論サービス接続",
		label: "AI",
		value: "ai",
	},
	{
		description: "取得速度と制限",
		label: "Downloads",
		value: "downloads",
	},
	{
		description: "サムネイルと保存先",
		label: "Storage",
		value: "storage",
	},
	{
		description: "形式とメタデータ",
		label: "Media",
		value: "media",
	},
	{
		description: "出力レベル",
		label: "Logging",
		value: "logging",
	},
];

export function SettingsCategoryIcon(props: { category: SettingsCategory }) {
	switch (props.category) {
		case "jobs":
			return <BriefcaseBusiness aria-hidden="true" size={16} />;
		case "ai":
			return <Bot aria-hidden="true" size={16} />;
		case "downloads":
			return <DownloadCloud aria-hidden="true" size={16} />;
		case "storage":
			return <HardDrive aria-hidden="true" size={16} />;
		case "media":
			return <Image aria-hidden="true" size={16} />;
		case "logging":
			return <Logs aria-hidden="true" size={16} />;
	}
}

export function SettingsInput(props: {
	description?: string;
	id: string;
	label: string;
	onInput: (value: string) => void;
	placeholder?: string;
	type?: "number" | "text" | "url";
	value: string;
}) {
	const descriptionId = () => `${props.id}-description`;
	return (
		<div class="space-y-1.5">
			<Label class="text-foreground text-sm" for={props.id}>
				{props.label}
			</Label>
			<Input
				aria-describedby={props.description ? descriptionId() : undefined}
				class="min-h-12 border-border bg-white text-base shadow-none focus-visible:ring-ring sm:min-h-9 sm:text-sm"
				id={props.id}
				name={props.id}
				onInput={(event) => props.onInput(event.currentTarget.value)}
				placeholder={props.placeholder}
				type={props.type ?? "text"}
				value={props.value}
			/>
			<Show when={props.description}>
				<p
					class="text-muted-foreground text-xs leading-5 sm:leading-4"
					id={descriptionId()}
				>
					{props.description}
				</p>
			</Show>
		</div>
	);
}

export function SettingsToggle(props: {
	checked: boolean;
	description: string;
	label: string;
	onChange: (checked: boolean) => void;
}) {
	return (
		<Switch
			checked={props.checked}
			class="flex min-h-14 items-center justify-between gap-3 sm:min-h-10"
			onChange={props.onChange}
		>
			<div class="min-w-0">
				<SwitchLabel class="text-foreground text-sm">{props.label}</SwitchLabel>
				<p class="mt-1 text-muted-foreground text-xs leading-5 sm:mt-0.5 sm:leading-4">
					{props.description}
				</p>
			</div>
			<SwitchControl class="data-[checked]:bg-primary">
				<SwitchThumb />
			</SwitchControl>
		</Switch>
	);
}

export function SettingsSection(props: {
	children: JSX.Element;
	description: string;
	title: string;
}) {
	return (
		<fieldset class="rounded-md border border-border bg-white p-4 sm:px-4 sm:py-3">
			<legend class="px-1 font-semibold text-foreground text-sm">
				{props.title}
			</legend>
			<p class="mb-4 text-muted-foreground text-xs leading-5 sm:mb-3 sm:leading-4">
				{props.description}
			</p>
			<div class="space-y-4 sm:space-y-3">{props.children}</div>
		</fieldset>
	);
}

export function SettingsScreen() {
	const [category, setCategory] = createSignal<SettingsCategory>("jobs");
	const [dirty, setDirty] = createSignal(false);
	const [saved, setSaved] = createSignal(false);
	const [autoTagging, setAutoTagging] = createSignal(true);
	const [autoVectors, setAutoVectors] = createSignal(false);
	const [rateLimit, setRateLimit] = createSignal(true);
	const [settingsDraft, setSettingsDraft] = createStore<SettingsDraft>({
		...INITIAL_SETTINGS_DRAFT,
	});
	const markDirty = () => {
		setDirty(true);
		setSaved(false);
	};
	const changeToggle = (setter: (value: boolean) => void, value: boolean) => {
		setter(value);
		markDirty();
	};
	const changeSetting = (key: keyof SettingsDraft, value: string) => {
		setSettingsDraft((draft) => {
			draft[key] = value;
		});
		markDirty();
	};
	const discardChanges = () => {
		setSettingsDraft(() => ({ ...INITIAL_SETTINGS_DRAFT }));
		setAutoTagging(true);
		setAutoVectors(false);
		setRateLimit(true);
		setDirty(false);
		setSaved(false);
	};
	const activeCategory = () =>
		SETTINGS_CATEGORIES.find((item) => item.value === category()) ??
		SETTINGS_CATEGORIES[0];

	return (
		<section class="flex min-h-0 min-w-0 flex-col bg-background">
			<header class="border-border border-b bg-background px-5 py-4 sm:px-6">
				<div class="flex items-start justify-between gap-4">
					<div>
						<p class="font-medium text-primary text-xs">Workspace</p>
						<h1 class="mt-1 font-semibold text-foreground text-xl">Settings</h1>
						<p class="mt-1 text-muted-foreground text-sm">
							アプリケーション全体の動作と接続先を管理します。
						</p>
					</div>
					<Show when={saved()}>
						<output class="flex items-center gap-1.5 text-primary text-xs">
							<CircleCheck aria-hidden="true" size={15} />
							Saved
						</output>
					</Show>
				</div>
			</header>

			<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-stable">
				<div class="sticky top-0 z-10 border-border border-b bg-background/95 px-4 py-2 backdrop-blur lg:hidden">
					<nav
						aria-label="設定カテゴリ"
						class="flex gap-1 overflow-x-auto overscroll-x-contain"
					>
						<For each={SETTINGS_CATEGORIES}>
							{(item) => (
								<Button
									aria-current={category() === item.value ? "page" : undefined}
									class={`h-12 shrink-0 px-3 text-xs sm:h-9 ${
										category() === item.value
											? "bg-muted text-primary"
											: "text-muted-foreground"
									}`}
									onClick={() => setCategory(item.value)}
									size="sm"
									variant="ghost"
								>
									{item.label}
								</Button>
							)}
						</For>
					</nav>
				</div>

				<div class="grid w-full gap-6 px-4 py-5 lg:grid-cols-settings-sidebar lg:gap-8 lg:px-6 lg:py-5 xl:px-8">
					<nav aria-label="設定カテゴリ" class="hidden lg:block">
						<div class="sticky top-5 space-y-0.5">
							<For each={SETTINGS_CATEGORIES}>
								{(item) => (
									<button
										aria-current={
											category() === item.value ? "page" : undefined
										}
										class={`flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring ${
											category() === item.value
												? "bg-muted text-primary"
												: "text-muted-foreground hover:bg-muted"
										}`}
										onClick={() => setCategory(item.value)}
										type="button"
									>
										<span class="shrink-0">
											<SettingsCategoryIcon category={item.value} />
										</span>
										<span class="min-w-0">
											<strong class="block font-medium text-sm">
												{item.label}
											</strong>
											<span class="block truncate text-muted-foreground text-label-sm">
												{item.description}
											</span>
										</span>
									</button>
								)}
							</For>
						</div>
					</nav>

					<form
						class="min-w-0 space-y-3 pb-16"
						onSubmit={(event) => {
							event.preventDefault();
							setDirty(false);
							setSaved(true);
						}}
					>
						<div>
							<h2 class="font-semibold text-foreground text-lg">
								{activeCategory().label}
							</h2>
							<p class="mt-0.5 text-muted-foreground text-xs">
								{activeCategory().description}
							</p>
						</div>

						<Show when={category() === "jobs"}>
							<SettingsSection
								description="通常処理とAI処理の同時実行数を個別に制御します。"
								title="Concurrency"
							>
								<div class="grid gap-4 sm:grid-cols-2 sm:gap-3">
									<SettingsInput
										description="ダウンロード、同期などの同時実行数"
										id="settings-job-concurrency"
										label="General jobs"
										onInput={(value) =>
											changeSetting("generalConcurrency", value)
										}
										type="number"
										value={settingsDraft.generalConcurrency}
									/>
									<SettingsInput
										description="タグ抽出、ベクトル生成の同時実行数"
										id="settings-ai-concurrency"
										label="AI jobs"
										onInput={(value) => changeSetting("aiConcurrency", value)}
										type="number"
										value={settingsDraft.aiConcurrency}
									/>
								</div>
							</SettingsSection>
							<SettingsSection
								description="メディア追加時に自動で投入するジョブを選びます。"
								title="Automatic processing"
							>
								<div class="divide-y divide-border">
									<SettingsToggle
										checked={autoTagging()}
										description="新しい画像へAIタグを自動付与します。"
										label="Auto tagging"
										onChange={(value) => changeToggle(setAutoTagging, value)}
									/>
									<SettingsToggle
										checked={autoVectors()}
										description="類似検索用CCIPベクトルを自動生成します。"
										label="Auto vector extraction"
										onChange={(value) => changeToggle(setAutoVectors, value)}
									/>
								</div>
							</SettingsSection>
						</Show>

						<Show when={category() === "ai"}>
							<SettingsSection
								description="空欄の場合はローカルAIサービスを使用します。"
								title="AI service"
							>
								<SettingsInput
									description="solid-imager oRPCエンドポイント"
									id="settings-ai-url"
									label="Remote server URL"
									onInput={(value) => changeSetting("aiUrl", value)}
									placeholder="http://power-machine:3000"
									type="url"
									value={settingsDraft.aiUrl}
								/>
								<SettingsInput
									description="応答がない場合に失敗と判定する時間"
									id="settings-ai-timeout"
									label="Timeout (ms)"
									onInput={(value) => changeSetting("aiTimeout", value)}
									type="number"
									value={settingsDraft.aiTimeout}
								/>
								<div class="flex items-center justify-between rounded-md bg-muted px-3 py-2 text-xs">
									<span class="text-muted-foreground">Connection status</span>
									<span class="flex items-center gap-1.5 font-medium text-primary">
										<span class="size-1.5 rounded-full bg-current" />
										Connected · 18 ms
									</span>
								</div>
							</SettingsSection>
						</Show>

						<Show when={category() === "downloads"}>
							<SettingsSection
								description="外部サイトへのリクエスト頻度を制御します。"
								title="Rate limiting"
							>
								<SettingsToggle
									checked={rateLimit()}
									description="連続取得時にリクエスト間隔を適用します。"
									label="Enable rate limit"
									onChange={(value) => changeToggle(setRateLimit, value)}
								/>
								<SettingsInput
									description="0〜60,000ms"
									id="settings-request-interval"
									label="Request interval (ms)"
									onInput={(value) => changeSetting("requestInterval", value)}
									type="number"
									value={settingsDraft.requestInterval}
								/>
							</SettingsSection>
						</Show>

						<Show when={category() === "storage"}>
							<SettingsSection
								description="一覧表示用サムネイルの保存場所と生成品質です。"
								title="Thumbnails"
							>
								<SettingsInput
									id="settings-thumbnail-directory"
									label="Thumbnail directory"
									onInput={(value) =>
										changeSetting("thumbnailDirectory", value)
									}
									value={settingsDraft.thumbnailDirectory}
								/>
								<div class="grid gap-4 sm:grid-cols-2 sm:gap-3">
									<SettingsInput
										id="settings-thumbnail-size"
										label="Size (px)"
										onInput={(value) => changeSetting("thumbnailSize", value)}
										type="number"
										value={settingsDraft.thumbnailSize}
									/>
									<SettingsInput
										id="settings-thumbnail-quality"
										label="Quality (1–100)"
										onInput={(value) =>
											changeSetting("thumbnailQuality", value)
										}
										type="number"
										value={settingsDraft.thumbnailQuality}
									/>
								</div>
							</SettingsSection>
						</Show>

						<Show when={category() === "media"}>
							<SettingsSection
								description="カンマ区切りで読み込み対象の拡張子を指定します。"
								title="Supported extensions"
							>
								<SettingsInput
									id="settings-image-extensions"
									label="Images"
									onInput={(value) => changeSetting("imageExtensions", value)}
									value={settingsDraft.imageExtensions}
								/>
								<SettingsInput
									id="settings-video-extensions"
									label="Videos"
									onInput={(value) => changeSetting("videoExtensions", value)}
									value={settingsDraft.videoExtensions}
								/>
							</SettingsSection>
						</Show>

						<Show when={category() === "logging"}>
							<SettingsSection
								description="通常運用ではInfoを推奨します。"
								title="Log output"
							>
								<div class="space-y-1.5">
									<Label for="settings-log-level">Log level</Label>
									<select
										class="flex min-h-12 w-full rounded-md border border-border bg-white px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:text-sm"
										id="settings-log-level"
										name="settings-log-level"
										onInput={(event) =>
											changeSetting("logLevel", event.currentTarget.value)
										}
										value={settingsDraft.logLevel}
									>
										<option>Trace</option>
										<option>Debug</option>
										<option>Info</option>
										<option>Warn</option>
										<option>Error</option>
									</select>
								</div>
							</SettingsSection>
						</Show>

						<Show when={dirty()}>
							<div class="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-white/95 p-3 shadow-lg backdrop-blur">
								<p class="text-muted-foreground text-xs">
									未保存の変更があります
								</p>
								<div class="flex gap-2">
									<Button
										class="h-9"
										onClick={discardChanges}
										size="sm"
										type="button"
										variant="ghost"
									>
										Discard
									</Button>
									<Button class="h-9" size="sm" type="submit">
										Save changes
									</Button>
								</div>
							</div>
						</Show>
					</form>
				</div>
			</div>
		</section>
	);
}
