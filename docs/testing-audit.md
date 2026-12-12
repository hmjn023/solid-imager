# テスト棚卸し

今回の対象は、テストの検出力、実行対象の漏れ、E2Eの重複実行と起動コスト。テストが落ちること自体は削除理由にしない。実装に触れない成功確認を除去し、ブラウザーが必要な回帰検証を残した。

## 判断基準

| 判断 | 基準 |
| --- | --- |
| 残す | 実装を呼び、利用者に影響する失敗を検出する。ブラウザー固有の表示、操作、履歴、フォーカス、再接続はブラウザーで検証する |
| 集約する | 同じ入力規則、画面幅に依存しない処理、同じfixtureを繰り返している |
| 強化する | 出力の存在だけを見ており、壊れた内容でも通る |
| 削除する | 定数の自己比較、手作りのレスポンスの自己比較、コメントだけのテスト、完了した移行のディレクトリ存在確認 |
| 調査を続ける | 実際に失敗している、古い画面操作を参照する、外部条件で揺れる。通すためにassertionを弱めない |

## 主要なブラウザー操作と対応するテスト

共有UIの状態・入力・フォーカスは Vitest Browser Mode、画面寸法・タッチ・仮想化・メディア再生は Playwright のコンポーネントギャラリーを使う。ルーター・実API・DB・SSEを通す操作は隔離アプリE2Eで確認する。Tauri のアプリE2Eは実SPAと隔離サーバーを使い、HTTP・SQL・ストアなどのネイティブ境界はテスト用アダプターを経由する。以下はテストが検証する操作の棚卸しで、実行結果は別に記録する。 [Browser Mode 設定](../packages/ui/vitest.browser.config.ts) · [ギャラリー設定](../apps/server/playwright.components.config.ts) · [アプリE2E設定](../apps/server/playwright.config.ts) · [Tauri fixture](../apps/server/src/tests/e2e/tauri-app/vite.config.ts)

