import { type } from "arktype";
// Search schemas
/** Operators supported by a search criterion. */
export const operators = [
	"equals", // 完全一致
	"contains", // 部分一致 (LIKE %val%)
	"startsWith", // 前方一致 (LIKE val%)
	"endsWith", // 後方一致 (LIKE %val)
	"gt", // Greater than (>)
	"gte", // Greater than or equal (>=)
	"lt", // Less than (<)
	"lte", // Less than or equal (<=)
	"in", // 配列に含まれる (IN)
	"notIn", // 配列に含まれない (NOT IN)
	"isEmpty", // 空またはNULL
	"isNotEmpty", // 空でない
] as const;

/** Media fields and related entities addressable by search criteria. */
export const targets = [
	"keyword", // 全文検索 (ファイル名, パス, 説明, プロンプト等)
	"fileName",
	"filePath",
	"description",
	"mediaType",
	"width",
	"height",
	"fileSize",
	"createdAt",
	"rating",
	"favorite",
	"viewCount",
	"aiGenerated",
	// 関連テーブル
	"tag", // タグ名またはID
	"author", // 作者名またはID
	"project", // プロジェクト名またはID
	"ip", // IP名またはID
	"character", // キャラクター名またはID
	"folder", // ディレクトリパス (前方一致など)
] as const;

// Only fully normalized, flat groups can skip recursive parsing. Reject
// extra keys here so the regular parser still strips them at every level.
const criterion = type({
	"+": "reject",
	type: "'criterion'",
	target: type.enumerated(...targets),
	operator: type.enumerated(...operators),
	value: "string | number | boolean | string[] | number[] | null",
	negate: "boolean",
});
export const flatGroup = type({
	"+": "reject",
	type: "'group'",
	operator: "'and' | 'or'",
	children: criterion.array(),
	negate: "boolean",
});
