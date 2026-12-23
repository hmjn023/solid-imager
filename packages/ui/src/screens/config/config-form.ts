import Bot from "@lucide/solid/icons/bot";
import BriefcaseBusiness from "@lucide/solid/icons/briefcase-business";
import DownloadCloud from "@lucide/solid/icons/cloud-download";
import HardDrive from "@lucide/solid/icons/hard-drive";
import Image from "@lucide/solid/icons/image";
import Keyboard from "@lucide/solid/icons/keyboard";
import Languages from "@lucide/solid/icons/languages";
import Logs from "@lucide/solid/icons/logs";
import Wrench from "@lucide/solid/icons/wrench";
import { type AppConfig, AppConfigSchema } from "@solid-imager/core/config";
import { t } from "@solid-imager/i18n";
import type * as ark from "@solid-imager/core/validation";
import { createForm } from "../../utils/create-form";

export type AppConfigFormValues = ark.Input<typeof AppConfigSchema>;

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal";

export type LogLevelOption = {
	value: LogLevel;
	label: string;
};

export const CONFIG_SECTION_CLASS =
	"min-w-0 space-y-5 border-b border-border pb-8";

export function parseCommaSeparatedList(raw: string): string[] {
	return raw
		.split(",")
		.map((item) => item.trim())
		.filter(Boolean);
}

export function areStringArraysEqual(
	a: readonly string[],
	b: readonly string[],
): boolean {
	return a.length === b.length && a.every((item, index) => item === b[index]);
}

export function getLogLevelOptions(): LogLevelOption[] {
	return [
		{ value: "trace", label: t("configScreen.trace") },
		{ value: "debug", label: t("configScreen.debug") },
		{ value: "info", label: t("configScreen.info") },
		{ value: "warn", label: t("configScreen.warn") },
		{ value: "error", label: t("configScreen.error") },
		{ value: "fatal", label: t("configScreen.fatal") },
	];
}

export const SETTINGS_CATEGORIES = [
	{
		get description() {
			return t("theme.categoryDescription");
		},
		icon: Languages,
		get label() {
			return t("locale.category");
		},
		value: "interface",
	},
	{
		get description() {
			return t("configScreen.concurrencyAndAutomation");
		},
		icon: BriefcaseBusiness,
		get label() {
			return t("navigation.jobs");
		},
		value: "jobs",
	},
	{
		get description() {
			return t("configScreen.inferenceServiceConnection");
		},
		icon: Bot,
		get label() {
			return t("configScreen.aI");
		},
		value: "ai",
	},
	{
		get description() {
			return t("configScreen.downloadSpeedAndLimits");
		},
		icon: DownloadCloud,
		get label() {
			return t("configScreen.downloads");
		},
		value: "downloads",
	},
	{
		get description() {
			return t("configScreen.thumbnailsAndStorageLocations");
		},
		icon: HardDrive,
		get label() {
			return t("configScreen.storage");
		},
		value: "storage",
	},
	{
		get description() {
			return t("configScreen.formatsAndMetadata");
		},
		icon: Image,
		get label() {
			return t("configScreen.media");
		},
		value: "media",
	},
	{
		get description() {
			return t("configScreen.keyboardControlsForThisDevice");
		},
		icon: Keyboard,
		get label() {
			return t("configScreen.shortcuts");
		},
		value: "shortcuts",
	},
	{
		get description() {
			return t("configScreen.toolAvailability");
		},
		icon: Wrench,
		get label() {
			return t("configScreen.mCP");
		},
		value: "mcp",
	},
	{
		get description() {
			return t("configScreen.logOutputLevel");
		},
		icon: Logs,
		get label() {
			return t("configScreen.logging");
		},
		value: "logging",
	},
] as const;

export type SettingsCategoryValue =
	(typeof SETTINGS_CATEGORIES)[number]["value"];

export function fieldPathToCategory(
	path: string,
): SettingsCategoryValue | null {
	if (path.startsWith("jobs.")) return "jobs";
	if (path.startsWith("ai.")) return "ai";
	if (path.startsWith("downloads.")) return "downloads";
	if (path.startsWith("storage.")) return "storage";
	if (path.startsWith("media.") || path.startsWith("tagDictionary."))
		return "media";
	if (path === "mcp" || path.startsWith("mcp.")) return "mcp";
	if (path.startsWith("logging.")) return "logging";
	return null;
}

export function getInvalidCategories(
	fieldMeta: Record<string, { errors?: readonly unknown[] } | undefined>,
	onChangeError: unknown,
): Set<SettingsCategoryValue> {
	const categories = new Set<SettingsCategoryValue>();
	for (const [path, meta] of Object.entries(fieldMeta)) {
		if (meta?.errors && meta.errors.length > 0) {
			const category = fieldPathToCategory(path);
			if (category) categories.add(category);
		}
	}
	if (onChangeError && typeof onChangeError === "object") {
		for (const [path, issues] of Object.entries(onChangeError)) {
			if (Array.isArray(issues) && issues.length > 0) {
				const category = fieldPathToCategory(path);
				if (category) categories.add(category);
			}
		}
	}
	return categories;
}

export function toFormValues(data: AppConfig): AppConfigFormValues {
	return data;
}

export function changedFields<T extends Record<string, unknown>>(
	before: T,
	after: T,
): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(after).filter(
			([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]),
		),
	);
}

export function parseNumberInput(val: string): number | undefined {
	const n = Number(val);
	return val === "" || Number.isNaN(n) ? undefined : n;
}

export function createConfigForm(options: {
	getDefaultValues: () => AppConfigFormValues;
	onSubmit: (value: AppConfigFormValues) => Promise<void>;
}) {
	return createForm(() => ({
		defaultValues: options.getDefaultValues(),
		validators: {
			onChange: AppConfigSchema,
		},
		onSubmit: async ({ value }) => options.onSubmit(value),
	}));
}

export type ConfigForm = ReturnType<typeof createConfigForm>;