| 対象 | 検証する操作と観測点 | 対応するテスト |
| --- | --- | --- |
| ナビゲーションと画面の初期化 | メニューの現在位置とフォーカス、狭い画面と短い画面のレイアウト、直接URL・F5のHTMLとhydration後の表示、SPA再訪時のリクエスト数 | E2E [app-nav](../apps/server/src/tests/e2e/app-nav.responsive.spec.ts) · [routes](../apps/server/src/tests/e2e/routes.responsive.spec.ts) · [route-reload](../apps/server/src/tests/e2e/route-reload.spec.ts) |
| 検索と履歴 | 絞り込み・解除、入力中のフォーカス、詳細から戻ったときの条件と結果、送信直後の遷移での状態保存 | E2E [search](../apps/server/src/tests/e2e/search.responsive.spec.ts) · [search-pro-dialog](../apps/server/src/tests/e2e/search-pro-dialog.responsive.spec.ts) · [search-history](../apps/server/src/tests/e2e/search-history.spec.ts) |
| キーボードとIME | パレット起動・フォーカス復帰、検索へ移動するショートカット、IME変換中のキーイベントで検索やパレットの操作が起きないこと、タグ候補挿入後の式 | E2E [interface-interactions](../apps/server/src/tests/e2e/interface-interactions.responsive.spec.ts) · [modern-web-guidance](../apps/server/src/tests/e2e/modern-web-guidance.spec.ts) · [danbooru](../apps/server/src/tests/e2e/danbooru.responsive.spec.ts) |
| オーバーレイと候補の選択 | メニューの矢印操作と起点へのフォーカス復帰、ダイアログのEscape、通常・仮想コンボボックスのタップとスクロール | Browser Mode [ビューアー操作メニュー](../packages/ui/src/tests/external-viewer-actions-menu.browser.test.tsx) · ギャラリー [ui-components](../apps/server/src/tests/e2e/ui-components.gallery.spec.ts) · [combobox-touch](../apps/server/src/tests/e2e/combobox-touch.gallery.spec.ts) |
| ライブラリ・ソースの選択 | グリッド・リスト共通の開く操作、修飾キーでの複数・範囲選択、タッチ選択、プレビューと選択の独立、コンテキストメニュー | E2E [interface-interactions](../apps/server/src/tests/e2e/interface-interactions.responsive.spec.ts) · [sources-source-media](../apps/server/src/tests/e2e/sources-source-media.responsive.spec.ts) · [tauri-migration](../apps/server/src/tests/e2e/tauri-migration.spec.ts) |
| 仮想一覧と位置復元 | 高速スクロール中のDOM数、仮想グリッドの再マウント・ページ描画と位置保持、DPRに応じた画像選択、詳細から戻るときのページ追加・再試行 | ギャラリー [ui-components](../apps/server/src/tests/e2e/ui-components.gallery.spec.ts) · E2E [scroll-restoration](../apps/server/src/tests/e2e/scroll-restoration.spec.ts) |
| 複製・移動・削除 | コピー先のキーボード選択、処理中の操作抑止、コピー・削除の失敗時に対象や宛先を保持、成功時の一覧とAPI結果 | Browser Mode [コピー・移動](../packages/ui/src/tests/move-copy-media-dialog.browser.test.tsx) · E2E [media-action-dialogs](../apps/server/src/tests/e2e/media-action-dialogs.responsive.spec.ts) · [search-workspace](../apps/server/src/tests/e2e/search-workspace.spec.ts) |
| 詳細とメタデータ編集 | タグの作成・辞書からの追加、関連付けのタブ間保持・破棄と保存後のF5、選択済み関連項目を外したときのフォーカス、お気に入りや評価の保存 | Browser Mode [タグ編集](../packages/ui/src/tests/media-tag-editor.browser.test.tsx) · [関連項目の選択](../packages/ui/src/tests/selected-relation-items.browser.test.tsx) · E2E [tag-dictionary](../apps/server/src/tests/e2e/tag-dictionary.spec.ts) · [media-detail-manager-config](../apps/server/src/tests/e2e/media-detail-manager-config.responsive.spec.ts) · [media-activity](../apps/server/src/tests/e2e/media-activity.spec.ts) |
| 画像・動画と関連メディア | 画像の拡大・パン・フォーカス復帰、動画の再生・シーク・ループ・全画面、関連メディアの一覧・再試行・履歴の保持 | ギャラリー [video-player](../apps/server/src/tests/e2e/video-player.gallery.spec.ts) · E2E [modern-web-guidance](../apps/server/src/tests/e2e/modern-web-guidance.spec.ts) · [related-media](../apps/server/src/tests/e2e/related-media.responsive.spec.ts) |
| AI検索とジョブ連携 | メディア種別に応じた操作、実CCIPの抽出と類似検索、実EmbeddingGemmaのテキスト・画像検索、ソース内検索から横断検索への引き継ぎ | ギャラリー [media-ai](../apps/server/src/tests/e2e/media-ai.gallery.spec.ts) · E2E [ccip-flow](../apps/server/src/tests/e2e/ccip-flow.spec.ts) · [embedding-search](../apps/server/src/tests/e2e/embedding-search.responsive.spec.ts) · [source-similarity-navigation](../apps/server/src/tests/e2e/source-similarity-navigation.spec.ts) · [video-ai](../apps/server/src/tests/e2e/video-ai.spec.ts) |
| ソース管理 | 未設定・空のソースからの操作、フォームでの作成・編集とF5後の反映、実SSE同期後の一覧更新、MCPから作ったソースの一覧表示とF5 | E2E [loading-recovery](../apps/server/src/tests/e2e/loading-recovery.spec.ts) · [source-management](../apps/server/src/tests/e2e/source-management.spec.ts) · [tauri-migration](../apps/server/src/tests/e2e/tauri-migration.spec.ts) · [realtime-preservation](../apps/server/src/tests/e2e/realtime-preservation.spec.ts) · [mcp](../apps/server/src/tests/e2e/mcp.spec.ts) |
| アップロードと取り込み | ファイル選択・破棄確認、複数ファイルの実送信、古いURLレスポンスの無視、別クライアントからの取消、取り込み待ちプレビュー後の選択とフォーカス、失敗ファイルを親ジョブから再試行 | E2E [sources-source-media](../apps/server/src/tests/e2e/sources-source-media.responsive.spec.ts) · [upload-draft](../apps/server/src/tests/e2e/upload-draft.spec.ts) · [import-review](../apps/server/src/tests/e2e/import-review.responsive.spec.ts) · [import-batch-targets](../apps/server/src/tests/e2e/import-batch-targets.spec.ts) |
| 読み込み・障害復帰 | 初回pending中のシェルとスケルトン、背景更新時の既存結果・入力、通信断からの復帰、タイムアウトや503後の再試行、空結果 | E2E [loading-recovery](../apps/server/src/tests/e2e/loading-recovery.spec.ts) · [scroll-restoration](../apps/server/src/tests/e2e/scroll-restoration.spec.ts) |
| リアルタイム更新 | 実source event後の一覧更新、SSE再接続後も開いているダイアログと入力・フォーカスを維持、モバイル検索での同じ保持 | E2E [realtime-preservation](../apps/server/src/tests/e2e/realtime-preservation.spec.ts) · [search-realtime-preservation](../apps/server/src/tests/e2e/search-realtime-preservation.responsive.spec.ts) |
| ジョブ一覧と詳細 | ページ追加、全件に対するフィルター件数、進捗更新中の行とフォーカス、バッチ詳細の幅別レイアウト、Tauriでのリンクからの表示 | ギャラリー [jobs-layout](../apps/server/src/tests/e2e/jobs-layout.gallery.spec.ts) · E2E [jobs-infinite](../apps/server/src/tests/e2e/jobs-infinite.spec.ts) · [import-batch-targets](../apps/server/src/tests/e2e/import-batch-targets.spec.ts) · [tauri-migration](../apps/server/src/tests/e2e/tauri-migration.spec.ts) |
| 管理 | キャラクターのEnter保存失敗と復帰、作者訂正の競合、バッチ状態と順不同の応答、重複削除対象、クラスタリングの仮想化と再試行、バックアップのダウンロードと復元 | E2E [manager-controls](../apps/server/src/tests/e2e/manager-controls.responsive.spec.ts) · [author-correction](../apps/server/src/tests/e2e/author-correction.responsive.spec.ts) · [author-account-verification](../apps/server/src/tests/e2e/author-account-verification.responsive.spec.ts) · [manager-batch-progress](../apps/server/src/tests/e2e/manager-batch-progress.responsive.spec.ts) · [manager-state](../apps/server/src/tests/e2e/manager-state.spec.ts) · [character-clustering](../apps/server/src/tests/e2e/character-clustering.responsive.spec.ts) · [routes](../apps/server/src/tests/e2e/routes.responsive.spec.ts) · [data-transfer-restore](../apps/server/src/tests/e2e/data-transfer-restore.spec.ts) |
| 設定・統計 | 未保存の設定で言語変更を止めること、表示言語とTauriの接続切り替えをF5後に復元、ショートカット設定への導線、統計の期間変更・ドリルダウン・再試行 | E2E [i18n](../apps/server/src/tests/e2e/i18n.spec.ts) · [tauri-migration](../apps/server/src/tests/e2e/tauri-migration.spec.ts) · [interface-interactions](../apps/server/src/tests/e2e/interface-interactions.responsive.spec.ts) · [statistics](../apps/server/src/tests/e2e/statistics.responsive.spec.ts) |
| 外部ビューアー | 外部の応答をfixtureで再現し、Danbooru候補・ページ追加・動画取り込み、Pixivの閲覧履歴・閲覧位置・ブックマーク・認証切り替え・ページ指定取り込み、エラーや古い応答からの復帰を確認 | E2E [danbooru](../apps/server/src/tests/e2e/danbooru.responsive.spec.ts) · [pixiv](../apps/server/src/tests/e2e/pixiv.responsive.spec.ts) |
| 実APIとDB | UIでのメディア変更の反映、RESTとRPCの共有データ、multipart upload、WebMCPからの変更の再取得、DB側の永続化・検索・移行それぞれの挙動 | E2E [search-workspace](../apps/server/src/tests/e2e/search-workspace.spec.ts) · [scalar](../apps/server/src/tests/e2e/scalar.spec.ts) · [mcp](../apps/server/src/tests/e2e/mcp.spec.ts) · 統合テスト [メディア操作](../apps/server/src/tests/integration/media) · [検索](../apps/server/src/tests/integration/queries/search.test.ts) · [リポジトリと移行](../apps/server/src/tests/integration/repository) |

