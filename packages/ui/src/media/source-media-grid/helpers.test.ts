import type { Media } from "@solid-imager/core/media";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	getListRowSubtitle,
	getMediaFileExtension,
	getMediaParentDirectory,
	openMediaDetailInNewTab,
} from "./helpers";

const TEST_MEDIA: Media = {
	id: "11111111-1111-4111-8111-111111111111",
	mediaSourceId: "22222222-2222-4222-8222-222222222222",
	filePath: "/images/example.png",
	fileName: "example.png",
	mediaType: "image",
	width: 1024,
	height: 1024,
	fileSize: 1024,
	description: null,
	createdAt: new Date("2026-01-01T00:00:00.000Z"),
	modifiedAt: new Date("2026-01-01T00:00:00.000Z"),
	indexedAt: new Date("2026-01-01T00:00:00.000Z"),
	status: "active",
};

describe("openMediaDetailInNewTab", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("appends #detailHash when detailHash is provided", () => {
		const open = vi.fn();
		const onPrepare = vi.fn();
		vi.stubGlobal("window", { open });

		openMediaDetailInNewTab(
			TEST_MEDIA,
			"/sources/",
			onPrepare,
			"region-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
		);

		expect(onPrepare).toHaveBeenCalledWith(TEST_MEDIA);
		expect(open).toHaveBeenCalledWith(
			`/sources/${TEST_MEDIA.mediaSourceId}/${TEST_MEDIA.id}#region-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
			"_blank",
			"noopener,noreferrer",
		);
	});

	it("omits # when detailHash is undefined", () => {
		const open = vi.fn();
		vi.stubGlobal("window", { open });

		openMediaDetailInNewTab(TEST_MEDIA);

		expect(open).toHaveBeenCalledWith(
			`/sources/${TEST_MEDIA.mediaSourceId}/${TEST_MEDIA.id}`,
			"_blank",
			"noopener,noreferrer",
		);
	});
});

describe("getListRowSubtitle", () => {
	it("extracts uppercase file extensions and ignores invalid names", () => {
		expect(getMediaFileExtension("sample.png")).toBe("PNG");
		expect(getMediaFileExtension("archive.tar.webp")).toBe("WEBP");
		expect(getMediaFileExtension("noext")).toBeUndefined();
		expect(getMediaFileExtension(".hidden")).toBeUndefined();
	});

	it("omits parent directory when filePath duplicates fileName", () => {
		expect(getMediaParentDirectory("sample.png", "sample.png")).toBeUndefined();
		expect(getMediaParentDirectory("/images/sample.png", "sample.png")).toBe(
			"/images",
		);
	});

	it("formats auxiliary info without repeating fileName", () => {
		const rootMedia = {
			...TEST_MEDIA,
			fileName: "same.png",
			filePath: "same.png",
		};
		expect(
			getListRowSubtitle(rootMedia, { sourceName: "Main", locale: "ja" }),
		).toEqual({
			text: "PNG · Main",
			title: undefined,
		});
		expect(
			getListRowSubtitle(TEST_MEDIA, { sourceName: "Main", locale: "ja" }),
		).toEqual({
			text: "PNG · Main · /images",
			title: "/images/example.png",
		});
	});
});
