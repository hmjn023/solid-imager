import type { InferInsertModel, InferSelectModel } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type {
	TagDictionarySource,
	TagDictionaryEntry,
} from "@solid-imager/core/tags";
import {
	type AnyPgColumn,
	bigint,
	boolean,
	check,
	customType,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	// oxlint-disable-next-line typescript/no-deprecated -- Drizzle's object-form primaryKey API is current, but the package marks the export as deprecated.
	primaryKey,
	real,
	serial,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

export const CCIP_VECTOR_DIMENSIONS = 768;

function isCcipVector(value: unknown): value is number[] {
	return (
		Array.isArray(value) &&
		value.length === CCIP_VECTOR_DIMENSIONS &&
		value.every((item) => typeof item === "number" && Number.isFinite(item))
	);
}

function parseCcipVector(value: string | number[]): number[] {
	const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
	if (!isCcipVector(parsed)) {
		throw new Error(
			`Expected a finite ${CCIP_VECTOR_DIMENSIONS}-dimension vector`,
		);
	}
	return parsed;
}

/** PostgreSQL pgvector column mapped to a finite 768-dimensional JavaScript array. */
const ccipVector = customType<{
	data: number[];
	driverData: string | number[];
}>({
	dataType: () => `vector(${CCIP_VECTOR_DIMENSIONS})`,
	toDriver: (value) => {
		if (!isCcipVector(value)) {
			throw new Error(
				`Expected a finite ${CCIP_VECTOR_DIMENSIONS}-dimension vector`,
			);
		}
		return `[${value.join(",")}]`;
	},
	fromDriver: parseCcipVector,
});

// 列挙型
/**
 * Enum for media source types.
 * Defines where the media files are stored and how they are managed.
 */
export const mediaSourceTypeEnum = pgEnum("media_source_type", [
	"local",
	"sftp",
	"s3",
]);
/**
 * Enum for media organization status.
 * Defines the lifecycle status of a media item within the system.
 */
export const mediaOrganizationStatusEnum = pgEnum("media_organization_status", [
	"active",
	"archived",
	"deleted",
]);
/**
 * Enum for media synchronization status.
 * Defines the current state of a media item's synchronization with external backups or systems.
 */
export const mediaSyncStatusEnum = pgEnum("media_sync_status", [
	"synced",
	"pending",
	"failed",
]);
/**
 * Enum for media types.
 * Defines the primary content type of a media file.
 */
export const mediaTypeEnum = pgEnum("media_type", ["image", "video", "audio"]);
/** Persisted lifecycle state for a media source directory synchronization. */
export const mediaSourceSyncStatusEnum = pgEnum("media_source_sync_status", [
	"idle",
	"syncing",
	"error",
]);
/** Region types used for full-image and cropped CCIP embeddings. */
export const mediaRegionKindEnum = pgEnum("media_region_kind", [
	"full",
	"person",
	"manual",
]);
/**
 * Enum for job status.
 * Defines the current state of a background job.
 */
export const jobStatusEnum = pgEnum("job_status", [
	"pending",
	"in_progress",
	"completed",
	"failed",
	"cancelled",
]);
/**
 * Enum for media relation types.
 * Defines various ways media items can be related to each other.
 */
export const mediaRelationTypeEnum = pgEnum("media_relation_type", [
	"variant", // 差分・バリエーション
	"version", // 別バージョン
	"page", // ページ（漫画等）
	"derivative", // 派生作品
	"edit", // 編集版
	"source", // 元素材
]);

/**
 * Enum for tag types.
 * Defines whether a tag is positive (included) or negative (excluded).
 */
export const tagTypeEnum = pgEnum("tag_type", ["positive", "negative"]);

export const authorPlatformEnum = pgEnum("author_platform", [
	"twitter",
	"pixiv-fanbox",
	"danbooru",
	"pixiv",
]);

// テーブル
/**
 * Schema for the media_sources table.
 * Stores information about different media sources configured in the system.
 */
export const mediaSources = pgTable("media_sources", {
	id: uuid("id")
		.primaryKey()
		.default(sql`uuidv7()`),
	/** 表示されるメディアソースの名前 */
	name: text("name").notNull(),
	/** メディアソースの説明 */
	description: text("description"),
	/** メディアソースの種類 */
	type: mediaSourceTypeEnum("type").notNull(),
	/** 接続情報(JSON) */
	connectionInfo: jsonb("connection_info").notNull(),
	/** 作成日時 */
	createdAt: timestamp("created_at").notNull().defaultNow(),
	/** 更新日時 */
	updatedAt: timestamp("updated_at").notNull().defaultNow(),
	/** 永続化されたソース同期状態 */
	syncStatus: mediaSourceSyncStatusEnum("sync_status")
		.notNull()
		.default("idle"),
	/** 同期開始日時 */
	lastSyncStartedAt: timestamp("last_sync_started_at"),
	/** 最後に成功した同期の完了日時 */
	lastSyncCompletedAt: timestamp("last_sync_completed_at"),
	/** 最後の同期エラー */
	lastSyncError: text("last_sync_error"),
});

/** Short-lived intent, written before publishing a file outside the database. */
export const mediaPublications = pgTable("media_publications", {
	id: uuid("id")
		.primaryKey()
		.default(sql`uuidv7()`),
	sourceId: uuid("source_id")
		.notNull()
		.references(() => mediaSources.id, { onDelete: "cascade" }),
	sourcePath: text("source_path").notNull(),
	filePath: text("file_path").notNull(),
	stage: text("stage").notNull(),
	identity: text("identity").notNull(),
	intent: jsonb("intent").notNull(),
	committed: boolean("committed").notNull().default(false),
});

/**
 * Schema for the media table.
 * Stores core information about individual media files.
 */
export const medias = pgTable(
	"media",
	{
		/** Stable bit position for tag sets, independent of UUID and sort order. */
		bitmapSlot: bigint("bitmap_slot", {
			mode: "number",
		}).generatedAlwaysAsIdentity(),
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		/** どのメディアソースに属しているか */
		mediaSourceId: uuid("source_id")
			.notNull()
			.references(() => mediaSources.id, { onDelete: "cascade" }),
		/** ソース内の相対パス */
		filePath: text("file_path").notNull(),
		/** ファイル名 */
		fileName: text("file_name").notNull(),
		/** メディア種別 */
		mediaType: mediaTypeEnum("media_type").notNull(),
		/** メディアの幅 */
		width: integer("width").notNull(),
		/** メディアの高さ */
		height: integer("height").notNull(),
		/** ファイルサイズ(バイト) */
		fileSize: bigint("file_size", { mode: "number" }),
		/** メディアの説明(ユーザー入力) */
		description: text("description"),
		/** ファイル作成日時 */
		createdAt: timestamp("created_at").notNull().defaultNow(),
		/** ファイル更新日時 */
		modifiedAt: timestamp("modified_at").notNull().defaultNow(),
		/** DB登録日時 */
		indexedAt: timestamp("indexed_at").notNull().defaultNow(),
		/** メディアの状態 */
		status: mediaOrganizationStatusEnum("status").notNull().default("active"),
	},
	(table) => [
		unique("source_id_file_path_unique").on(
			table.mediaSourceId,
			table.filePath,
		),
		index("idx_media_source_id").on(table.mediaSourceId, table.id),
		index("idx_media_source_created_at_id").on(
			table.mediaSourceId,
			table.createdAt,
			table.id,
		),
		index("idx_media_file_size").on(table.fileSize),
		index("idx_media_file_name").on(table.fileName),
		index("idx_media_created_at_id").on(table.createdAt, table.id),
		index("idx_media_indexed_at_id").on(table.indexedAt, table.id),
		index("idx_media_file_name_trgm").using(
			"gin",
			table.fileName.op("gin_trgm_ops"),
		),
		index("idx_media_file_path_trgm").using(
			"gin",
			table.filePath.op("gin_trgm_ops"),
		),
		index("idx_media_description_trgm").using(
			"gin",
			table.description.op("gin_trgm_ops"),
		),
		index("idx_media_description").on(table.description),
	],
);

/**
 * Stable, coordinate-based regions of a media item. The initial CCIP rollout
 * creates only one `full` region per media; crop regions are reserved for the
 * later crop workflow.
 */
export const mediaRegions = pgTable(
	"media_regions",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		mediaId: uuid("media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		kind: mediaRegionKindEnum("kind").notNull(),
		state: text("state", { enum: ["candidate", "registered", "excluded"] })
			.notNull()
			.default("candidate"),
		revision: integer("revision").notNull().default(1),
		detectionKey: text("detection_key").unique(),
		archiveId: uuid("archive_id"),
		sourceRevision: text("source_revision"),
		sourceWidth: integer("source_width"),
		sourceHeight: integer("source_height"),
		label: text("label"),
		manualReason: text("manual_reason"),
		description: text("description").notNull().default(""),
		favorite: boolean("favorite").notNull().default(false),
		rating: integer("rating").notNull().default(0),
		viewedAt: timestamp("viewed_at"),

		x: real("x"),
		y: real("y"),
		width: real("width"),
		height: real("height"),
		sourceModifiedAt: timestamp("source_modified_at").notNull(),
		detector: text("detector"),
		detectorVersion: text("detector_version"),
		score: real("score"),
		createdAt: timestamp("created_at").notNull().defaultNow(),
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
	},
	(table) => [
		check("media_regions_rating", sql`${table.rating} BETWEEN 0 AND 5`),
		check(
			"media_regions_state",
			sql`${table.state} IN ('candidate','registered','excluded')`,
		),
		unique().on(table.mediaId, table.archiveId),
		index("idx_media_regions_media_id").on(table.mediaId),
		uniqueIndex("uq_media_regions_full_media_id")
			.on(table.mediaId)
			.where(sql`${table.kind} = 'full'`),
		check(
			"media_regions_bbox_by_kind",
			sql`(
				(${table.kind} = 'full' AND ${table.x} IS NULL AND ${table.y} IS NULL AND ${table.width} IS NULL AND ${table.height} IS NULL)
				OR
				(${table.kind} <> 'full' AND ${table.x} IS NOT NULL AND ${table.y} IS NOT NULL AND ${table.width} IS NOT NULL AND ${table.height} IS NOT NULL
					AND ${table.x} >= 0 AND ${table.y} >= 0 AND ${table.width} > 0 AND ${table.height} > 0
					AND ${table.x} + ${table.width} <= 1 AND ${table.y} + ${table.height} <= 1)
			)`,
		),
		check(
			"media_regions_score_range",
			sql`${table.score} IS NULL OR (${table.score} >= 0 AND ${table.score} <= 1)`,
		),
	],
);

/**
 * Versioned CCIP embeddings stored in pgvector. Embeddings are tied to a
 * region so full-image and future crop vectors share one data model.
 */
export const ccipEmbeddings = pgTable(
	"ccip_embeddings",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		regionId: uuid("region_id")
			.notNull()
			.references(() => mediaRegions.id, { onDelete: "cascade" }),
		embedding: ccipVector("embedding").notNull(),
		searchable: boolean("searchable")
			.generatedAlwaysAs(sql`embedding <#> embedding < 0`)
			.notNull(),
		model: text("model").notNull(),
		embeddingVersion: integer("embedding_version").notNull(),
		mediaModifiedAt: timestamp("media_modified_at").notNull(),
		extractedAt: timestamp("extracted_at").notNull(),
		createdAt: timestamp("created_at").notNull().defaultNow(),
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
	},
	(table) => [
		unique("uq_ccip_embeddings_region_model_version").on(
			table.regionId,
			table.model,
			table.embeddingVersion,
		),
		index("idx_ccip_embeddings_region_id").on(table.regionId),
		index("idx_ccip_embeddings_embedding_cosine")
			.using("hnsw", table.embedding.op("vector_cosine_ops"))
			.with({ m: 16, ef_construction: 64 }),
	],
);