### 今回追加した回帰ケース

| 対象 | 追加した操作と観測点 | テスト |
| --- | --- | --- |
| 一括操作ダイアログ | 応答に成功・失敗・未処理・結果不明を含める。内訳を表示し、再試行では元の宛先に失敗・未処理のIDだけが送られる | Browser Mode [一括操作](../packages/ui/src/tests/bulk-action-dialog.browser.test.tsx) |
| 関連付けエディター | 編集中の外部更新から入力・選択・フォーカスを保持する。検索だけで閉じるときは破棄確認を出さず、編集を保存したときは意図した差分を送る | Browser Mode [関連付けエディター](../packages/ui/src/tests/relations-editor.browser.test.tsx) |
| 仮想メディアグリッド | 描画範囲外の末尾に `End` で移動し、対象のタイルがスクロール領域に現れてフォーカスされる | ギャラリー [ui-components](../apps/server/src/tests/e2e/ui-components.gallery.spec.ts) |
| 検索ツールバー | 候補からの条件更新が待機中に解除を実行し、待機時間を過ぎても古い条件で検索が再実行されない | Browser Mode [検索ツールバー](../packages/ui/src/tests/search-toolbar.browser.test.tsx) |
| ファイルアップロード | 有効な画像をドロップし、プレビューのデコードと確定時の送信内容を確認する | Browser Mode [アップロード](../packages/ui/src/tests/upload-media-modal.browser.test.tsx) |
| 取り込み待ち | 保存先の候補をキーボードで確定してフォーカスを戻す。短い画面でも一覧がダイアログ内に収まり、末尾を選べる。処理中は `Escape` で閉じず、失敗後は選択と保存先を維持して再試行できる | Browser Mode [取り込み待ち](../packages/ui/src/tests/import-review-modal.browser.test.tsx) |
| ソースフォーム | 保存失敗後に入力値を再送できる。破棄確認を `Escape` で閉じると編集が続き、破棄して開き直すと初期値が表示される | Browser Mode [ソースフォーム](../packages/ui/src/tests/source-form-modal.browser.test.tsx) |
| タグ辞書の次ページ | 一時エラー後に同じページを再試行し、入力欄のフォーカスを保ち、候補の重複を除く | Browser Mode [タグ編集](../packages/ui/src/tests/media-tag-editor.browser.test.tsx) |
| ショートカット設定 | 使用済みのキーを記録すると競合が表示される。別のキーに変更すると実際に操作でき、設定の再マウント後にも動作する | Browser Mode [ショートカット設定](../packages/ui/src/tests/shortcut-settings-panel.browser.test.tsx) |
| ソース管理 | サイドバーでローカルソースを作成、編集し、F5後の表示とAPIの名前・パスを確認する | E2E [source-management](../apps/server/src/tests/e2e/source-management.spec.ts) |
| データ転送 | TARを選択したローカルソースへ復元し、返されたジョブの完了、原画像のバイト列、検索結果のメタデータを確認する | E2E [data-transfer-restore](../apps/server/src/tests/e2e/data-transfer-restore.spec.ts) |

### 実行結果（2026-11-20）

