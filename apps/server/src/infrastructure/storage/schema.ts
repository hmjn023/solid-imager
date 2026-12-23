import type { Stats } from "node:fs";
import type { Readable } from "node:stream";
import type {
	LocalConnection,
	S3Connection,
	SftpConnection,
} from "@solid-imager/core/sources";
import * as ark from "@solid-imager/core/validation";

// すべての接続情報の方をまとめたUnion型
export type ConnectionInfo = LocalConnection | SftpConnection | S3Connection;

// ファイルやディレクトリの基本的な情報
export const mediaSourceEntrySchema = ark.object({
	// フルパス
	path: ark.string(),
	// ディレクトリかどうか
	isDirectory: ark.boolean(),
	// ファイルサイズ
	size: ark.number(),
	// 更新日時
	lastModified: ark.date(),
});

/**
 * Represents basic information about a file or directory within a media source.
 */
export type MediaSourceEntry = ark.Output<typeof mediaSourceEntrySchema>;

// ドライバのインターフェース定義 (メソッドを持つため TypeScript の type のまま残す)
/**
 * Defines the interface for media source drivers.
 */
export type PublishFile = (rename: () => Promise<void>) => Promise<void>;
export type MediaSourceDriver = {
	/**
	 * Tests the connection to the media source.
	 */
	testConnection(): Promise<{ success: boolean; message?: string }>;

	/**
	 * Lists the contents (files and directories) of a specified path within the media source.
	 */
	list(path: string): Promise<MediaSourceEntry[]>;

	/**
	 * Retrieves the content of a file from the media source.
	 */
	get(path: string): Promise<Buffer>;

	/**
	 * Opens a file as a stream and returns its metadata without buffering its
	 * contents in memory.
	 */
	getStream(path: string): Promise<{ stream: Readable; stats: Stats }>;

	/**
	 * Writes content to a file within the media source.
	 */
	put(path: string, content: Buffer, publish?: PublishFile): Promise<void>;

	/**
	 * Creates a new directory within the media source.
	 */
	createDirectory(path: string): Promise<void>;

	/**
	 * Deletes a file or directory from the media source.
	 */
	delete(path: string): Promise<void>;

	/**
	 * Renames or moves a file or directory within the media source.
	 */
	rename(oldPath: string, newPath: string): Promise<void>;
};