/** Crop embeddings must never replace the full image's EmbeddingGemma vector. */
export const regionImageEmbeddings = pgTable(
	"region_image_embeddings",
	{
		regionId: uuid("region_id")
			.notNull()
			.references(() => mediaRegions.id, { onDelete: "cascade" }),
		embedding: ccipVector("embedding").notNull(),
		searchable: boolean("searchable")
			.generatedAlwaysAs(sql`embedding <#> embedding < 0`)
			.notNull(),
		model: text("model").notNull(),
		version: integer("version").notNull(),
		mediaModifiedAt: timestamp("media_modified_at").notNull(),
		extractedAt: timestamp("extracted_at").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.regionId, table.model, table.version] }),
	],
);

/** EmbeddingGemma 2 image embeddings, kept separate from character embeddings. */
export const imageEmbeddings = pgTable(
	"image_embeddings",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		mediaId: uuid("media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		embedding: ccipVector("embedding").notNull(),
		searchable: boolean("searchable")
			.generatedAlwaysAs(sql`embedding <#> embedding < 0`)
			.notNull(),
		model: text("model").notNull(),
		version: integer("version").notNull(),
		mediaModifiedAt: timestamp("media_modified_at").notNull(),
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
	},
	(table) => [
		unique("uq_image_embeddings_media_model_version").on(
			table.mediaId,
			table.model,
			table.version,
		),
		index("idx_image_embeddings_cosine").using(
			"hnsw",
			table.embedding.op("vector_cosine_ops"),
		),
	],
);