| コマンド | 結果 |
| --- | --- |
| `bun run check` | Web・Tauriのビルドでルートツリーを生成後に成功 |
| `bun run test` | 成功。Vitestの160ファイル・1,061件と、各スクリプトのテストが通過 |
| `bun run test:browser` | Chromium 11ファイル・17件通過 |
| `bun run test:e2e --mode=components` | 29件通過 |
| `bun run test:e2e --mode=smoke` | Tauri fixtureの初回依存読み込みと画面幅別のルート操作を修正後、8件通過 |
| `bun run test:e2e --mode=production` | 独立した環境に2分割し、42ファイル・416件通過。スキップと再試行は0件 |
| 隔離した本番ビルドの取り込み待ちE2E | 保存先候補の表示とキーボード操作を修正後、4画面幅で通過 |

全件実行で見つかった古い操作・文言の前提は、画面幅に応じたナビゲーション、言語設定、コピー結果が確認できないときの警告に合わせて更新した。ジョブの状態フィルターは、他のテストが作るキャンセル済みジョブの影響を受けないようにした。画面遷移で破棄されるリクエストは、該当するテストでパスと中断理由を限定して扱った。

## 2026-09-23 の数量と実行対象

Playwrightの `--list --reporter=json` による収集数。成功数やカバレッジ率ではない。

| 対象 | 棚卸し前 | 棚卸し後（両モード全件） |
| --- | ---: | ---: |
| アプリE2E（1モード、旧構成はgalleryを含む） | 165 | 97 |
| アプリdev + production | 330 | 194 |
| 独立したコンポーネント検証 | 上記に7件×2回を内包 | 7件×1回 |
| ブラウザー検証の合計 | 330 | 201 |
| 重複プロジェクトを除いたシナリオ数 | 69 | 69 |

収集数は129件（39%）減。旧構成には実行時skipが1モード19件含まれるため、実際に本体を実行する予定数は292件から201件へ減る。これを実時間の39%短縮とは扱わない。変更前は起動障害で完走できなかったため、全体時間の前後比較はできない。

### 通常テスト

| 対象 | 最終実行ファイル数 | 成功ケース数 |
| --- | ---: | ---: |
| server unit | 37 | 166 |
| server integration | 19 | 68 |
| CLI | 2 | 11 |
| ブラウザー拡張 | 2 | 12 |
| core | 3 | 23 |
| UI | 23 | 117 |
| client | 2 | 6 |
| DB repository | 1 | 8 |
| 合計 | 89 | 411 |

rootの `test` scriptとVitest projectsにclient・DBを追加した。以前はそれぞれのpackageでしか実行できなかった14ケースを通常ゲートに含めた。server unit/integrationには異なるproject名を付け、rootのVitest収集時に同じpackage名で衝突する問題も修正した。

## 削除・移動したテスト

| 旧ファイル | 問題 | 処置・残る検証 |
| --- | --- | --- |
| `packages/ui/src/dummy.test.ts` | `expect(true).toBe(true)` の1件 | 削除。他のUIの状態・選択・query・event testsを維持 |
| `integration/db/pglite-parity.test.ts` | DB接続を3回作成するが、3件とも `expect(true)`。PostgreSQLへの接続も比較も行わない | 削除。**ディスク再接続後の永続性・PostgreSQLとのparityは未検証**として残す |
| `api/tags/index.test.ts`, `api/categories/index.test.ts` | 12件とも空配列や手作り結果の確認、またはコメントのみ | 削除。**これらのAPIのCRUD・not-found・validation・cascadeを検証済みとは扱わない** |
| `api/{tags,characters,categories,ips}/*-test.ts` | 36件が同様の雛形。さらに `*.test.ts` の収集対象からも外れる | 削除。APIの不足ケースは上記と同じ扱い |
| `monorepo-migration.test.ts` | 完了した移行のディレクトリ存在確認3件。通常のunit/integration収集対象外 | 削除。構造・依存関係はtypecheckや実際のpackageテストで検証 |
| `api/media/{add,get,list,delete,update}-media.test.ts` | 20件中10件はCRUDを呼ばず手作り結果を検証する。残る入力schema検証にも重複あり | 5ファイルを削除。入力検証をcoreの `media-input-validation.test.ts` 9件に集約。CRUDは既存 `integration/media/` の実装・DBを使う検証を維持 |

除去した雛形・自己比較は計65ケース（うち39件はもともと通常実行の対象外）。入力schemaを実際に呼ぶ部分は捨てずに移した。スキーマテストはAPIのルーティングやレスポンスを保証するものではない。

## ブラウザーテストの棚卸し

件数は旧構成1モードと新構成1モードの収集数。galleryは変更後に独立して1回だけ実行する。

