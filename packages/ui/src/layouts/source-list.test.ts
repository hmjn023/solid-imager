import { configureRequestLocale, t } from "@solid-imager/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	formatCompactSyncTimestamp,
	sourceSyncDetail,
	type SourceSyncState,
} from "./source-sync-timestamp";

function createSyncState(
	overrides: Partial<SourceSyncState> = {},
): SourceSyncState {
	return {
		...overrides,
	};
}

afterEach(() => {
	configureRequestLocale(() => undefined);
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("source-list sync timestamp formatting", () => {
	it("falls back safely without throwing RangeError for invalid dates", () => {
		const invalidValues: (Date | string)[] = [
			new Date("invalid"),
			new Date(Number.NaN),
			"not-a-date",
		];
		for (const locale of ["ja", "en"] as const) {
			configureRequestLocale(() => locale);
			for (const value of invalidValues) {
				expect(() => formatCompactSyncTimestamp(value, null)).not.toThrow();
				expect(formatCompactSyncTimestamp(value, null)).toBe(
					t("sourceList.notSynced"),
				);
				expect(
					formatCompactSyncTimestamp(value, Date.UTC(2026, 5, 1, 12, 0)),
				).toBe(t("sourceList.notSynced"));
				expect(
					sourceSyncDetail(
						createSyncState({ lastSyncCompletedAt: value }),
						Date.UTC(2026, 5, 1, 12, 0),
					),
				).toEqual({ text: t("sourceList.notSynced") });
			}
		}
	});

	it("returns a deterministic UTC timestamp when nowMs is null regardless of system time or local timezone", () => {
		vi.useFakeTimers();
		const completedAt = new Date(Date.UTC(2026, 5, 10, 9, 30));
		for (const locale of ["ja", "en"] as const) {
			configureRequestLocale(() => locale);
			const expectedUtc = new Intl.DateTimeFormat(locale, {
				dateStyle: "short",
				timeStyle: "short",
				timeZone: "UTC",
			}).format(completedAt);
			const expectedLocal = new Intl.DateTimeFormat(locale, {
				dateStyle: "short",
				timeStyle: "short",
			}).format(completedAt);

			vi.setSystemTime(new Date(Date.UTC(2026, 5, 10, 9, 30, 10)));
			const first = sourceSyncDetail(
				createSyncState({ lastSyncCompletedAt: completedAt }),
				null,
			);

			vi.setSystemTime(new Date(Date.UTC(2026, 5, 15, 18, 0)));
			const second = sourceSyncDetail(
				createSyncState({ lastSyncCompletedAt: completedAt }),
				null,
			);

			expect(first).toEqual({
				text: t("sourceList.lastSyncValue", { value0: expectedUtc }),
				title: t("sourceList.lastSyncValue", { value0: expectedUtc }),
			});
			expect(second).toEqual(first);
			expect(formatCompactSyncTimestamp(completedAt, Number.NaN)).toBe(
				expectedUtc,
			);
			if (expectedUtc !== expectedLocal) {
				expect(first.text).not.toContain(expectedLocal);
				expect(first.title).not.toContain(expectedLocal);
			}

			const settled = sourceSyncDetail(
				createSyncState({ lastSyncCompletedAt: completedAt }),
				Date.UTC(2026, 5, 10, 9, 30, 10),
			);
			expect(settled).toEqual({
				text: t("sourceList.lastSyncValue", {
					value0: t("sourceList.justNow"),
				}),
				title: t("sourceList.lastSyncValue", { value0: expectedLocal }),
			});
		}
	});

	it("formats relative timestamps when nowMs is provided", () => {
		configureRequestLocale(() => "ja");
		const now = new Date(2026, 5, 10, 15, 30, 0);
		const nowMs = now.getTime();

		expect(
			formatCompactSyncTimestamp(new Date(2026, 5, 10, 15, 29, 20), nowMs),
		).toBe(t("sourceList.justNow"));

		expect(
			formatCompactSyncTimestamp(new Date(2026, 5, 10, 15, 15, 0), nowMs),
		).toBe(t("sourceList.minutesAgo", { value0: "15" }));

		const earlierToday = new Date(2026, 5, 10, 9, 5, 0);
		const timeFormatter = new Intl.DateTimeFormat("ja", { timeStyle: "short" });
		expect(formatCompactSyncTimestamp(earlierToday, nowMs)).toBe(
			t("sourceList.todayAt", { value0: timeFormatter.format(earlierToday) }),
		);

		const yesterday = new Date(2026, 5, 9, 21, 0, 0);
		expect(formatCompactSyncTimestamp(yesterday, nowMs)).toBe(
			t("sourceList.yesterdayAt", { value0: timeFormatter.format(yesterday) }),
		);

		const earlierThisYear = new Date(2026, 2, 4, 8, 15, 0);
		expect(formatCompactSyncTimestamp(earlierThisYear, nowMs)).toBe(
			new Intl.DateTimeFormat("ja", {
				month: "numeric",
				day: "numeric",
				hour: "2-digit",
				minute: "2-digit",
			}).format(earlierThisYear),
		);

		const previousYear = new Date(2025, 11, 31, 23, 59, 0);
		expect(formatCompactSyncTimestamp(previousYear, nowMs)).toBe(
			new Intl.DateTimeFormat("ja", {
				dateStyle: "short",
				timeStyle: "short",
			}).format(previousYear),
		);
	});

	it("does not emit relative text for future timestamps", () => {
		configureRequestLocale(() => "en");
		const now = new Date(2026, 5, 10, 15, 30, 0);
		const future = new Date(2026, 5, 10, 15, 35, 0);
		const timeFormatter = new Intl.DateTimeFormat("en", { timeStyle: "short" });

		expect(formatCompactSyncTimestamp(future, now.getTime())).toBe(
			t("sourceList.todayAt", { value0: timeFormatter.format(future) }),
		);
	});

	it("handles syncing, error, and unsynced states", () => {
		configureRequestLocale(() => "en");
		expect(
			sourceSyncDetail(createSyncState({ syncStatus: "syncing" }), null),
		).toEqual({ text: t("sourceList.syncing") });
		expect(
			sourceSyncDetail(
				createSyncState({ syncStatus: "error", lastSyncError: "timeout" }),
				null,
			),
		).toEqual({
			text: t("useManagerPage.errorValue", { value0: "timeout" }),
			title: "timeout",
		});
		expect(
			sourceSyncDetail(createSyncState({ syncStatus: "error" }), null),
		).toEqual({
			text: t("sourceList.syncError"),
			title: t("sourceList.syncError"),
		});
		expect(sourceSyncDetail(createSyncState(), null)).toEqual({
			text: t("sourceList.notSynced"),
		});
	});
});
