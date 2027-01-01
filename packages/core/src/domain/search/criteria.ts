import "../../ark.config";
import { type Out, scope } from "arktype";

const criteriaScope = scope({
	filterOperator:
		"'equals' | 'contains' | 'startsWith' | 'endsWith' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'notIn' | 'isEmpty' | 'isNotEmpty'",
	filterTarget:
		"'keyword' | 'fileName' | 'filePath' | 'description' | 'mediaType' | 'width' | 'height' | 'fileSize' | 'createdAt' | 'rating' | 'favorite' | 'viewCount' | 'aiGenerated' | 'tag' | 'author' | 'project' | 'ip' | 'character' | 'folder'",
	// 単一の検索条件ノード
	// 注意: operator と value の整合性はアプリケーション層で検証する
	// 例: isEmpty/isNotEmpty の場合は value を無視、in/notIn の場合は配列を期待
	searchCriterion: {
		type: "'criterion'",
		target: "filterTarget",
		operator: "filterOperator = 'equals'",
		value: "string | number | boolean | string[] | number[] | null",
		negate: "boolean = false", // NOT条件
		"sources?": "string[]", // 関連付け起源 (tag / character / ip の link source)
	},
	// 条件グループノード (AND/OR)
	searchGroup: {
		type: "'group'",
		operator: "'and' | 'or'",
		// children が空の場合、このグループは条件なしとして扱われる（無視される）
		children: "(searchGroup | searchCriterion)[]",
		negate: "boolean = false",
	},
}).export();

export const filterOperatorSchema = criteriaScope.filterOperator;
export const filterTargetSchema = criteriaScope.filterTarget;

type FilterOperator = typeof filterOperatorSchema.infer;
type FilterTarget = typeof filterTargetSchema.infer;

/**
 * A single search predicate. The operator defaults to `equals` and negate to
 * false. Operator/value compatibility is checked by the application layer:
 * empty checks ignore the value, while `in` and `notIn` expect an array.
 */
export type SearchCriterion = {
	type: "criterion";
	target: FilterTarget;
	operator: FilterOperator;
	value: string | number | boolean | string[] | number[] | null;
	negate?: boolean;
	sources?: string[];
};

type SearchCriterionInput = {
	type: "criterion";
	target: FilterTarget;
	operator?: FilterOperator;
	value: string | number | boolean | string[] | number[] | null;
	negate?: boolean;
	sources?: string[];
};

/** Recursive AND/OR search expression; negate inverts the group when set. */
export type SearchGroup = {
	type: "group";
	operator: "and" | "or";
	children: (SearchGroup | SearchCriterion)[];
	negate?: boolean;
};

type SearchGroupInput = {
	type: "group";
	operator: "and" | "or";
	children: (SearchGroupInput | SearchCriterionInput)[];
	negate?: boolean;
};

/**
 * A single search predicate. The operator defaults to `equals` and negate to
 * false. Operator/value compatibility is checked by the application layer:
 * empty checks ignore the value, while `in` and `notIn` expect an array.
 */
export const searchCriterionSchema =
	criteriaScope.searchCriterion.as<
		(In: SearchCriterionInput) => Out<SearchCriterion>
	>();

/** Validates recursive search expressions. Empty groups are treated as having no condition. */
export const searchGroupSchema =
	criteriaScope.searchGroup.as<(In: SearchGroupInput) => Out<SearchGroup>>();