| spec | 旧→新 | 検出する回帰・対応 |
| --- | ---: | --- |
| `app-nav.responsive` | 4→4 | メニュー、現在位置、フォーカス、コントラスト、overflow。画面幅別の検証を維持 |
| `ccip-flow` | 1→1 | 実推論、完了状態、Find Similar、保留中のF5。native AIを維持 |
| `interface-interactions.responsive` | 40→19 | modifier選択、clipboard、ショートカットはdesktopに限定。modal・zoom等の操作は幅別に維持 |
| `loading-recovery` | 11→11 | 初期pending、背景更新中の結果・未送信入力保持、再試行、ネットワーク各障害。offlineは実通信断と復帰後の検索完了まで強化 |
| `media-detail-manager-config.responsive` | 20→14 | 2枚目への遷移を画像pixelで確認する検証、画面幅別の可用性を維持。保存URL・履歴stackはdesktopに集約 |
| `realtime-preservation` | 1→1 | SSE再接続後に実source eventで内容更新し、dialog・入力・focusを保持。維持 |
| `route-reload` | 7→8 | 各routeの直接URL/F5、SSR HTML、hydration、query数。Jobs/Aboutを追加。操作せず見出しだけ見る「interactive」ケースは削除 |
| `routes.responsive` | 32→13 | 各幅のroute表示・overflowを維持し、F5の繰り返しを `route-reload` に集約。2枚目表示の弱い重複をpixel検証へ集約。固定viewport・exportはdesktop限定 |
| `scroll-restoration` | 4→4 | 戻る経路×collectionで復元中のscroller消失・ページ追加時の位置飛びを検出。galleryの仮想grid検証とは境界が異なるため維持 |
| `search-history` | 2→2 | detail往復、送信直後の検索状態保存。UI・session・ルーターをまたぐため維持 |
| `search-pro-dialog.responsive` | 4→1 | 入力中のfocus保持。desktop専用を収集時に選択 |
| `search-realtime-preservation.responsive` | 8→4 | mobileの検索入力・focusをSSE更新中も保持。mobileだけを収集 |
| `search.responsive` | 4→4 | filterの適用・再表示・条件解除、狭い画面のoverflow、末尾入力とfooterへの到達性。現行の共有検索状態に合わせて検証 |
| `sources-source-media.responsive` | 16→7 | redirect・context menuをdesktopに集約。touch選択、dialog、file chooserは画面幅別に維持 |
| `tauri-migration` | 4→4 | Tauri用SPAのshared画面、preview/detail、source/import dialog。Webとは別entryを通るため維持。native desktop自体の検証ではない |
| `ui-components.gallery` | 7→独立7 | keyboard/overlay、仮想grid、深いscroll、DPR画像選択、画像比較。DB/AI/app serverを起動せず実行 |

### 今回強化した検証

- ManagerのNDJSON/TAR exportは拡張子だけでなく、ダウンロードの完了・エラーなし・metadata内のseeded media 2件を確認する。TARは「Include original media」を選択し、格納された原画像のbytesもfixtureと比較する。
- sidebarの間隔チェックはlinkがなくても `Math.min(...[]) === Infinity` で通ってしまうため、測定対象が存在することも確認する。
- 共通browser healthは、独自の日本語error画面に加えて、実際に観測したTanStack標準の `Something went wrong!` も失敗として扱う。
- galleryにも同じbrowser healthを適用し、console/page/networkの異常を見落とさない。
- offlineはsynthetic eventから `BrowserContext.setOffline` に変更。既存結果を保持したまま検索を送り、復帰後にAPI成功・1件への絞り込みを確認する。
- uploadは取消後の破棄確認を通し、編集継続時の入力保持・破棄後に同じファイルを再選択した際の初期化まで確認する。

## 完走を阻んでいた問題の修正

- TanStack Startを1.168.47から1.168.55へ合わせ、直接依存しているSolid Router 1.170.36 / router-core 1.171.32と二重化していた依存を解消。devのRouter contextエラーとproductionのSSR export解決失敗を修正した。
- 起動・ビルドのstdout/stderrと終了状態を、隔離runtimeの `server.log` に保存。Playwrightの起動待ちタイムアウト時にも調査できるよう、失敗メッセージにログの場所を出す。報告された120秒タイムアウト自体は同じ条件で再現できていないため、exit 143だけから原因を断定しない。
- Bun 1.4.2でproduction bundleの後から `sharp` を初期化すると、最初の `metadata()` 呼び出しが同期的に停止し、HTTP応答も止まった。当時は通常の `start` と隔離E2Eのpreloadでbundleより先に読み込むようにし、画像処理ジョブ完了と実source syncを使うSSE検証で確認した。現在は下記の再検証に基づき、この先読みを廃止している。
- 詳細画面はqueryの初回読み込みをローカルのSuspenseで受け、空画面になる代わりに既存のdetail skeletonを表示する。
- 詳細から一覧へ戻る操作は、直前の一覧の履歴entryが残っていればそこへ戻す。新しいentryで検索スクロール位置を失う問題を修正。直接URLで入った場合の保存URLへのfallbackも維持する。
- 短い画面でsidebarの子要素が縮んで重なる問題、検索filterのfooterが画面外へ出る問題を修正。filterは実際に空いている高さを上限にし、本文だけをスクロールさせる。
- 古いHome・見出し・件数・ボタン名・inline filter・source cardを前提とした操作を、現行のUIに合わせた。画像zoomはviewerを開いてから操作し、SSEは別タブの実source syncで発火させる。
- 閉じたpopoverのDOM同一性、廃止済みのsource操作dialog、viewer背景の透明色固定など、現行仕様と無関係なassertionを除いた。一覧DOMの保持、export内容、画像pixel比較、touch target、横overflow、focusの検証は維持した。
- gallery専用のNoto Sans 5.3.0をdev dependencyとして固定。読み込みと適用を確認してから画像比較する。OSフォント差による折り返しの変化を除き、目視確認したbaselineを更新した。本体のフォントは変更していない。

## sharp先読み廃止の再検証

