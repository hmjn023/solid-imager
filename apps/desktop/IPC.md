# Electrobun の API 対応状況

共有 oRPC 契約 206 件のうち、通常の IPC は 147 件、専用経路は 26 件、未公開は 33 件。

未公開の分類は [デスクトップ移行記録](TAURI-RETIREMENT.md) に基づく提案。必須は利用手順の維持を指す。通常 IPC の公開許可や画面の動作保証を意味しない。

## 専用経路

- `ai.segmentRegion` — ファイル専用のループバック OpenAPI
- `imports.events` — 取り込み通知を WebView に配信
- `jobs.downloadArtifact` — ファイル専用のループバック OpenAPI
- `media.upload` — ファイル専用のループバック OpenAPI
- `sources.enqueueImport` — ファイル専用のループバック OpenAPI
- `viewer.checkPixivSession` — セッション対応のループバック OpenAPI
- `viewer.danbooruThumbnail` — セッション対応のループバック OpenAPI
- `viewer.issuePixivCode` — セッション対応のループバック OpenAPI
- `viewer.loginPixiv` — セッション対応のループバック OpenAPI
- `viewer.logoutPixiv` — セッション対応のループバック OpenAPI
- `viewer.pixivAnimation` — セッション対応のループバック OpenAPI
- `viewer.pixivArtwork` — セッション対応のループバック OpenAPI
- `viewer.pixivBookmarkState` — セッション対応のループバック OpenAPI
- `viewer.pixivBookmarkTags` — セッション対応のループバック OpenAPI
- `viewer.pixivBookmarks` — セッション対応のループバック OpenAPI
- `viewer.pixivImage` — セッション対応のループバック OpenAPI
- `viewer.pixivRelated` — セッション対応のループバック OpenAPI
- `viewer.pixivRelatedPage` — セッション対応のループバック OpenAPI
- `viewer.search` — セッション対応のループバック OpenAPI
- `viewer.setPixivBookmark` — セッション対応のループバック OpenAPI
- `viewer.suggestTags` — セッション対応のループバック OpenAPI
- `jobs.events` — Bun からのジョブ通知を WebView で購読
- `media.getContent` — ループバック HTTP で画像・動画・音声の原本を配信（Range 対応）
- `media.getThumbnail` — ループバック HTTP でサムネイルを配信
- `sources.create` — ネイティブのフォルダ選択からローカルソースを登録
- `sources.events` — Bun からのソース通知を WebView で購読

## 通常の IPC