/**
 * Schema for the tags table.
 * Stores information about tags used to categorize media.
 */
export const tags = pgTable(
	"tags",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		/** タグの名前 (例: "blue eyes") */
		name: text("name").notNull(),
		/** タグの詳細な説明 */
		description: text("description"),
		/** タグの属性や分類 (例: "style", "clothing") */
		attribute: text("attribute"),
		/** UIで表示する際の色 (例: "#808080") */
		color: text("color"),
		/** タグの起源 (manual, comfyui_workflow, tagger_program_Aなど) */
		source: text("source").notNull().default("manual"),
		/** 関連するAuthor ID */
		authorId: uuid("author_id").references(() => authors.id, {
			onDelete: "set null",
		}),
		/** 作成日時 */
		createdAt: timestamp("created_at").notNull().defaultNow(),
		/** 更新日時 */
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
	},
	(table) => [
		unique("tags_name_unique").on(table.name),
		index("idx_tags_author_id").on(table.authorId),
		index("idx_tags_name_trgm").using("gin", table.name.op("gin_trgm_ops")),
	],
);

export const tagNameRedirects = pgTable(
	"tag_name_redirects",
	{
		name: text("name").primaryKey(),
		tagId: uuid("tag_id")
			.notNull()
			.references(() => tags.id, { onDelete: "cascade" }),
	},
	(table) => [index("idx_tag_name_redirects_tag_id").on(table.tagId)],
);

/** Number of active images with a positive, nonzero-confidence occurrence. */
export const relatedTagFrequencies = pgTable("related_tag_frequencies", {
	tagId: uuid("tag_id").primaryKey(),
	imageCount: bigint("image_count", { mode: "number" }).notNull(),
});

/** Distinct media directly linked to each tag, across both tag types. */
export const tagMediaCounts = pgTable("tag_media_counts", {
	tagId: uuid("tag_id")
		.primaryKey()
		.references(() => tags.id, { onDelete: "cascade" }),
	mediaCount: bigint("media_count", { mode: "number" }).notNull(),
});

const bitmapBlock = customType<{ data: string }>({
	dataType: () => "bit(4096)",
});

export const tagBitmaps = pgTable(
	"tag_bitmaps",
	{
		tagId: uuid("tag_id")
			.notNull()
			.references(() => tagMediaCounts.tagId, { onDelete: "cascade" }),
		blockNo: bigint("block_no", { mode: "number" }).notNull(),
		bits: bitmapBlock("bits").notNull(),
	},
	(table) => [primaryKey({ columns: [table.tagId, table.blockNo] })],
);

export const tagDictionaryTags = pgTable(
	"tag_dictionary_tags",
	{
		name: text("name").primaryKey(),
		category: integer("category")
			.$type<TagDictionaryEntry["category"]>()
			.notNull(),
		postCount: integer("post_count").notNull(),
		japanese: text("japanese"),
		aliases: jsonb("aliases").$type<string[]>().notNull(),
		searchText: text("search_text").notNull(),
	},
	(table) => [
		index("idx_tag_dictionary_popular").on(table.postCount.desc(), table.name),
		index("idx_tag_dictionary_aliases").using("gin", table.aliases),
		index("idx_tag_dictionary_japanese").on(table.japanese),
	],
);

export const tagDictionaryWiki = pgTable(
	"tag_dictionary_wiki",
	{
		name: text("name").primaryKey(),
		body: text("body"),
		otherNames: jsonb("other_names").$type<string[]>().notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(table) => [
		index("idx_tag_dictionary_wiki_other_names").using("gin", table.otherNames),
	],
);

export const tagDictionaryAttributes = pgTable("tag_dictionary_attributes", {
	name: text("name").primaryKey(),
	attributes: jsonb("attributes").$type<string[]>().notNull(),
});

export const tagDictionaryCharacterIps = pgTable(
	"tag_dictionary_character_ips",
	{
		characterName: text("character_name").notNull(),
		ipName: text("ip_name").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.characterName, table.ipName] }),
		index("idx_tag_dictionary_character_ips_ip_name").on(table.ipName),
	],
);

export const tagDictionarySnapshots = pgTable("tag_dictionary_snapshots", {
	source: text("source").$type<TagDictionarySource>().primaryKey(),
	version: text("version").notNull(),
	count: integer("count").notNull(),
	installedAt: timestamp("installed_at").notNull().defaultNow(),
});

/**
 * Schema for the media_tags join table.
 * Represents the many-to-many relationship between media items and tags.
 */
export const mediaTags = pgTable(
	"media_tags",
	{
		/** メディアID */
		mediaId: uuid("media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** タグID */
		tagId: uuid("tag_id")
			.notNull()
			.references(() => tags.id, { onDelete: "cascade" }),
		/** タグのタイプ (positive/negative) */
		tagType: tagTypeEnum("tag_type").notNull().default("positive"),
		/** AIがタグを抽出した際の信頼度スコア (0.0-1.0)。手動の場合はNULL */
		confidence: real("confidence"),
		/** メディアへのタグ付与の起源 (manual, comfyui_workflow, tagger_program_Aなど) */
		source: text("source").notNull().default("manual"),
	},
	(table) => [
		primaryKey({ columns: [table.mediaId, table.tagId, table.tagType] }),
		index("idx_media_tags_tag_id_tag_type_media_id").on(
			table.tagId,
			table.tagType,
			table.mediaId,
		),
	],
);

/**
 * Schema for the media_details table.
 * Stores additional, often user-generated, details about media items.
 */
export const mediaDetails = pgTable(
	"media_details",
	{
		/** メディアID */
		mediaId: uuid("media_id")
			.primaryKey()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** 評価 (0-5) */
		rating: integer("rating").default(0),
		/** お気に入り */
		favorite: boolean("favorite").default(false),
		/** 閲覧回数 */
		viewCount: integer("view_count").default(0),
		/** 最終閲覧日時 */
		lastViewedAt: timestamp("last_viewed_at").default(
			sql`'1970-01-01 00:00:00'`,
		),
	},
	(table) => [
		index("idx_media_details_rating").on(table.rating),
		index("idx_media_details_favorite").on(table.favorite),
		index("idx_media_details_view_count").on(table.viewCount),
	],
);

/**
 * Schema for the media_generation_info table.
 * Stores information related to how a media item was generated, especially for AI-generated content.
 */
export const mediaGenerationInfo = pgTable(
	"media_generation_info",
	{
		/** メディアID */
		mediaId: uuid("media_id")
			.primaryKey()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** prompt, workflowなどのメタデータ */
		metadata: jsonb("metadata"),
		/** プロンプト文字列 */
		prompt: text("prompt"),
		/** ネガティブプロンプト */
		negativePrompt: text("negative_prompt"),
		/** ComfyUIワークフロー全体 */
		workflow: jsonb("workflow"),
		/** LoRA情報 [{"name": "...", "weight": 0.8}] */
		loras: jsonb("loras"),
		/** VAE名 */
		vae: text("vae"),
		/** Hypernetwork情報 */
		hypernetworks: jsonb("hypernetworks"),
		/** Embedding/Textual Inversion情報 */
		embeddings: jsonb("embeddings"),
		/** AIによって生成されたかどうか */
		aiGenerated: boolean("ai_generated").default(false),
		/** 使用されたモデル名 */
		modelName: text("model_name").default(""),
		/** シード値 */
		seed: bigint("seed", { mode: "number" }).default(-1),
		/** CFGスケール */
		cfgScale: real("cfg_scale").default(0),
		/** ステップ数 */
		steps: integer("steps").default(0),
	},
	(table) => [
		index("idx_media_generation_info_ai_generated").on(table.aiGenerated),
		index("idx_media_generation_info_model_name").on(table.modelName),
		index("idx_media_generation_info_prompt_trgm").using(
			"gin",
			table.prompt.op("gin_trgm_ops"),
		),
	],
);

/**
 * Schema for the categories table.
 * Organizes media into user-defined categories.
 */
export const categories = pgTable(
	"categories",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		/** カテゴリ名 */
		name: text("name").notNull(),
		/** カテゴリの説明 */
		description: text("description").default(""),
		/** UIで表示する際の色 */
		color: text("color").default("#808080"),
		/** 親カテゴリID */
		parentId: uuid("parent_id").references((): AnyPgColumn => categories.id),
		/** 作成日時 */
		createdAt: timestamp("created_at").notNull().defaultNow(),
		/** カテゴリの起源 (manual) */
		source: text("source").notNull().default("manual"),
		/** 更新日時 */
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
	},
	(table) => [unique("categories_name_unique").on(table.name)],
);