Bun 1.4.4 / sharp 0.35.5 / Linux x64で、同じ新規production buildを先読みあり2回・なし3回起動し、すべて成功した。各回で独立した一時PGlite DB・設定・画像ディレクトリ・HTTPポートを使用した。

各起動で、起動時走査による画像追加と、起動後のファイル監視による別画像の追加を確認した。両画像の `processMedia` ジョブ完了（`sharp.metadata()` によるメタデータ抽出を含む）、生成したWebPサムネイルのHTTP 200応答、処理後のRPC応答を検証し、メタデータ抽出・サムネイル生成のエラーログがないことも確認した。

追加のproduction E2Eでは、隔離出力の `NODE_PATH` にworkspaceルートの `node_modules` が含まれず、Bunが自動インストール用キャッシュの `sharp/dist/index.mjs` を選択して停止する問題を確認した。同じ画像の `metadata()` は、その経路ではタイムアウトし、workspace内の `sharp/dist/index.cjs` を使うと成功した。隔離harnessの依存パスへworkspaceルートを追加し、実際にインストールした依存を使うように修正した。

修正後は `realtime-preservation.spec.ts` と `route-reload.spec.ts` のdesktop E2Eがdev・production各9件成功した。実source sync後の画像処理ジョブ完了、SSE再接続後の画面・入力・フォーカス保持、直接URLと再読み込みを確認している。

通常の `start` と隔離E2Eから `sharp` の先読みを削除し、専用の `runtime-preload.ts` も削除した。E2E用HTTPタイムアウト調整のpreloadは継続する。別のBunバージョン・OSでの解消を保証する検証ではない。

## 実行方法

リポジトリのルートから実行する。

```bash
bun run test                                         # 全workspaceの通常テスト
bun run test --project server-unit e2e-arguments     # Vitestの対象を絞る
bun run test:browser                                 # Vitest Browser Modeで共有UIの操作を検証
bun run test:e2e                                     # dev代表ケース → fresh production全件
bun run test:e2e --mode=smoke                        # devの代表ケースだけを確認
bun run test:e2e --mode=dev route-reload.spec.ts     # 編集中のspecのみ
bun run test:e2e --mode=production                   # fresh productionのみ
bun run test:e2e --mode=components                   # DB不要のブラウザー内コンポーネント
bun run test:e2e --mode=full                         # dev・fresh productionとも全件
bun run test:e2e --list                              # 通常の実行対象を起動前に確認
```

`bun run test:browser` は Chromium で `packages/ui/src` の `*.browser.test.tsx` を実行する。`packages/ui/` の変更をコミットすると、Husky の pre-commit でも実行する。初回は `bun run --cwd packages/ui playwright install chromium` でブラウザーを用意する。

dev の代表ケースは `@dev-smoke` で指定し、検索・詳細の直接URLとF5、SPA内の遷移、Tauriの起動と再接続設定の永続化、実CCIP推論、SSE再接続を検証する。対象ファイルに別のケースを追加すると、production全件と `--mode=dev` の全件実行で検証できる。

spec・行番号・`--grep`・`--project` で絞り込める。モードを省略してspecを指定するとその対象をdevとproductionで実行する。代表的な画面幅をまとめて検証するには `bun run test:e2e --mode=dev --project desktop responsive-desktop responsive-390 responsive-768` を使う。スマートフォンの基準は 390 × 844 CSS px（DPR 3）で、320 CSS px は狭い画面での表示確認に使う。`bun run --cwd apps/server test` は引き続きserverのunit/integration、components、通常のアプリE2Eを順番に実行する。

`@desktop-only` / `@mobile-only` はprojectの `grepInvert` で収集時に振り分ける。画面幅に依存しない検証はdesktop、レイアウト・touch・breakpoint依存の検証は該当幅に置く。対応する画面幅を増やす際はタグの適用条件も確認する。

結果は `apps/server/test-results/{dev,production,components}/results.json`、HTMLは `apps/server/playwright-report/{dev,production,components}/`。モード間で上書きしない。JSONの `stats.duration` と各test resultの `duration`、project名、statusで遅いケースを追える。各モードはそのモードの次回実行で上書きされるため、比較用レポートは実行前に別の場所へ保存する。

### 並列実行と失敗時の調査

production は利用可能な CPU 数の半分（切り捨て、最小1・最大3）を既定のワーカー数とする。ビルドは1回だけ行い、同時に動く Web ワーカーごとにサーバー、PGlite、設定、メディア、SSE の同期対象を分ける。各サーバーの初回同期が終わってからテストを始める。Tauri は接続先をビルド時に固定するため専用のサーバーで直列実行する。

dev、Tauri 単独、単一のデスクトップ用 spec は既定で1ワーカー。メモリが少ない環境や並列時の挙動を比較したい場合は `bun run test:e2e --mode=production --workers=1` を使う。複数画面幅で走る spec はファイルを1つ指定しても並列実行できる。

ローカルは失敗時のスクリーンショット、ブラウザーの診断情報、HTML・JSON レポートを保存する。動画とトレースは成功時にも収録の負荷がかかるため、CI と `E2E_RECORD=1` を付けた実行で失敗時に保存する。トレースだけなら `bun run test:e2e --mode=production --trace=retain-on-failure` で有効にできる。