- `ai.ccipVectorStatus`、`ai.changeRegion`、`ai.detectAndCropCharacters`、`ai.health`、`ai.listRegions`、`ai.materializeRegion`、`ai.offload`、`ai.queueRegionTags`、`ai.regionSimilarityStatus`、`ai.regionTargets`、`ai.renderRegion`、`ai.scanBatchCcipTargets`、`ai.scanBatchEmbeddingTargets`、`ai.scanBatchTaggingTargets`、`ai.searchRegions`、`ai.similarRegions`、`ai.startBatchCcipExtraction`、`ai.startBatchEmbeddingExtraction`、`ai.startBatchTagging`、`ai.startCcipExtraction`、`ai.startEmbeddingExtraction`、`ai.tag`、`ai.tagOppaiOracle`
- `authors.beginAccountVerification`、`authors.confirmAccountVerification`、`authors.correctMedia`、`authors.create`、`authors.getAccountVerification`、`authors.list`、`authors.listMedia`、`authors.merge`、`authors.submitAccountVerification`、`authors.updateName`
- `categories.create`、`categories.delete`、`categories.get`、`categories.list`、`categories.update`
- `characters.addToMedia`、`characters.clusteringGroups`、`characters.clusteringMedia`、`characters.clusteringRuns`、`characters.create`、`characters.delete`、`characters.get`、`characters.list`、`characters.listForMedia`、`characters.removeFromMedia`、`characters.startClustering`、`characters.update`
- `config.get`、`config.update`
- `danbooru.getPost`、`danbooru.search`、`danbooru.suggestTags`
- `directories.create`、`directories.delete`、`directories.list`、`directories.rename`
- `downloads.start`
- `health`
- `imports.bulkAdd`、`imports.cancel`、`imports.countPending`、`imports.existingRequestIds`、`imports.listPending`、`imports.process`
- `ips.addToMedia`、`ips.create`、`ips.delete`、`ips.get`、`ips.list`、`ips.listForMedia`、`ips.removeFromMedia`、`ips.update`
- `jobs.activeBatches`、`jobs.badge`、`jobs.cancel`、`jobs.delete`、`jobs.get`、`jobs.list`、`jobs.processing`、`jobs.processingSummary`、`jobs.retry`、`jobs.retryProcessing`、`jobs.targets`、`jobs.types`
- `media.bulkCopyToSource`、`media.bulkDelete`、`media.bulkEdit`、`media.bulkMove`、`media.bulkMoveToSource`、`media.bulkTag`、`media.copy`、`media.delete`、`media.findDuplicates`、`media.get`、`media.getDetails`、`media.getRelated`、`media.getTags`、`media.move`、`media.recordView`、`media.reserveUploads`、`media.search`、`media.searchSemantic`、`media.searchSimilar`、`media.statistics`、`media.sync`、`media.update`、`media.updatePositiveTags`、`media.updatePreferences`
- `presets.create`、`presets.delete`、`presets.get`、`presets.getByName`、`presets.list`、`presets.update`
- `projects.addToMedia`、`projects.create`、`projects.delete`、`projects.get`、`projects.list`、`projects.listForMedia`、`projects.removeFromMedia`、`projects.update`
- `searchSnapshots.capture`、`searchSnapshots.get`
- `sources.delete`、`sources.enqueueExport`、`sources.get`、`sources.list`、`sources.status`、`sources.sync`、`sources.update`
- `tags.create`、`tags.delete`、`tags.dictionaryDetail`、`tags.dictionaryLegacy`、`tags.dictionaryMigrate`、`tags.dictionaryRefresh`、`tags.dictionarySearch`、`tags.dictionaryStatus`、`tags.get`、`tags.list`、`tags.update`
- `thumbnails.clear`、`thumbnails.generate`

## デスクトップ対応必須（0 件）

## 後回し（12 件）

### 生成プリセットの管理画面をデスクトップに導入する際に公開範囲を確認する（12 件）

`generation.cancel`、`generation.history`、`generation.importOutput`、`generation.prepare`、`generation.run`、`generation.status`、`generationPresets.create`、`generationPresets.delete`、`generationPresets.duplicate`、`generationPresets.get`、`generationPresets.list`、`generationPresets.update`

## サーバー専用（21 件）

### MCP・Web ツールの公開、探索、実行用の入口。画面では個別の業務操作を使う（11 件）

`config.callWebTool`、`config.mcpCatalog`、`config.webTools`、`tools.create_local_source`、`tools.edit_media_tags`、`tools.find_tags`、`tools.get_media_details`、`tools.list_sources`、`tools.search_media`、`tools.search_semantic_media`、`tools.search_similar_media`

### 外部クライアント用の低水準な特徴量・距離計算。ローカルでは Bun 内で処理する（5 件）

`ai.ccipDifference`、`ai.ccipDistances`、`ai.ccipFeature`、`ai.embeddingImage`、`ai.embeddingText`

### HTTP の HEAD、汎用 URL 取得、拡張機能とのブラウザー連携。ローカルでは配信・認証の専用経路を使う（5 件）

`media.headContent`、`utils.fetchUrl`、`viewer.closePixivBrowser`、`viewer.issuePixivBrowserCode`、`viewer.pollPixivBrowser`

このファイルは自動生成。更新手順は [README](README.md#ipc-の棚卸し) を参照。