/**
 * Schema for the projects table.
 * Stores information about projects that media items can be associated with.
 */
export const projects = pgTable(
	"projects",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		/** プロジェクト名 */
		name: text("name").notNull(),
		/** プロジェクトの説明 */
		description: text("description").default(""),
		/** 作成日時 */
		createdAt: timestamp("created_at").defaultNow(),
		/** 更新日時 */
		updatedAt: timestamp("updated_at").defaultNow(),
		/** アーカイブ日時 */
		archivedAt: timestamp("archived_at"),
	},
	(table) => [
		index("idx_projects_name").on(table.name),
		unique("projects_name_unique").on(table.name),
	],
);

/**
 * Schema for the ips table.
 * Stores information about Intellectual Properties (IPs) that media items or characters can be associated with.
 */
export const ips = pgTable(
	"ips",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		/** IP(作品)名 */
		name: text("name").notNull(),
		/** IP(作品)の説明 */
		description: text("description").default(""),
		/** IPの起源 (manual, ai_generatedなど) */
		source: text("source").notNull().default("manual"),
		/** 作成日時 */
		createdAt: timestamp("created_at").notNull().defaultNow(),
		/** 更新日時 */
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
	},
	(table) => [unique("ips_name_unique").on(table.name)],
);

/**
 * Schema for the characters table.
 * Stores information about characters, potentially linked to IPs.
 */
export const characters = pgTable(
	"characters",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		/** キャラクター名 */
		name: text("name").notNull(),
		/** キャラクターの説明 */
		description: text("description").default(""),
		/** キャラクターの起源 (manual, ai_generatedなど) */
		source: text("source").notNull().default("manual"),
		/** キャラクターの別名（エイリアス）のリスト */
		aliases: jsonb("aliases"),
		/** 作成日時 */
		createdAt: timestamp("created_at").notNull().defaultNow(),
		/** 更新日時 */
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
	},
	(table) => [unique("characters_name_unique").on(table.name)],
);

/**
 * Schema for the character_ips join table.
 * Represents the many-to-many relationship between characters and IPs.
 */
export const characterIps = pgTable(
	"character_ips",
	{
		/** キャラクターID */
		characterId: uuid("character_id")
			.notNull()
			.references(() => characters.id, { onDelete: "cascade" }),
		/** IP(作品)ID */
		ipId: uuid("ip_id")
			.notNull()
			.references(() => ips.id, { onDelete: "cascade" }),
		/** 起源 (manual, ai_generatedなど) */
		source: text("source").notNull().default("manual"),
	},
	(table) => [
		primaryKey({ columns: [table.characterId, table.ipId] }),
		index("idx_character_ips_ip_id_character_id").on(
			table.ipId,
			table.characterId,
		),
	],
);

/**
 * Schema for the media_characters join table.
 * Represents the many-to-many relationship between media items and characters.
 */
export const mediaCharacters = pgTable(
	"media_characters",
	{
		/** メディアID */
		mediaId: uuid("media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** キャラクターID */
		characterId: uuid("character_id")
			.notNull()
			.references(() => characters.id, { onDelete: "cascade" }),
		/** AIがキャラクターを抽出した際の信頼度スコア (0.0-1.0)。手動の場合はNULL */
		confidence: real("confidence"),
		/** メディアへのキャラクター付与の起源 (manual, ai_generatedなど) */
		source: text("source").notNull().default("manual"),
	},
	(table) => [
		primaryKey({ columns: [table.mediaId, table.characterId] }),
		index("idx_media_characters_character_id_media_id").on(
			table.characterId,
			table.mediaId,
		),
	],
);

/**
 * Schema for the media_categories join table.
 * Represents the many-to-many relationship between media items and categories.
 */
export const mediaCategories = pgTable(
	"media_categories",
	{
		/** メディアID */
		mediaId: uuid("media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** カテゴリID */
		categoryId: uuid("category_id")
			.notNull()
			.references(() => categories.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.mediaId, table.categoryId] }),
		index("idx_media_categories_category_id_media_id").on(
			table.categoryId,
			table.mediaId,
		),
	],
);

/**
 * Schema for the media_projects join table.
 * Represents the many-to-many relationship between media items and projects.
 */