アプリE2E失敗時は `/tmp/solid-imager-e2e/<mode>-<uuid>/server.log` にビルドとメインサーバーのログが残る。追加サーバーのログは同じディレクトリの `worker-<parallelIndex>/server.log` にある。`parallelIndex` は JSON のテスト結果で確認できる。Tauri を起動しない場合、Web のワーカー0はメインサーバーを使う。成功した隔離環境は自動削除する。

## TanStack Oracles

通常の Vitest で生成ケース、固定の回帰ケース、判定器に誤った結果を渡す検査を実行する。

| 対象 | 観測する振る舞い | 残る検証範囲 |
| --- | --- | --- |
| [検索条件の正規化](../packages/core/src/domain/search/logic.oracle.test.ts) | 入れ子から未入力の数値条件を除き、`0` と明示的な空判定を保持する | SQL 実行での検索結果 |
| [検索モード変換とプリセットの復元](../packages/core/src/domain/search/conversion.oracle.test.ts) | 変換後の簡易検索を再構築して条件の意味を照合する。否定付きグループと複数キーワードの AND は既定のフォールバックで処理し、[旧形式セッションの回帰テスト](../packages/core/src/domain/search/session.test.ts)でも保持を確認する | 画面操作と DB 上の全文検索 |
| [ジョブの状態遷移](../packages/db/src/repositories/job-lifecycle.oracle.test.ts) | マイグレーションを適用した PGlite で、取得順、キャンセル、期限切れ、再取得、古い試行からの完了を照合する | バッチ集計と複数接続のロック競合 |
| [ローカルメディア移動の障害復旧](../packages/application/src/tests/media-transfer-recovery.oracle.test.ts) | 一時ディレクトリの内容とリポジトリ境界の確定済みデータを照合する。ロールバック後の再試行、同名ファイル、コミット結果が不明な場合を含む | 一括・同時移動、リモートストレージ、HTTP エラーの表現 |
| [DB 検索とページング](../packages/db/src/repositories/media-search.oracle.test.ts) | 入れ子の条件、タグ、欠損値、ソース指定、同値を ID で並べたページと総件数を PGlite と参照モデルで照合する | ページ取得の間のデータ更新、タグ名のリダイレクト、照合順序 |
| [インポートバッチの再試行](../packages/db/src/repositories/import-batch-retry.oracle.test.ts) | 子工程の進行や再試行に対して、対象単位の親バッチ集計と成功済み工程の保持を PGlite で照合する | スキャン・アップロードの中断や、複数の DB 接続からの同時更新 |
| [TAR バックアップの再復元](../apps/server/src/tests/integration/backup-tar-replay.oracle.test.ts) | 同じ TAR を繰り返し復元し、パスごとの原本、メディア種別、タグ、復元先の ID と無関係な既存データを一時ディレクトリと PGlite で照合する | リモートストレージ、Bun.SQL の COPY 経路、復元を中断した場合の復旧 |

オラクルだけを実行する場合は `bun run test oracle.test` を使う。`oracle-gaps` は対象パッケージから実行できる。

```bash
bun run --cwd packages/core oracle-gaps --package . --source src/domain/search/logic.ts --seed 7351 --contexts 2
bun run --cwd packages/db oracle-gaps --package . --source src/repositories/job-repository.ts --seed 14113 --contexts 2 --pool forks --only repositories/job-repository.ts:M46,repositories/job-repository.ts:M50,repositories/job-repository.ts:M297,repositories/job-repository.ts:M451,repositories/job-repository.ts:M494,repositories/job-repository.ts:M499,repositories/job-repository.ts:M547
bun run --cwd packages/application oracle-gaps --package . --source src/services/media-transfer-service.ts,src/services/media-deletion-effects.ts --seed 1523 --contexts 2 --sample 48
```

`oracle-gaps` が出力する `summary.md` で、検出できた変異、残った変異、対象のオラクルが所有していない関数の変異を確認できる。終了コード 0 は検査の完走を示す。再調査するときは、レポートに記載されたシードや `--only` の変異 ID を使う。

### 変異テストの結果（2026-12-04）

- 検索の正規化・変換では対象内の127件中121件を検出した。残り6件は、呼び出し元で同じ拒否結果になる内部の戻り値4件、二重にある拒否処理の実行量1件、元のモードへの復元で結果に差が出ないパッチ1件。対象外の関数に72件あった。
- ジョブでは選んだ自動変異7件と、試行番号チェックの削除、キャンセル要求済みの期限切れジョブを `pending` に戻す変更の2件をすべて検出した。
- メディア移動では変更行の変異7件すべてを検出した。移動と削除処理のサンプルでは選出された81件のうち30件を検出した。残り44件にはメタデータ、ジョブ登録とイベント、単体削除、並行操作で移動元の行が消える経路などがあり、7件は対象外の関数にあった。
- DB 検索では変更行に対する自動変異7件と、第2ソートキーを外した変異1件をすべて検出した。データが一定のとき、主ソート値が同じ行は ID を同じ昇降順で並べる。
- インポートバッチでは選んだ自動変異3件と、失敗件数を工程単位で減らす変更、成功済みの工程を再開する変更の2件をすべて検出した。
- TAR 再復元では変更行の変異13件中9件を検出した。残り3件は種別が明記されたレコードと旧形式レコードが同じチャンクにある分岐で、混在時の種別保持は[統合テスト](../apps/server/src/tests/integration/backup/backup-service.test.ts)で検証する。残り1件は全レコードで種別が省略された場合に、既存の種別を維持する代入を余分に実行する変更だった。

