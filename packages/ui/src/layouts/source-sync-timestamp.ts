import { sourceSyncError } from "../shared/source-sync-error";
import type { SafeMediaSource } from "@solid-imager/core/sources";
import { getLocale, t } from "@solid-imager/i18n";

export type SourceSyncState = {
	syncStatus?: SafeMediaSource["syncStatus"];
	lastSyncError?: SafeMediaSource["lastSyncError"];
	lastSyncCompletedAt?: Date | string | null;
};

const syncDateFormatOptions = {
	dateStyle: "short",
	timeStyle: "short",
} as const;
const syncUtcDateFormatOptions = {
	...syncDateFormatOptions,
	timeZone: "UTC",
} as const;
const syncDateFormatters = {
	ja: new Intl.DateTimeFormat("ja", syncDateFormatOptions),
	en: new Intl.DateTimeFormat("en", syncDateFormatOptions),
};
const syncUtcDateFormatters = {
	ja: new Intl.DateTimeFormat("ja", syncUtcDateFormatOptions),
	en: new Intl.DateTimeFormat("en", syncUtcDateFormatOptions),
};
const syncTimeFormatters = {
	ja: new Intl.DateTimeFormat("ja", { timeStyle: "short" }),
	en: new Intl.DateTimeFormat("en", { timeStyle: "short" }),
};
const syncMonthDayTimeFormatters = {
	ja: new Intl.DateTimeFormat("ja", {
		month: "numeric",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	}),
	en: new Intl.DateTimeFormat("en", {
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	}),
};

export const SYNC_MINUTE_MS = 60_000;
const HOUR_MS = 60 * SYNC_MINUTE_MS;

function isSameLocalCalendarDay(a: Date, b: Date): boolean {
	return (
		a.getFullYear() === b.getFullYear() &&
		a.getMonth() === b.getMonth() &&
		a.getDate() === b.getDate()
	);
}

function parseValidDate(value: Date | string): Date | null {
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) {
		return null;
	}
	return date;
}

export function formatCompactSyncTimestamp(
	value: Date | string,
	nowMs: number | null,
): string {
	const date = parseValidDate(value);
	if (!date) {
		return t("sourceList.notSynced");
	}
	const locale = getLocale();
	if (nowMs === null || !Number.isFinite(nowMs)) {
		return syncUtcDateFormatters[locale].format(date);
	}
	const diffMs = nowMs - date.getTime();
	if (diffMs >= 0 && diffMs < SYNC_MINUTE_MS) {
		return t("sourceList.justNow");
	}
	if (diffMs >= SYNC_MINUTE_MS && diffMs < HOUR_MS) {
		return t("sourceList.minutesAgo", {
			value0: String(Math.floor(diffMs / SYNC_MINUTE_MS)),
		});
	}
	const now = new Date(nowMs);
	if (isSameLocalCalendarDay(date, now)) {
		return t("sourceList.todayAt", {
			value0: syncTimeFormatters[locale].format(date),
		});
	}
	const yesterday = new Date(nowMs);
	yesterday.setDate(yesterday.getDate() - 1);
	if (isSameLocalCalendarDay(date, yesterday)) {
		return t("sourceList.yesterdayAt", {
			value0: syncTimeFormatters[locale].format(date),
		});
	}
	if (date.getFullYear() === now.getFullYear()) {
		return syncMonthDayTimeFormatters[locale].format(date);
	}
	return syncDateFormatters[locale].format(date);
}

export function sourceSyncDetail(
	source: SourceSyncState,
	nowMs: number | null,
): { text: string; title?: string } {
	if (source.syncStatus === "syncing") {
		return { text: t("sourceList.syncing") };
	}
	if (source.syncStatus === "error") {
		return {
			text: source.lastSyncError
				? t("useManagerPage.errorValue", {
						value0: String(sourceSyncError(source.lastSyncError)),
					})
				: t("sourceList.syncError"),
			title: sourceSyncError(source.lastSyncError) ?? t("sourceList.syncError"),
		};
	}
	if (source.lastSyncCompletedAt) {
		const date = parseValidDate(source.lastSyncCompletedAt);
		if (!date) {
			return { text: t("sourceList.notSynced") };
		}
		const locale = getLocale();
		if (nowMs === null || !Number.isFinite(nowMs)) {
			const utcDate = syncUtcDateFormatters[locale].format(date);
			return {
				text: t("sourceList.lastSyncValue", { value0: utcDate }),
				title: t("sourceList.lastSyncValue", { value0: utcDate }),
			};
		}
		const fullDate = syncDateFormatters[locale].format(date);
		return {
			text: t("sourceList.lastSyncValue", {
				value0: formatCompactSyncTimestamp(date, nowMs),
			}),
			title: t("sourceList.lastSyncValue", { value0: fullDate }),
		};
	}
	return { text: t("sourceList.notSynced") };
}