export const mediaProjects = pgTable(
	"media_projects",
	{
		/** メディアID */
		mediaId: uuid("media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** プロジェクトID */
		projectId: uuid("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.mediaId, table.projectId] }),
		index("idx_media_projects_project_id_media_id").on(
			table.projectId,
			table.mediaId,
		),
	],
);

// Intermediate copyright names for media whose Danbooru posts span multiple limited runs.
export const characterIpReconciliationPosts = pgTable(
	"character_ip_reconciliation_posts",
	{
		mediaId: uuid("media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		postId: bigint("post_id", { mode: "number" }).notNull(),
		copyrights: text("copyrights").array().notNull(),
	},
	(table) => [primaryKey({ columns: [table.mediaId, table.postId] })],
);

/**
 * Schema for the media_ips join table.
 * Represents the many-to-many relationship between media items and Intellectual Properties (IPs).
 */
export const mediaIps = pgTable(
	"media_ips",
	{
		/** メディアID */
		mediaId: uuid("media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** IP(作品)ID */
		ipId: uuid("ip_id")
			.notNull()
			.references(() => ips.id, { onDelete: "cascade" }),
		/** AIがIPを抽出した際の信頼度スコア (0.0-1.0)。手動の場合はNULL */
		confidence: real("confidence"),
		/** メディアへのIP付与の起源 (manual, ai_generatedなど) */
		source: text("source").notNull().default("manual"),
	},
	(table) => [
		primaryKey({ columns: [table.mediaId, table.ipId] }),
		index("idx_media_ips_ip_id_media_id").on(table.ipId, table.mediaId),
	],
);

/**
 * Schema for the media_technical_info table.
 * Stores technical details about media files, such as color profiles, EXIF data, and video/audio codecs.
 */
export const mediaTechnicalInfo = pgTable(
	"media_technical_info",
	{
		/** メディアID */
		mediaId: uuid("media_id")
			.primaryKey()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** カラープロファイル */
		colorProfile: text("color_profile").default(""),
		/** EXIFデータ */
		exifData: jsonb("exif_data").default(sql`'{}'`),
		/** MD5ハッシュ */
		hashMd5: text("hash_md5").default(""),
		/** 知覚ハッシュ */
		hashPerceptual: text("hash_perceptual").default(""),

		// 動画固有
		/** 再生時間 (秒) */
		durationSeconds: real("duration_seconds"),
		/** フレームレート (fps) */
		frameRate: real("frame_rate"),
		/** ビットレート (kbps) */
		bitrateKbps: integer("bitrate_kbps"),
		/** 動画コーデック (例: H.264) */
		videoCodec: text("video_codec"),
		/** 音声コーデック (例: AAC) */
		audioCodec: text("audio_codec"),
	},
	(table) => [index("idx_media_technical_info_hash_md5").on(table.hashMd5)],
);

/**
 * Schema for the media_sync table.
 * Manages synchronization and backup status for media items.
 */
export const mediaSync = pgTable("media_sync", {
	/** メディアID */
	mediaId: uuid("media_id")
		.primaryKey()
		.references(() => medias.id, { onDelete: "cascade" }),
	/** 同期ステータス */
	syncStatus: mediaSyncStatusEnum("sync_status").default("synced"),
	/** バックアップURL */
	backupUrls: text("backup_urls")
		.array()
		.default(sql`'{}'`),
	/** 最後の同期日時 */
	lastSyncedAt: timestamp("last_synced_at"),
	/** 同期試行回数 */
	syncAttempts: integer("sync_attempts").default(0),
	/** 最後のエラーメッセージ */
	lastError: text("last_error"),
});

/**
 * Schema for the view_history table.
 * Records user views of media items for analytics and personalized recommendations.
 */
export const viewHistory = pgTable("view_history", {
	id: uuid("id")
		.primaryKey()
		.default(sql`uuidv7()`),
	/** メディアID */
	mediaId: uuid("media_id")
		.notNull()
		.references(() => medias.id, { onDelete: "cascade" }),
	/** 閲覧日時 */
	viewedAt: timestamp("viewed_at").defaultNow(),
	/** IPアドレス */
	ipAddress: text("ip_address"),
	/** ユーザーエージェント */
	userAgent: text("user_agent").default(""),
});

/**
 * Schema for the similar_media table.
 * Stores relationships between similar media items, often determined by perceptual hashing.
 */
export const similarMedia = pgTable(
	"similar_media",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		/** メディア1のID */
		media1Id: uuid("media1_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** メディア2のID */
		media2Id: uuid("media2_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** 類似度スコア */
		similarityScore: real("similarity_score").default(0),
		/** 類似度計算アルゴリズム */
		algorithm: text("algorithm").default("perceptual"),
		/** 作成日時 */
		createdAt: timestamp("created_at").defaultNow(),
	},
	(table) => [
		unique("media1Id_media2Id_algorithm_unique").on(
			table.media1Id,
			table.media2Id,
			table.algorithm,
		),
		index("idx_similar_media_score").on(table.similarityScore),
	],
);

/**
 * Schema for the media_relations table.
 * Manages relationships between media items, such as variants, versions, or pages in a series.
 *
 * @example Variant illustrations
 * parent: "Character_Standing.png"
 *   ├─ child (variant): "Character_Standing_Expression1.png"
 *   ├─ child (variant): "Character_Standing_Expression2.png"
 *   └─ child (variant): "Character_Standing_Outfit.png"
 *
 * @example Manga pages
 * parent: "Manga_Chapter1"
 *   ├─ child (page, order: 1): "page_001.png"
 *   ├─ child (page, order: 2): "page_002.png"
 *   └─ child (page, order: 3): "page_003.png"
 */
export const mediaRelationsTable = pgTable(
	"media_relations",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		/** 親メディアID */
		parentMediaId: uuid("parent_media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** 子メディアID */
		childMediaId: uuid("child_media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** 関係の種類 */
		relationType: mediaRelationTypeEnum("relation_type").notNull(),
		/** ページ番号等の順序（オプショナル） */
		orderIndex: integer("order_index"),
		/** 追加情報（差分内容の説明等）をJSON形式で保存 */
		metadata: jsonb("metadata"),
		/** 作成日時 */
		createdAt: timestamp("created_at").notNull().defaultNow(),
	},
	(table) => [
		unique("parent_child_type_unique").on(
			table.parentMediaId,
			table.childMediaId,
			table.relationType,
		),
		index("idx_media_relations_child").on(table.childMediaId),
		index("idx_media_relations_type").on(table.relationType),
	],
);

/**
 * Schema for the authors table.
 * Stores information about authors/artists.
 */
export const authors = pgTable(
	"authors",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		/** 表示名 */
		name: text("name").notNull(),
		/** 作成日時 */
		createdAt: timestamp("created_at").notNull().defaultNow(),
		/** 更新日時 */
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
	},
	(table) => [index("idx_authors_name").on(table.name)],
);

/**
 * External accounts belonging to an author.
 * An author can be linked to multiple platform identities.
 */
export const authorAccounts = pgTable(
	"author_accounts",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		authorId: uuid("author_id")
			.notNull()
			.references(() => authors.id, { onDelete: "cascade" }),
		platform: authorPlatformEnum("platform"),
		accountId: text("account_id").notNull(),
		/** Immutable platform user ID. Never inferred from a Twitter handle. */
		remoteId: text("remote_id"),
		displayName: text("display_name"),
		observedAt: timestamp("observed_at"),
		profileUrl: text("profile_url"),
		createdAt: timestamp("created_at").notNull().defaultNow(),
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
	},
	(table) => [
		index("idx_author_accounts_author_id").on(table.authorId),
		uniqueIndex("idx_author_accounts_remote_identity")
			.on(table.platform, table.remoteId)
			.where(sql`${table.remoteId} IS NOT NULL`),
		uniqueIndex("idx_author_accounts_unresolved_identity")
			.on(table.platform, table.accountId)
			.where(sql`${table.remoteId} IS NULL`),
		index("idx_author_accounts_handle").on(table.platform, table.accountId),
	],
);

/**
 * Schema for the media_authors join table.
 * Many-to-many relationship between media and authors.
 */
export const mediaAuthors = pgTable(
	"media_authors",
	{
		mediaId: uuid("media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		authorId: uuid("author_id")
			.notNull()
			.references(() => authors.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.mediaId, table.authorId] }),
		index("idx_media_authors_author_id_media_id").on(
			table.authorId,
			table.mediaId,
		),
	],
);

/**
 * Schema for the media_urls table.
 * Stores multiple source URLs for a media item.
 */
export const mediaUrls = pgTable(
	"media_urls",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		mediaId: uuid("media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		url: text("url").notNull(),
		createdAt: timestamp("created_at").notNull().defaultNow(),
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
	},
	(table) => [
		index("idx_media_urls_media_id").on(table.mediaId),
		index("idx_media_urls_url").on(table.url),
		uniqueIndex("idx_media_urls_media_id_url_unique").on(
			table.mediaId,
			table.url,
		),
	],
);

/**
 * Schema for the users table.
 * Stores user account information.
 */
export const users = pgTable(
	"users",
	{
		/** ユーザーID */
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		/** ユーザー名 */
		name: text("name").notNull(),
		/** メールアドレス */
		email: text("email").notNull(),
		/** パスワード */
		password: text("password").notNull(),
		/** 作成日時 */
		createdAt: timestamp("created_at").notNull().defaultNow(),
		/** 更新日時 */
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
	},
	(table) => [unique("users_email_unique").on(table.email)],
);

/**
 * Schema for the collections table.
 * Stores user-created collections of media items.
 */
export const collections = pgTable("collections", {
	id: uuid("id")
		.primaryKey()
		.default(sql`uuidv7()`),
	/** どのユーザーのコレクションか (ユーザー管理を導入する場合) */
	userId: uuid("user_id")
		.notNull()
		.references(() => users.id, { onDelete: "cascade" }),
	/** コレクション名 */
	name: text("name").notNull(),
	/** コレクションの説明 */
	description: text("description").default(""),
	/** 作成日時 */
	createdAt: timestamp("created_at").notNull().defaultNow(),
	/** 更新日時 */
	updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * Schema for the media_collections join table.
 * Represents the many-to-many relationship between collections and media items.
 */
export const mediaCollections = pgTable(
	"media_collections",
	{
		/** コレクションID */
		collectionId: uuid("collection_id")
			.notNull()
			.references(() => collections.id, { onDelete: "cascade" }),
		/** メディアID */
		mediaId: uuid("media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		/** コレクション内での表示順序 */
		displayOrder: integer("display_order"),
	},
	(table) => [
		primaryKey({ columns: [table.collectionId, table.mediaId] }),
		index("idx_media_collections_media_id").on(table.mediaId),
	],
);

export const runAuthorities = pgTable(
	"run_authorities",
	{
		family: text("family").primaryKey(),
		epoch: integer("epoch").notNull().default(0),
		authority: text("authority").notNull().default("legacy"),
		changedAt: timestamp("changed_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		check(
			"valid_run_authority",
			sql`${t.authority} in ('legacy','moving','dedicated') and ${t.epoch}>=0`,
		),
	],
);

// Private snapshots are kept across rollback cycles. Never use them for UI responses.
export const runArchive = pgTable(
	"legacy_run_archive",
	{
		family: text("family").notNull(),
		epoch: integer("epoch").notNull(),
		id: uuid("id").notNull(),
		original: jsonb("original").notNull(),
	},
	(t) => [primaryKey({ columns: [t.family, t.epoch, t.id] })],
);

// Mirrors receipts before cutover, then owns approval independently of the worker queue.
// Keep the original ID and JSON values, including malformed or duplicate requests.
export const importRequests = pgTable(
	"import_requests",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		targetSourceId: uuid("target_source_id"),
		requestKey: text("request_key"),
		canonicalId: uuid("canonical_id"),
		blockedReason: text("blocked_reason"),
		status: text("status").notNull(),
		input: jsonb("input"),
		result: jsonb("result"),
		createdAt: timestamp("created_at").notNull().defaultNow(),
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
	},
	(table) => [
		uniqueIndex("uq_pending_import_key")
			.on(table.requestKey)
			.where(sql`${table.status}='pending'`),
		check(
			"valid_import_state",
			sql`${table.status} in ('pending','in_progress','completed','failed','cancelled','blocked','alias') and (${table.status}='alias')=(${table.canonicalId} is not null) and (${table.status}='blocked')=(${table.blockedReason} is not null)`,
		),
		index("idx_import_requests_pending")
			.on(table.createdAt, table.id)
			.where(sql`${table.status}='pending'`),
	],
);

/** Shared columns for the active projection and rollback storage. */
export function runColumns() {
	return {
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		/** ジョブの種類 (例: "thumbnail_generation", "metadata_extraction", "auto_tagging") */
		type: text("type").notNull(),
		/** 関連するメディアソースID (オプショナル) */
		mediaSourceId: uuid("source_id").references(() => mediaSources.id, {
			onDelete: "cascade",
		}),
		/** ジョブのステータス */
		status: jobStatusEnum("status").notNull().default("pending"),
		/** ジョブの入力パラメータ (JSON) */
		payload: jsonb("payload"),
		/** ジョブの実行結果 (JSON) */
		result: jsonb("result"),
		/** エラーメッセージ (失敗時) */
		error: text("error"),
		/** ジョブ作成日時 */
		createdAt: timestamp("created_at").notNull().defaultNow(),
		/** 最終更新日時 */
		updatedAt: timestamp("updated_at").notNull().defaultNow(),
		/** 親ジョブID (バッチ処理用) */
		parentId: uuid("parent_id"),
		/** キャンセル要求日時。実行中ジョブは協調的に停止する。 */
		cancelRequestedAt: timestamp("cancel_requested_at"),
		/** キャンセル確定日時 */
		cancelledAt: timestamp("cancelled_at"),
		/** 実行回数（Retryを含む） */
		attemptCount: integer("attempt_count").notNull().default(0),
		claimToken: uuid("claim_token"),
		leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
		availableAt: timestamp("available_at", { withTimezone: true }),
		retryCount: integer("retry_count").notNull().default(0),
		/** 最後にworkerが実行を開始した日時 */
		startedAt: timestamp("started_at"),
		/** 最後の実行が終了した日時 */
		finishedAt: timestamp("finished_at"),
		/** エクスポート成果物の内部パス */
		artifactPath: text("artifact_path"),
		/** エクスポート成果物の表示ファイル名 */
		artifactFileName: text("artifact_file_name"),
		/** エクスポート成果物のContent-Type */
		artifactContentType: text("artifact_content_type"),
		/** エクスポート成果物のサイズ（bytes） */
		artifactSize: bigint("artifact_size", { mode: "number" }),
		/** 成果物の有効期限 */
		artifactExpiresAt: timestamp("artifact_expires_at"),
	};
}

/**
 * Schema for the presets table.
 * Stores user-defined filter presets for searching media.
 * @example valueの保存例
 * ```json
 * {
 *   "tags": [1, 5, 12],
 *   "dateRange": { "from": "2024-01-01", "to": "2024-12-31" },
 *   "rating": 5,
 *   "favorite": true,
 *   "mediaType": "image",
 *   "characters": [3, 7],
 *   "ips": [2]
 * }
 * ```
 */
export const presets = pgTable("presets", {
	id: serial("id").primaryKey(),
	/** プリセット名 (例: "お気に入りの高評価画像", "2024年の青い目キャラクター") */
	name: text("name").notNull().unique(),
	/** フィルター条件をJSON形式で保存 */
	value: jsonb("value").notNull(),
	/** ソート項目 */
	sort: text("sort"),
	/** ソート順 */
	order: text("order"),
	/** 検索モード ("simple" または "pro") */
	mode: text("mode"),
	/** 作成日時 */
	createdAt: timestamp("created_at").notNull().defaultNow(),
});

/**
 * Immutable server-side search states referenced by browser history URLs.
 * User-facing presets remain separate from automatically captured searches.
 */
export const searchSnapshots = pgTable(
	"search_snapshots",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		version: integer("version").notNull().default(1),
		fingerprint: text("fingerprint").notNull().unique(),
		state: jsonb("state").notNull(),
		createdAt: timestamp("created_at").notNull().defaultNow(),
	},
	(table) => [index("idx_search_snapshots_created_at").on(table.createdAt)],
);

/**
 * Audit mapping retained after the UUIDv4 -> UUIDv7 rekey migration.
 * It is also used to reconcile filesystem paths that contain job or media IDs.
 */
export const uuidv7MigrationMap = pgTable(
	"uuidv7_migration_map",
	{
		entity: text("entity").notNull(),
		oldId: uuid("old_id").notNull(),
		newId: uuid("new_id").notNull(),
		sourceTimestamp: timestamp("source_timestamp"),
		migratedAt: timestamp("migrated_at").notNull().defaultNow(),
	},
	(table) => [
		primaryKey({ columns: [table.entity, table.oldId] }),
		unique("uuidv7_migration_map_entity_new_id_unique").on(
			table.entity,
			table.newId,
		),
	],
);

export type MediaSource = InferSelectModel<typeof mediaSources>;
export type Media = InferSelectModel<typeof medias>;
export type NewMedia = InferInsertModel<typeof medias>;
export type NewJob = typeof import("./run-storage").activeRuns.$inferInsert;

/** Current desired output per task. Batch membership and historical attempts live separately. */
export const mediaProcessingStates = pgTable(
	"media_processing_states",
	{
		mediaId: uuid("media_id")
			.notNull()
			.references(() => medias.id, { onDelete: "cascade" }),
		taskKind: text("task_kind").notNull(),
		ticketId: uuid("ticket_id"),
		thumbnailToken: uuid("thumbnail_token"),
		input: jsonb("input").notNull(),
		status: text("status").notNull().default("pending"),
		requestedRevision: text("requested_revision").notNull(),
		completedRevision: text("completed_revision"),
		claimToken: uuid("claim_token"),
		claimedAt: timestamp("claimed_at", { withTimezone: true }),
		heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
		leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
		attemptCount: integer("attempt_count").notNull().default(0),
		availableAt: timestamp("available_at", { withTimezone: true }).defaultNow(),
		lastError: text("last_error"),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({ columns: [t.mediaId, t.taskKind] }),
		check(
			"media_processing_task",
			sql`${t.taskKind} in ('metadata','thumbnail','tagging','ccip') AND (${t.input}->'task'->>'kind') IS NOT DISTINCT FROM ${t.taskKind} AND (${t.input}->>'mediaId') IS NOT DISTINCT FROM ${t.mediaId}::text`,
		),
		check(
			"media_processing_status",
			sql`${t.status} in ('pending','in_progress','ready','failed','unverified') AND ${t.attemptCount}>=0 AND length(${t.requestedRevision})>0 AND ((${t.status}='pending')=(${t.availableAt} IS NOT NULL)) AND (${t.status}<>'ready' OR ${t.completedRevision} IS NOT DISTINCT FROM ${t.requestedRevision}) AND (${t.status}<>'failed' OR ${t.lastError} IS NOT NULL)`,
		),
		check(
			"media_processing_claim",
			sql`CASE WHEN ${t.status}='in_progress' THEN ${t.attemptCount}>0 AND ${t.claimToken} IS NOT NULL AND ${t.claimedAt} IS NOT NULL AND ${t.heartbeatAt} IS NOT NULL AND ${t.leaseExpiresAt} IS NOT NULL ELSE ${t.claimToken} IS NULL AND ${t.claimedAt} IS NULL AND ${t.heartbeatAt} IS NULL AND ${t.leaseExpiresAt} IS NULL END`,
		),
		index("idx_media_processing_ticket")
			.on(t.ticketId)
			.where(sql`${t.ticketId} is not null`),
		index("idx_media_processing_updated").on(
			t.updatedAt,
			t.mediaId,
			t.taskKind,
		),
		index("idx_media_processing_due")
			.on(t.availableAt, t.mediaId, t.taskKind)
			.where(sql`${t.status}='pending'`),
		index("idx_media_processing_stale")
			.on(t.leaseExpiresAt)
			.where(sql`${t.status}='in_progress'`),
	],
);

// A full directory scan owns one source until its database-clock lease expires.
export const sourceSyncRuns = pgTable(
	"source_sync_runs",
	{
		sourceId: uuid("source_id")
			.primaryKey()
			.references(() => mediaSources.id, { onDelete: "cascade" }),
		generation: bigint("generation", { mode: "bigint" }).notNull().default(0n),
		target: bigint("target", { mode: "bigint" }).notNull().default(0n),
		completed: bigint("completed", { mode: "bigint" }).notNull().default(0n),
		claimToken: uuid("claim_token"),
		leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
	},
	(t) => [
		check(
			"sync_watermarks",
			sql`${t.completed}<=${t.target} and ${t.target}<=${t.generation} and (${t.claimToken} is null)=(${t.leaseExpiresAt} is null)`,
		),
	],
);

export const sourceChanges = pgTable(
	"source_sync_changes",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		sourceId: uuid("source_id")
			.notNull()
			.references(() => sourceSyncRuns.sourceId, { onDelete: "cascade" }),
		filePath: text("file_path").notNull(),
		revision: bigint("revision", { mode: "bigint" }).notNull(),
		operation: text("operation", { enum: ["upsert", "delete"] }).notNull(),
	},
	(t) => [
		uniqueIndex("source_dirty_path").on(t.sourceId, t.filePath),
		check("source_operation", sql`${t.operation} in ('upsert','delete')`),
	],
);

export const regionLinks = pgTable(
	"media_region_links",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		regionId: uuid("region_id")
			.notNull()
			.references(() => mediaRegions.id, { onDelete: "cascade" }),
		tagId: uuid("tag_id").references(() => tags.id, { onDelete: "cascade" }),
		characterId: uuid("character_id").references(() => characters.id, {
			onDelete: "cascade",
		}),
		ipId: uuid("ip_id").references(() => ips.id, { onDelete: "cascade" }),
		authorId: uuid("author_id").references(() => authors.id, {
			onDelete: "cascade",
		}),
		categoryId: uuid("category_id").references(() => categories.id, {
			onDelete: "cascade",
		}),
		projectId: uuid("project_id").references(() => projects.id, {
			onDelete: "cascade",
		}),
		collectionId: uuid("collection_id").references(() => collections.id, {
			onDelete: "cascade",
		}),

		origin: text("origin", { enum: ["manual", "ai", "rejected"] })
			.notNull()
			.default("manual"),
		confidence: real("confidence"),
	},
	(t) => [
		check(
			"one_region_target",
			sql`num_nonnulls(${t.tagId},${t.characterId},${t.ipId},${t.authorId},${t.categoryId},${t.projectId},${t.collectionId}) = 1`,
		),
		unique().on(t.regionId, t.tagId),
		unique().on(t.regionId, t.characterId),
		unique().on(t.regionId, t.ipId),
		unique().on(t.regionId, t.authorId),
		unique().on(t.regionId, t.categoryId),
		unique().on(t.regionId, t.projectId),
		unique().on(t.regionId, t.collectionId),
	],
);

export const regionProcessingStates = pgTable(
	"region_processing_states",
	{
		regionId: uuid("region_id")
			.notNull()
			.references(() => mediaRegions.id, { onDelete: "cascade" }),
		taskKind: text("task_kind").notNull(),
		input: jsonb("input").notNull(),
		status: text("status").notNull().default("pending"),
		requestedRevision: text("requested_revision").notNull(),
		completedRevision: text("completed_revision"),
		claimToken: uuid("claim_token"),
		claimedAt: timestamp("claimed_at", { withTimezone: true }),
		heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
		leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
		attemptCount: integer("attempt_count").notNull().default(0),
		availableAt: timestamp("available_at", { withTimezone: true }).defaultNow(),
		lastError: text("last_error"),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({ columns: [t.regionId, t.taskKind] }),
		check(
			"region_processing_task",
			sql`${t.taskKind} in ('ccip','gemma2') AND (${t.input}->>'kind') IS NOT DISTINCT FROM ${t.taskKind} AND (${t.input}->>'regionId') IS NOT DISTINCT FROM ${t.regionId}::text`,
		),
		check(
			"region_processing_status",
			sql`${t.status} in ('pending','in_progress','ready','failed','unverified') AND ${t.attemptCount}>=0 AND length(${t.requestedRevision})>0 AND ((${t.status}='pending')=(${t.availableAt} IS NOT NULL)) AND (${t.status}<>'ready' OR ${t.completedRevision} IS NOT DISTINCT FROM ${t.requestedRevision}) AND (${t.status}<>'failed' OR ${t.lastError} IS NOT NULL)`,
		),
		check(
			"region_processing_claim",
			sql`CASE WHEN ${t.status}='in_progress' THEN ${t.attemptCount}>0 AND ${t.claimToken} IS NOT NULL AND ${t.claimedAt} IS NOT NULL AND ${t.heartbeatAt} IS NOT NULL AND ${t.leaseExpiresAt} IS NOT NULL ELSE ${t.claimToken} IS NULL AND ${t.claimedAt} IS NULL AND ${t.heartbeatAt} IS NULL AND ${t.leaseExpiresAt} IS NULL END`,
		),
		index("idx_region_processing_updated").on(
			t.updatedAt,
			t.regionId,
			t.taskKind,
		),
		index("idx_region_processing_due")
			.on(t.availableAt, t.regionId, t.taskKind)
			.where(sql`${t.status}='pending'`),
		index("idx_region_processing_stale")
			.on(t.leaseExpiresAt)
			.where(sql`${t.status}='in_progress'`),
	],
);

// Keep the original IDs after a source or character disappears so clients can
// identify broken references and replace them without losing the preset.
export const generationPresets = pgTable(
	"generation_presets",
	{
		id: uuid("id")
			.primaryKey()
			.default(sql`uuidv7()`),
		name: text("name").notNull(),
		kind: text("kind").notNull(),
		characterId: uuid("character_id"),
		settings: jsonb("settings").notNull(),
	},
	(table) => [
		index("generation_presets_kind_idx").on(table.kind),
		index("generation_presets_character_idx").on(table.characterId),
	],
);

export const generationRuns = pgTable("generation_runs", {
	id: uuid("id")
		.primaryKey()
		.default(sql`uuidv7()`),
	planId: text("plan_id").notNull(),
	promptId: text("prompt_id"),
	snapshot: jsonb("snapshot").notNull(),
	createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const generationArtifacts = pgTable(
	"generation_artifacts",
	{
		mediaId: uuid("media_id")
			.primaryKey()
			.references(() => medias.id, { onDelete: "cascade" }),
		runId: uuid("run_id")
			.notNull()
			.references(() => generationRuns.id),
		artifactId: text("artifact_id").notNull(),
		output: jsonb("output").notNull(),
	},
	(t) => [unique("generation_artifact_identity").on(t.runId, t.artifactId)],
);

// One checkpoint per original, including successful runs without detections.
export const regionReviews = pgTable("media_region_reviews", {
	mediaId: uuid("media_id")
		.primaryKey()
		.references(() => medias.id, { onDelete: "cascade" }),
	sourceModifiedAt: timestamp("source_modified_at").notNull(),
	sourceRevision: text("source_revision").notNull(),
	reviewed: boolean("reviewed").notNull().default(false),
});