## 2026-12-12 の計測

管理画面で4種類の一括処理の進捗を復元する16件を、同じマシンで変更前後に各1回ずつ実行した。各回とも本番ビルドと隔離環境の起動を含む。計測には次のコマンドと Playwright の JSON レポートを使った。

```sh
bun run test:e2e --mode=production manager-batch-progress.responsive.spec.ts -g 'restores .* batch progress'
```

| ローカルの既定設定 | 経過時間 | 320px・390px の8件の中央値 | 成功 |
| --- | ---: | ---: | ---: |
| 変更前（1ワーカー、動画・トレースあり） | 169.3秒 | 13.9秒 | 15/16 |
| 変更後（3ワーカー、動画・トレースなし） | 53.2秒 | 6.7秒 | 16/16 |

通知を閉じてモバイルメニューをすぐに操作できるようにした。変更前はデスクトップの1件で、管理画面に戻るときにライブラリの先読みが中断された。変更後は「このアプリについて」の見出しを確認してから管理画面に戻る。どちらもスキップ・再試行は0件。

別の端末からの一括処理を検出するテストでは、空の専用ソースで実際にジョブを開始し、SSE 通知と再読み込み後の復元を確認する。共有ソースの602枚を画面幅ごとに推論する負荷をなくした。実画像からのベクトル抽出と検索は `ccip-flow.spec.ts` と `embedding-search.responsive.spec.ts` で検証する。

## 2026-11-13 の計測

同じマシンで変更前後を各1回実行した。通常テストはコマンド全体の経過時間、ブラウザーテストは隔離環境の起動を含むPlaywrightの所要時間。

| 対象 | 変更前 | 変更後 | 実行内容 |
| --- | ---: | ---: | --- |
| 通常テスト | 30.0秒 | 25.7秒 | 比較時のVitest 971件、Node 9件、Bun 11件。Vitestは10プロジェクトを1回で実行 |
| dev代表ケース | 56.7秒 | 29.9秒 | 4ファイルの全20件からタグ付き7件へ変更 |
| コンポーネントE2E | 24.2秒 | 14.5秒 | 同じ24件。独立したgalleryを1ワーカーから2ワーカーへ変更 |

修正後の通常のアプリE2Eは14分03秒で完走した。うちfresh productionは274件すべて成功し、スキップ・再試行は0件。812.5秒のうち最初のテスト開始までが9.7秒、各テストの所要時間の合計が798.1秒だった。spec別の合計ではManagerのバッチ進捗（20件・117.5秒）、EmbeddingGemmaの実推論を含む検索（4件・73.2秒）、pixiv（25件・72.9秒）の順に長い。productionの一部はほかの検証と並行しており、全件の変更前後の短縮率は計測していない。

この計測時のアプリE2Eは同一モード内でメディア、AI設定、SSEの同期対象を共有するため1ワーカーで実行した。実行開始時には隔離ソースの初回同期完了を待つ。EmbeddingGemmaのシナリオはテスト単位のfixtureでソースと画像を片付け、失敗時にも次の画面幅の検索結果に同名の画像が残るのを防ぐ。

Managerではラベル追加前のボタン名を探して1ケースにつき10秒待ち切るテストがあり、画面幅とジョブの種類ごとに繰り返していた。対象ソースの選択欄を現在のラベルで取得し、復元後の選択値も照合するようにした。

## 2026-09-23 の実測と未解決事項

- `bun run test`: 最終状態で89ファイル・411件成功。
- `bun run check`: Oxlint/Oxfmt、全workspaceのtypecheck、design lint成功。
- components: 固定フォントでbaselineを目視確認した後、更新オプションなしで7件成功、10.3秒。変更前の6成功・画像比較1失敗（14.5秒）との単純な速度比較には使わない。
- 変更前のdev全体: 165件収集、Tauri 4件成功後にWeb 3件失敗、86.3秒で打ち切り。残る158件を成功扱いしない。
- 棚卸し後の全件ベースライン: dev 97件成功（5.1分）、fresh production 97件成功（3.9分）。skip・flaky・unexpectedはいずれも0。galleryは上記の独立7件を1回実行する。
- 今回の通常ゲート: dev代表14件成功（1.4分）、fresh production全97件成功（4.2分）。両モード全件のベースライン約9.0分に対し約5.6分で、約3.4分短縮。production実行中に通常テストも並行したため、厳密な同一負荷ベンチマークではない。

### 次に適正化する順序

1. 全件成功時のdurationを基準に、遅いケースの前処理・API回数を追う。変更前のfail-fast結果から全体短縮率を推測しない。
2. 300ms/100msの固定待機、routeの性能予算、2画像pixelのdecode待ち、SSEテストの共有fixtureへの追記を点検する。特にworker数を増やす前に、各testのデータ分離・cleanupが必要。
3. API CRUDの雛形を消した箇所と、PGlite再接続・PostgreSQLとのparityは、実装を使うintegration testで補う。単に元の件数を埋め戻さない。

workers、retry、timeout、性能budgetを緩める変更は行っていない。新しい重複を防ぐため、追加テストには「実装をどう壊すと失敗するか」「ブラウザーが必要な理由」「どの幅・runtimeが必要か」をレビュー時に説明する。
