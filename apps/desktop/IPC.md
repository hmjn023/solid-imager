# Electrobun の API 対応状況

共有 oRPC 契約 194 件のうち、通常の IPC は 45 件、専用経路は 5 件、未公開は 144 件。

操作名単位の一覧。入力制限や UI の対応範囲は含まない。未公開にはサーバー専用の操作も含むため、すべてを公開する必要はない。

## 専用経路

- `jobs.events` — Bun からのジョブ通知を WebView で購読
- `media.getContent` — ループバック HTTP で原画像を配信
- `media.getThumbnail` — ループバック HTTP でサムネイルを配信
- `sources.create` — ネイティブのフォルダ選択からローカルソースを登録
- `sources.events` — Bun からのソース通知を WebView で購読（download-error を除く）

## 通常の IPC と未公開の操作

| 分類 | 通常の IPC | 未公開 |
| --- | --- | --- |
| ai | 10 件<br>`ai.ccipVectorStatus`、`ai.listRegions`、`ai.scanBatchCcipTargets`、`ai.scanBatchEmbeddingTargets`、`ai.scanBatchTaggingTargets`、`ai.startBatchCcipExtraction`、`ai.startBatchEmbeddingExtraction`、`ai.startBatchTagging`、`ai.startCcipExtraction`、`ai.startEmbeddingExtraction` | 19 件<br>`ai.ccipDifference`、`ai.ccipDistances`、`ai.ccipFeature`、`ai.changeRegion`、`ai.detectAndCropCharacters`、`ai.embeddingImage`、`ai.embeddingText`、`ai.health`、`ai.materializeRegion`、`ai.offload`、`ai.queueRegionTags`、`ai.regionSimilarityStatus`、`ai.regionTargets`、`ai.renderRegion`、`ai.searchRegions`、`ai.segmentRegion`、`ai.similarRegions`、`ai.tag`、`ai.tagOppaiOracle` |
| authors | 1 件<br>`authors.list` | 9 件<br>`authors.beginAccountVerification`、`authors.confirmAccountVerification`、`authors.correctMedia`、`authors.create`、`authors.getAccountVerification`、`authors.listMedia`、`authors.merge`、`authors.submitAccountVerification`、`authors.updateName` |
| categories | — | 5 件<br>`categories.create`、`categories.delete`、`categories.get`、`categories.list`、`categories.update` |
| characters | 1 件<br>`characters.list` | 11 件<br>`characters.addToMedia`、`characters.clusteringGroups`、`characters.clusteringMedia`、`characters.clusteringRuns`、`characters.create`、`characters.delete`、`characters.get`、`characters.listForMedia`、`characters.removeFromMedia`、`characters.startClustering`、`characters.update` |
| config | — | 5 件<br>`config.callWebTool`、`config.get`、`config.mcpCatalog`、`config.update`、`config.webTools` |
| danbooru | — | 3 件<br>`danbooru.getPost`、`danbooru.search`、`danbooru.suggestTags` |
| directories | — | 4 件<br>`directories.create`、`directories.delete`、`directories.list`、`directories.rename` |
| downloads | — | 1 件<br>`downloads.start` |
| health | 1 件<br>`health` | — |
| imports | — | 7 件<br>`imports.bulkAdd`、`imports.cancel`、`imports.countPending`、`imports.events`、`imports.existingRequestIds`、`imports.listPending`、`imports.process` |
| ips | 1 件<br>`ips.list` | 7 件<br>`ips.addToMedia`、`ips.create`、`ips.delete`、`ips.get`、`ips.listForMedia`、`ips.removeFromMedia`、`ips.update` |
| jobs | 12 件<br>`jobs.activeBatches`、`jobs.badge`、`jobs.cancel`、`jobs.delete`、`jobs.get`、`jobs.list`、`jobs.processing`、`jobs.processingSummary`、`jobs.retry`、`jobs.retryProcessing`、`jobs.targets`、`jobs.types` | 1 件<br>`jobs.downloadArtifact` |
| media | 6 件<br>`media.getDetails`、`media.getRelated`、`media.recordView`、`media.search`、`media.searchSemantic`、`media.searchSimilar` | 20 件<br>`media.bulkCopyToSource`、`media.bulkDelete`、`media.bulkEdit`、`media.bulkMove`、`media.bulkMoveToSource`、`media.bulkTag`、`media.copy`、`media.delete`、`media.findDuplicates`、`media.get`、`media.getTags`、`media.headContent`、`media.move`、`media.reserveUploads`、`media.statistics`、`media.sync`、`media.update`、`media.updatePositiveTags`、`media.updatePreferences`、`media.upload` |
| presets | 1 件<br>`presets.list` | 5 件<br>`presets.create`、`presets.delete`、`presets.get`、`presets.getByName`、`presets.update` |
| projects | 4 件<br>`projects.create`、`projects.get`、`projects.list`、`projects.listForMedia` | 4 件<br>`projects.addToMedia`、`projects.delete`、`projects.removeFromMedia`、`projects.update` |
| searchSnapshots | 2 件<br>`searchSnapshots.capture`、`searchSnapshots.get` | — |
| sources | 4 件<br>`sources.delete`、`sources.list`、`sources.sync`、`sources.update` | 4 件<br>`sources.enqueueExport`、`sources.enqueueImport`、`sources.get`、`sources.status` |
| tags | 1 件<br>`tags.list` | 10 件<br>`tags.create`、`tags.delete`、`tags.dictionaryDetail`、`tags.dictionaryLegacy`、`tags.dictionaryMigrate`、`tags.dictionaryRefresh`、`tags.dictionarySearch`、`tags.dictionaryStatus`、`tags.get`、`tags.update` |
| thumbnails | 1 件<br>`thumbnails.generate` | 1 件<br>`thumbnails.clear` |
| tools | — | 8 件<br>`tools.create_local_source`、`tools.edit_media_tags`、`tools.find_tags`、`tools.get_media_details`、`tools.list_sources`、`tools.search_media`、`tools.search_semantic_media`、`tools.search_similar_media` |
| utils | — | 1 件<br>`utils.fetchUrl` |
| viewer | — | 19 件<br>`viewer.checkPixivSession`、`viewer.closePixivBrowser`、`viewer.danbooruThumbnail`、`viewer.issuePixivBrowserCode`、`viewer.issuePixivCode`、`viewer.loginPixiv`、`viewer.logoutPixiv`、`viewer.pixivAnimation`、`viewer.pixivArtwork`、`viewer.pixivBookmarkState`、`viewer.pixivBookmarkTags`、`viewer.pixivBookmarks`、`viewer.pixivImage`、`viewer.pixivRelated`、`viewer.pixivRelatedPage`、`viewer.pollPixivBrowser`、`viewer.search`、`viewer.setPixivBookmark`、`viewer.suggestTags` |

このファイルは自動生成。更新手順は [README](README.md#ipc-の棚卸し) を参照。
