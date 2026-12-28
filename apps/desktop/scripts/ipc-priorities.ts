// Product decisions for unpublished operations. Never use these as permissions.
export const priorities = {
	デスクトップ対応必須: [],
	後回し: [
		{
			reason:
				"生成プリセットの管理画面をデスクトップに導入する際に公開範囲を確認する",
			paths: [
				"generation.prepare",
				"generation.importOutput",
				"generation.history",
				"generation.run",
				"generation.status",
				"generation.cancel",
				"generationPresets.create",
				"generationPresets.delete",
				"generationPresets.duplicate",
				"generationPresets.get",
				"generationPresets.list",
				"generationPresets.update",
			],
		},
	],
	サーバー専用: [
		{
			reason:
				"MCP・Web ツールの公開、探索、実行用の入口。画面では個別の業務操作を使う",
			paths: [
				"config.callWebTool",
				"config.mcpCatalog",
				"config.webTools",
				"tools.create_local_source",
				"tools.edit_media_tags",
				"tools.find_tags",
				"tools.get_media_details",
				"tools.list_sources",
				"tools.search_media",
				"tools.search_semantic_media",
				"tools.search_similar_media",
			],
		},
		{
			reason:
				"外部クライアント用の低水準な特徴量・距離計算。ローカルでは Bun 内で処理する",
			paths: [
				"ai.ccipDifference",
				"ai.ccipDistances",
				"ai.ccipFeature",
				"ai.embeddingImage",
				"ai.embeddingText",
			],
		},
		{
			reason:
				"HTTP の HEAD、汎用 URL 取得、拡張機能とのブラウザー連携。ローカルでは配信・認証の専用経路を使う",
			paths: [
				"media.headContent",
				"utils.fetchUrl",
				"viewer.issuePixivBrowserCode",
				"viewer.pollPixivBrowser",
				"viewer.closePixivBrowser",
			],
		},
	],
};
