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

共有UIの状態・入力・フォーカスは Vitest Browser Mode、画面寸法・タッチ・仮想化・メディア再生は Playwright のコンポーネントギャラリーを使う。ルーター・実API・DB・SSEを通す操作は隔離アプリE2Eで確認する。デスクトップのアプリE2Eは実SPAと隔離サーバーを使い、HTTP・設定ストアはテスト用アダプターを経由する。以下はテストが検証する操作の棚卸しで、実行結果は別に記録する。 [Browser Mode 設定](../packages/ui/vitest.browser.config.ts) · [ギャラリー設定](../apps/server/playwright.components.config.ts) · [アプリE2E設定](../apps/server/playwright.config.ts) · [デスクトップ SPA fixture](../apps/server/src/tests/e2e/desktop-app/vite.config.ts)

| 対象 | 検証する操作と観測点 | 対応するテスト |
| --- | --- | --- |
| ナビゲーションと画面の初期化 | メニューの現在位置とフォーカス、狭い画面と短い画面のレイアウト、直接URL・F5のHTMLとhydration後の表示、SPA再訪時のリクエスト数 | E2E [app-nav](../apps/server/src/tests/e2e/app-nav.responsive.spec.ts) · [routes](../apps/server/src/tests/e2e/routes.responsive.spec.ts) · [route-reload](../apps/server/src/tests/e2e/route-reload.spec.ts) |
| 検索と履歴 | 絞り込み・解除、入力中のフォーカス、詳細から戻ったときの条件と結果、送信直後の遷移での状態保存 | E2E [search](../apps/server/src/tests/e2e/search.responsive.spec.ts) · [search-pro-dialog](../apps/server/src/tests/e2e/search-pro-dialog.responsive.spec.ts) · [search-history](../apps/server/src/tests/e2e/search-history.spec.ts) |
| キーボードとIME | パレット起動・フォーカス復帰、検索へ移動するショートカット、IME変換中のキーイベントで検索やパレットの操作が起きないこと、タグ候補挿入後の式 | E2E [interface-interactions](../apps/server/src/tests/e2e/interface-interactions.responsive.spec.ts) · [modern-web-guidance](../apps/server/src/tests/e2e/modern-web-guidance.spec.ts) · [danbooru](../apps/server/src/tests/e2e/danbooru.responsive.spec.ts) |
| オーバーレイと候補の選択 | メニューの矢印操作と起点へのフォーカス復帰、ダイアログのEscape、通常・仮想コンボボックスのタップとスクロール | Browser Mode [ビューアー操作メニュー](../packages/ui/src/tests/external-viewer-actions-menu.browser.test.tsx) · ギャラリー [ui-components](../apps/server/src/tests/e2e/ui-components.gallery.spec.ts) · [combobox-touch](../apps/server/src/tests/e2e/combobox-touch.gallery.spec.ts) |
| ライブラリ・ソースの選択 | グリッド・リスト共通の開く操作、修飾キーでの複数・範囲選択、タッチ選択、プレビューと選択の独立、コンテキストメニュー | E2E [interface-interactions](../apps/server/src/tests/e2e/interface-interactions.responsive.spec.ts) · [sources-source-media](../apps/server/src/tests/e2e/sources-source-media.responsive.spec.ts) · [desktop-spa](../apps/server/src/tests/e2e/desktop-spa.spec.ts) |
| 仮想一覧と位置復元 | 高速スクロール中のDOM数、仮想グリッドの再マウント・ページ描画と位置保持、DPRに応じた画像選択、詳細から戻るときのページ追加・再試行 | ギャラリー [ui-components](../apps/server/src/tests/e2e/ui-components.gallery.spec.ts) · E2E [scroll-restoration](../apps/server/src/tests/e2e/scroll-restoration.spec.ts) |
| 複製・移動・削除 | コピー先のキーボード選択、処理中の操作抑止、コピー・削除の失敗時に対象や宛先を保持、成功時の一覧とAPI結果 | Browser Mode [コピー・移動](../packages/ui/src/tests/move-copy-media-dialog.browser.test.tsx) · E2E [media-action-dialogs](../apps/server/src/tests/e2e/media-action-dialogs.responsive.spec.ts) · [search-workspace](../apps/server/src/tests/e2e/search-workspace.spec.ts) |
| 詳細とメタデータ編集 | タグの作成・辞書からの追加、関連付けのタブ間保持・破棄と保存後のF5、選択済み関連項目を外したときのフォーカス、お気に入りや評価の保存 | Browser Mode [タグ編集](../packages/ui/src/tests/media-tag-editor.browser.test.tsx) · [関連項目の選択](../packages/ui/src/tests/selected-relation-items.browser.test.tsx) · E2E [tag-dictionary](../apps/server/src/tests/e2e/tag-dictionary.spec.ts) · [media-detail-manager-config](../apps/server/src/tests/e2e/media-detail-manager-config.responsive.spec.ts) · [media-activity](../apps/server/src/tests/e2e/media-activity.spec.ts) |
| 画像・動画と関連メディア | 画像の拡大・パン・フォーカス復帰、動画の再生・シーク・ループ・全画面、関連メディアの一覧・再試行・履歴の保持 | ギャラリー [video-player](../apps/server/src/tests/e2e/video-player.gallery.spec.ts) · E2E [modern-web-guidance](../apps/server/src/tests/e2e/modern-web-guidance.spec.ts) · [related-media](../apps/server/src/tests/e2e/related-media.responsive.spec.ts) |
| AI検索とジョブ連携 | メディア種別に応じた操作、実CCIPの抽出と類似検索、実EmbeddingGemmaのテキスト・画像検索、ソース内検索から横断検索への引き継ぎ | ギャラリー [media-ai](../apps/server/src/tests/e2e/media-ai.gallery.spec.ts) · E2E [ccip-flow](../apps/server/src/tests/e2e/ccip-flow.spec.ts) · [embedding-search](../apps/server/src/tests/e2e/embedding-search.responsive.spec.ts) · [source-similarity-navigation](../apps/server/src/tests/e2e/source-similarity-navigation.spec.ts) · [video-ai](../apps/server/src/tests/e2e/video-ai.spec.ts) |
| ソース管理 | 未設定・空のソースからの操作、フォームでの作成・編集とF5後の反映、実SSE同期後の一覧更新、MCPから作ったソースの一覧表示とF5 | E2E [loading-recovery](../apps/server/src/tests/e2e/loading-recovery.spec.ts) · [source-management](../apps/server/src/tests/e2e/source-management.spec.ts) · [desktop-spa](../apps/server/src/tests/e2e/desktop-spa.spec.ts) · [realtime-preservation](../apps/server/src/tests/e2e/realtime-preservation.spec.ts) · [mcp](../apps/server/src/tests/e2e/mcp.spec.ts) |
| アップロードと取り込み | ファイル選択・破棄確認、複数ファイルの実送信、古いURLレスポンスの無視、別クライアントからの取消、取り込み待ちプレビュー後の選択とフォーカス、失敗ファイルを親ジョブから再試行 | E2E [sources-source-media](../apps/server/src/tests/e2e/sources-source-media.responsive.spec.ts) · [upload-draft](../apps/server/src/tests/e2e/upload-draft.spec.ts) · [import-review](../apps/server/src/tests/e2e/import-review.responsive.spec.ts) · [import-batch-targets](../apps/server/src/tests/e2e/import-batch-targets.spec.ts) |
| 読み込み・障害復帰 | 初回pending中のシェルとスケルトン、背景更新時の既存結果・入力、通信断からの復帰、タイムアウトや503後の再試行、空結果 | E2E [loading-recovery](../apps/server/src/tests/e2e/loading-recovery.spec.ts) · [scroll-restoration](../apps/server/src/tests/e2e/scroll-restoration.spec.ts) |
| リアルタイム更新 | 実source event後の一覧更新、SSE再接続後も開いているダイアログと入力・フォーカスを維持、モバイル検索での同じ保持 | E2E [realtime-preservation](../apps/server/src/tests/e2e/realtime-preservation.spec.ts) · [search-realtime-preservation](../apps/server/src/tests/e2e/search-realtime-preservation.responsive.spec.ts) |
| ジョブ一覧と詳細 | ページ追加、全件に対するフィルター件数、進捗更新中の行とフォーカス、バッチ詳細の幅別レイアウト、デスクトップ SPAでのリンクからの表示 | ギャラリー [jobs-layout](../apps/server/src/tests/e2e/jobs-layout.gallery.spec.ts) · E2E [jobs-infinite](../apps/server/src/tests/e2e/jobs-infinite.spec.ts) · [import-batch-targets](../apps/server/src/tests/e2e/import-batch-targets.spec.ts) · [desktop-spa](../apps/server/src/tests/e2e/desktop-spa.spec.ts) |
| 管理 | キャラクターのEnter保存失敗と復帰、作者訂正の競合、バッチ状態と順不同の応答、重複削除対象、クラスタリングの仮想化と再試行、バックアップのダウンロードと復元 | E2E [manager-controls](../apps/server/src/tests/e2e/manager-controls.responsive.spec.ts) · [author-correction](../apps/server/src/tests/e2e/author-correction.responsive.spec.ts) · [author-account-verification](../apps/server/src/tests/e2e/author-account-verification.responsive.spec.ts) · [manager-batch-progress](../apps/server/src/tests/e2e/manager-batch-progress.responsive.spec.ts) · [manager-state](../apps/server/src/tests/e2e/manager-state.spec.ts) · [character-clustering](../apps/server/src/tests/e2e/character-clustering.responsive.spec.ts) · [routes](../apps/server/src/tests/e2e/routes.responsive.spec.ts) · [data-transfer-restore](../apps/server/src/tests/e2e/data-transfer-restore.spec.ts) |
| 設定・統計 | 未保存の設定で言語変更を止めること、表示言語とデスクトップ SPAの接続切り替えをF5後に復元、ショートカット設定への導線、統計の期間変更・ドリルダウン・再試行 | E2E [i18n](../apps/server/src/tests/e2e/i18n.spec.ts) · [desktop-spa](../apps/server/src/tests/e2e/desktop-spa.spec.ts) · [interface-interactions](../apps/server/src/tests/e2e/interface-interactions.responsive.spec.ts) · [statistics](../apps/server/src/tests/e2e/statistics.responsive.spec.ts) |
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
| `desktop-spa` | 4→4 | Tauri用SPAのshared画面、preview/detail、source/import dialog。Webとは別entryを通るため維持。native desktop自体の検証ではない |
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
bun run test:e2e                                     # dev代表ケース → productionの代表幅
bun run test:e2e --changed                           # HEADからの変更に関係するテスト
bun run test:e2e --changed=develop --list            # developとの差分から対象を表示
bun run test:e2e --mode=smoke                        # devの代表ケースだけを確認
bun run test:e2e --mode=dev route-reload.spec.ts     # 編集中のspecのみ
bun run test:e2e --mode=production                   # productionの代表幅
E2E_MATRIX=1 bun run test:e2e --mode=production      # productionの全対応幅
E2E_FRESH=1 bun run test:e2e --mode=production       # 再ビルドし、推論に通常設定を使用
bun run test:e2e --mode=components                   # DB不要のブラウザー内コンポーネント
bun run test:e2e --mode=full                         # dev・productionとも全対応幅
bun run test:e2e --list                              # 通常の実行対象を起動前に確認
```

`bun run test:browser` は Chromium で `packages/ui/src` の `*.browser.test.tsx` を実行する。`packages/ui/` の変更をコミットすると、Husky の pre-commit でも実行する。初回は `bun run --cwd packages/ui playwright install chromium` でブラウザーを用意する。

dev の代表ケースは `@dev-smoke` で指定し、検索・詳細の直接URLとF5、SPA内の遷移、デスクトップ SPAの起動と再接続設定の永続化、実CCIP推論、SSE再接続を検証する。対象ファイルに別のケースを追加すると、productionと `--mode=dev` で検証できる。

spec・行番号・`--grep`・`--project` で絞り込める。モードを省略してspecを指定するとその対象をdevとproductionで実行する。代表的な画面幅をまとめて検証するには `bun run test:e2e --mode=dev --project desktop responsive-desktop responsive-390 responsive-768` を使う。スマートフォンの基準は 390 × 844 CSS px（DPR 3）で、320 CSS px は狭い画面での表示確認に使う。`bun run --cwd apps/server test` は引き続きserverのunit/integration、components、通常のアプリE2Eを順番に実行する。

通常は `*.responsive.spec.ts` の各ケースをデスクトップで1回実行する。操作や表示が変わるケースには `@320`、`@390`、`@768` を付け、その幅でも実行する。`@mobile-only` は通常390pxで実行し、`@desktop-only` はデスクトップに限定する。デスクトップ SPA専用の移行テストと共有検索は毎回実行する。外部ビューアーでは `@desktop-spa` を付けたハッシュ遷移・取り込み・認証のケースをデスクトップ SPAでも実行する。

`E2E_MATRIX=1` または `--mode=full` で各画面幅とデスクトップ SPAの共有テストを網羅できる。特定の幅やクライアントで再現したい場合は `--project=responsive-320` などで指定する。いずれもWebでは `@desktop-only` と `@mobile-only` の制限を維持する。デスクトップとデスクトップ SPAでは動きを減らす設定を使い、スマートフォンとタブレットでは通常のアニメーションで確認する。

結果は `apps/server/test-results/{dev,production,components}/results.json`、HTMLは `apps/server/playwright-report/{dev,production,components}/`。モード間で上書きしない。JSONの `stats.duration` と各test resultの `duration`、project名、statusで遅いケースを追える。各モードはそのモードの次回実行で上書きされるため、比較用レポートは実行前に別の場所へ保存する。

### 変更箇所からテストを選ぶ

`--changed` は作業ツリーと HEAD を比較する。ステージ済み・未ステージ・未追跡のファイルと削除を含む。比較先のコミットやブランチは `--changed=develop` の形で指定する。対象は `--list` でサーバーを起動せずに確認できる。

- spec だけの変更はそのファイルを実行する。デスクトップ SPA だけの変更は デスクトップ SPA プロジェクトに絞る。統計、Pixiv・Danbooru、キャラクタークラスタリングは[対応する画面とテストの一覧](../apps/server/scripts/e2e-changed.ts)を使う。
- 共有コードや影響範囲が不明な変更は広く実行する。ドキュメントだけの変更や差分がない場合は起動しない。対応表は画面やテストの追加に合わせて更新する。リリース前など、全件を確認するときは `--changed` を外す。
- 既定では該当するコンポーネント、次に本番アプリの順に実行する。両方が該当し `--project` や `--grep` を指定した場合は本番アプリを優先する。コンポーネントの絞り込みには `--mode=components` を併用する。spec のパスと `--changed` は併用できない。

### ビルドと推論の再利用

ローカルでは本番サーバーのビルドを `apps/server/node_modules/.cache/e2e-build/` に1世代保存する。ソース、設定、依存のロックファイル、ネイティブライブラリなどの入力が同じなら、隔離環境に成果物をコピーし、内容の一致を確認する。再利用時は `E2E production build cache hit` と表示する。DB、メディア、ユーザー設定は毎回作り直す。CI は毎回ビルドする。デスクトップ SPA は接続ポートを埋め込むため毎回ビルドする。

画像検索と動画AIに共通の静止画、複数の画面幅で同じ入力を使う検索では、テスト専用のローカルHTTPサーバーがEmbeddingGemma 2のCPU推論結果を実行中だけメモリに保持する。画像はバイト列のハッシュ、テキストは検索文で区別する。動画の代表サムネイルは静止画と別に推論する。ジョブの開始と完了、DBへの保存、検索、再読み込みは各テストで確認する。失敗した結果は再利用しない。

隔離したPGliteのE2Eでは、合成画像と動画サムネイルに対する画像トークン上限を280から70に下げる。実際のモデルと768次元出力を維持する。テキスト推論は通常の設定を使う。`E2E_FRESH=1` はビルド・推論の再利用を無効にし、画像トークンも通常の設定に戻す。全対応幅で独立して検証するには `E2E_MATRIX=1 E2E_FRESH=1 bun run test:e2e --mode=production` を使う。

### 並列実行と失敗時の調査

production は利用可能な CPU 数の半分（切り捨て、最小1・最大3）を既定のワーカー数とする。隔離ディレクトリの作成後、初期データの投入、Web のビルド、必要な場合は Tauri のビルドを並行して進める。Web のビルドは1回だけ行い、同時に動くワーカーごとにサーバー、PGlite、設定、メディア、SSE の同期対象を分ける。各サーバーの初回同期が終わってからテストを始める。Tauri は接続先をビルド時に固定するため専用のサーバーで直列実行する。

dev、Tauri 単独、単一のデスクトップ用 spec は既定で1ワーカー。メモリが少ない環境や並列時の挙動を比較したい場合は `bun run test:e2e --mode=production --workers=1` を使う。複数画面幅で走る spec はファイルを1つ指定しても並列実行できる。Pixiv の本番 Web テストは同じ画面幅の中でもケース単位で分担し、各ケースでブラウザーとモックを初期化する。

ローカルは失敗時のスクリーンショット、ブラウザーの診断情報、HTML・JSON レポートを保存する。動画とトレースは成功時にも収録の負荷がかかるため、CI と `E2E_RECORD=1` を付けた実行で失敗時に保存する。成功時の診断用スクリーンショットもCIまたは `E2E_RECORD=1` で取得する。トレースだけなら `bun run test:e2e --mode=production --trace=retain-on-failure` で有効にできる。

アプリE2E失敗時は `/tmp/solid-imager-e2e/<mode>-<uuid>/server.log` にビルドとメインサーバーのログが残る。追加サーバーのログは同じディレクトリの `worker-<parallelIndex>/server.log` にある。`parallelIndex` は JSON のテスト結果で確認できる。Tauri を起動しない場合、Web のワーカー0はメインサーバーを使う。成功した隔離環境は自動削除する。

## TanStack Oracles

通常の Vitest で生成ケース、固定の回帰ケース、判定器に誤った結果を渡す検査を実行する。

| 対象 | 観測する振る舞い | 残る検証範囲 |
| --- | --- | --- |
| [検索条件の正規化](../packages/core/src/domain/search/logic.oracle.test.ts) | 入れ子から未入力の数値条件を除き、`0` と明示的な空判定を保持する | SQL 実行での検索結果 |
| [検索モード変換とプリセットの復元](../packages/core/src/domain/search/conversion.oracle.test.ts) | 変換後の簡易検索を再構築して条件の意味を照合する。否定付きグループと複数キーワードの AND は既定のフォールバックで処理し、[旧形式セッションの回帰テスト](../packages/core/src/domain/search/session.test.ts)でも保持を確認する | 画面操作と DB 上の全文検索 |
| [CCIP の状態照会と親バッチ](../apps/server/src/tests/integration/ai/ccip-jobs.oracle.test.ts) | 同一ソースの単体・配列・旧形式のジョブ履歴を生成し、各投入後の API 応答を照合する。固定ケースで対象ゼロ、複数ソースの部分失敗、途中再開、未知の種別と不正入力も検証する | ベクトル取得と推論は模擬。2 接続での集計と確定は専用 PostgreSQL 試験で検証する |
| [ジョブの状態遷移](../packages/db/src/repositories/job-lifecycle.oracle.test.ts) | マイグレーションを適用した PGlite で、取得順、キャンセル、期限切れ、再取得、古い試行からの完了を照合する | 複数接続のロック競合は下記の専用試験で扱う |
| [ローカルメディア移動の障害復旧](../packages/application/src/tests/media-transfer-recovery.oracle.test.ts) | 一時ディレクトリの内容とリポジトリ境界の確定済みデータを照合する。ロールバック後の再試行、同名ファイル、コミット結果が不明な場合を含む | 一括・同時移動、リモートストレージ、HTTP エラーの表現 |
| [DB 検索とページング](../packages/db/src/repositories/media-search.oracle.test.ts) | 入れ子の条件、タグ、欠損値、ソース指定、同値を ID で並べたページと総件数を PGlite と参照モデルで照合する | ページ取得の間のデータ更新、タグ名のリダイレクト、照合順序 |
| [インポートバッチの再試行](../packages/db/src/repositories/import-batch-retry.oracle.test.ts) | 子工程の進行や再試行に対して、対象単位の親バッチ集計と成功済み工程の保持を PGlite で照合する | スキャン・アップロードの中断や、複数の DB 接続からの同時更新 |
| [TAR バックアップの再復元](../apps/server/src/tests/integration/backup-tar-replay.oracle.test.ts) | 同じ TAR を繰り返し復元し、パスごとの原本、メディア種別、タグ、復元先の ID と無関係な既存データを一時ディレクトリと PGlite で照合する | リモートストレージ。COPY と中断後の再実行は下記を参照 |

オラクルだけを実行する場合は `bun run test oracle.test` を使う。通常の Vitest と別に、リポジトリのルートから `bun run oracle:gaps` で変異テストを実行できる。Node 22.13 以降の 22 系、または 23.4 以降ではパッケージごとの `evidence.sqlite` を自動で再利用する。

- 通常は同じ入力・シードで再実行し、レポートと同じ場所にある `results.json` の `evidence.reused` と `computed` を見る。
- 同じコマンドに `--audit-reuse 1` を追加すると、再利用した変異をすべて再判定する。`audited` が 0 なら監査対象がない。`differed` に差異が出たら `--no-store` で読み書きを止めて再検査する。
- 実行時の環境変数も入力になるため、監査でも同じスクリプト名を使う。`bun run oracle:verify-reuse` は下記の検索条件から4変異を抽出し、通常・再利用・監査・キャッシュなしで判定が一致することを検査する。変異をすべて検出できるかは別途レポートで確認する。

既存のパッケージ単位の実行方法も使える。

```bash
bun run oracle:gaps --package packages/core --source src/domain/search/logic.ts --seed 7351 --contexts 2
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

### #619 の完了条件と移行記録

[要求の重複排除、複数ワーカー、転送・復元、移行の実測と再実行手順](jobs-619.md)を参照。

### 業務出力とジョブの確定（#619）

[Worker](../apps/server/src/infrastructure/jobs/job-worker.ts) は推論やファイル読み取りをトランザクションの外で実行し、書き込み処理だけをメモリに保持する。[終了処理](../packages/db/src/repositories/run-completion.ts) は試行番号・claim token・lease・取消を確認して行をロックし、業務出力と親の集計とジョブの確定を一緒にコミットする。書き込み後の再検査で実行権を失っていたら全体をロールバックする。再試行の予約時には出力を破棄する。確定結果が不明な通信断では二重に失敗を報告せず、lease による回収に任せる。

- [ベクトルのオラクル](../apps/server/src/tests/integration/ai/vector-admission.oracle.test.ts)は CCIP と EmbeddingGemma の保存前後の可視性、保存直後の例外、取消、回収、対象変更、保存中の期限切れを確認する。CCIP の一部失敗が終端になるときは成功分のベクトルと集計を同時に残す。旧形式の EmbeddingGemma 一括処理は 1 件ずつベクトルと再開位置を確定する。
- [メディア処理のオラクル](../apps/server/src/tests/integration/ai/job-output.oracle.test.ts)は実際のリポジトリを使い、推論・メタデータ抽出・画像生成を模擬する。自動タグ付けでは AI 関連付けの削除と再登録をまとめ、メディア処理ではメタデータ・抽出タグ・後続ジョブをまとめる。処理前後でソース、パス、DB 精度の更新時刻を照合する。取消や回収時には旧ワーカーからの通知も抑止する。
- CCIP とタグの一括投入では再開できるようページごとに実行権を検査して保存し、最終件数は投入ジョブの完了と一緒に保存する。
- サムネイルは試行ごとに描画を分け、公開直前に実行権と入力の変更を検査する。行ロックを保持して一時ファイルを rename する。rename 後に停止した場合はファイルが残り得る。DB とファイルシステムをまたぐ一括ロールバック、外部推論の実行回数、ほかの転送・復元処理での副作用の防止はこの試験の保証範囲に含めない。

```sh
ORACLE_SEED=619 ORACLE_RUNS_MULTIPLIER=4 bun x vitest run job-output.oracle media-processing-service tagging-service job-dispatch job-retry.oracle tagging-jobs thumbnail-generation download-jobs job-retry.test job-lease.oracle job-lifecycle.oracle import-batch-retry.oracle ccip-jobs vector-admission.oracle job-worker.test job-repository.test job-state-persistence embedding-jobs tag-dictionary.test migration-recovery --testTimeout=60000
bun run --cwd apps/server test:postgres-recovery
```

### 不正ジョブの終端処理と dispatch の網羅性（#619）

[Worker の入力スキーマ](../apps/server/src/infrastructure/jobs/job-payloads.ts)は `type` を識別子とする union で実行対象を定義する。[dispatch](../apps/server/src/infrastructure/services/job-dispatch-service.ts) の switch は残りの型が `never` になることを検査する。実行対象を追加するときは、分岐と[正常入力の例](../apps/server/src/tests/unit/application/services/job-dispatch-service.test.ts)を両方追加する。集計用の親、インポートの対象行、外部からの投入待ちの予約は Worker の実行対象から除外する。

- [不正入力のオラクル](../apps/server/src/tests/integration/ai/job-dispatch.oracle.test.ts)は未知の型、壊れた JSON 文字列、必須項目の欠落、不正な CCIP 配列、単体と配列の混在を組み合わせる。再試行の予約がなく、実行権が解放され、失敗の再報告で親の件数が増えないことを検証する。
- 子の処理開始前に失敗した場合は、単体は 1 件、CCIP 配列は要素数を親の合計の範囲で失敗に算入する。ほかの子が残っている間は親を閉じない。投入処理に失敗した場合は、全子の終了後に未処理分を失敗に含める。インポートでは DB の親子関係から対象を特定する。
- 一度に取得した正常なジョブが不正な文字列に巻き込まれないことを PGlite で確認する。[PostgreSQL 試験](../apps/server/scripts/rehearse-postgres.ts)では別接続から 2 件を同時に失敗させ、親の件数と状態を確認する。

```sh
ORACLE_SEED=619 ORACLE_RUNS_MULTIPLIER=4 bun x vitest run job-dispatch job-retry.oracle tagging-jobs thumbnail-generation download-jobs job-retry.test job-lease.oracle job-lifecycle.oracle import-batch-retry.oracle ccip-jobs vector-admission.oracle job-worker.test job-repository.test job-state-persistence embedding-jobs tag-dictionary.test migration-recovery --testTimeout=60000
bun run --cwd apps/server test:postgres-recovery
```

### ジョブの自動再試行（#619）

[再試行のオラクル](../apps/server/src/tests/integration/ai/job-retry.oracle.test.ts)は CCIP の一部失敗、再取得、旧試行の再報告、取消、上限到達を組み合わせ、子の状態・取得可否・親の件数を操作ごとに照合する。推論だけを模擬し、待機は試験 DB 内の期限を変更して再現する。

- CCIP と EmbeddingGemma のベクトル抽出、タグ辞書更新が対象。通信の一時障害、一部の HTTP ステータス、DB の直列化失敗・デッドロック・ロック取得失敗を[分類する](../apps/server/src/infrastructure/jobs/job-retry.ts)。複数の失敗は全件が一時障害のときだけ再試行する。対象消失、入力不正、未分類の例外、ファイル操作など対象外のジョブは自動再試行しない。
- 初回に加えて最大 3 回。DB 時刻から 5〜10 秒、10〜20 秒、20〜40 秒の範囲でランダムに待つ。予約と同時に実行権を解放し、`pending` のまま `available_at` まで取得対象から外す。この間も重複投入を防ぎ、親の失敗数には加算しない。手動再試行では `retry_count` をリセットし、累積の `attempt_count` は維持する。
- [移行](../apps/server/drizzle/20261213102101_job_retry_schedule/migration.sql)では既存行の期限は NULL、再試行回数は 0 になる。旧 Worker は期限を無視するため移行前に停止し、新版のみ再開する。[PostgreSQL 試験](../apps/server/scripts/rehearse-postgres.ts)では乱数のシードを固定し、待ち時間、二重予約、同時取得、取消を検証する。

```sh
ORACLE_SEED=619 ORACLE_RUNS_MULTIPLIER=4 bun x vitest run job-retry.oracle job-retry.test job-lease.oracle job-lifecycle.oracle import-batch-retry.oracle ccip-jobs vector-admission.oracle job-worker.test job-repository.test job-state-persistence embedding-jobs tag-dictionary.test migration-recovery --testTimeout=60000
bun run --cwd apps/server test:postgres-recovery
```

### ジョブの実行権と期限（#619）

[実行権のオラクル](../packages/db/src/repositories/job-lease.oracle.test.ts)は、取得、延長、期限切れ、取消、回収、再取得、成功・失敗の確定を生成する。別のジョブの token や古い token を現在の試行番号と組み合わせた場合も拒否し、各操作の戻り値と永続化された状態を照合する。期限切れは試験用 DB の期限を変更して再現する。

- 取得時に DB が行ごとに UUID の `claim_token` を発行し、`lease_expires_at` を DB 時刻の 1 時間後に設定する。Worker は 5 分ごとに延長する。進捗更新や取消要求による `updated_at` の変更は実行権を延長しない。
- 延長と終了確定は、実行中の行の ID・試行番号・token が一致し、行ロック取得後も期限内の場合だけ受け付ける。取消要求後の延長は拒否し、有効な所有者の終了報告または期限切れ回収で取消を確定する。回収・終了時には token と期限を消す。再取得時は新しい token が必要になる。
- [専用 PostgreSQL 試験](../apps/server/scripts/rehearse-postgres.ts)は東京とロサンゼルスのセッションで、同一行の競合回収、ロック待ち中の期限切れ、古い token の拒否を検証する。Worker の強制停止と DB 異常終了後も、新しい所有者だけが確定できることを確認する。
- [移行](../apps/server/drizzle/20261213100812_job_leases/migration.sql)では旧 Worker と新規投入を停止し、旧版と新版を混在させない。既存の実行中ジョブで両列とも NULL の行は、従来の更新時刻から 1 時間後に回収対象になる。進捗用の親行は除外する。手動での token 発行や一括再投入は不要。
- 延長を拒否された Worker は中断シグナルを送る。CCIP の一括投入と EmbeddingGemma の一括処理は途中で確認する。開始済みの外部推論やファイル操作の強制停止は保証しない。DB 出力の確定範囲は「業務出力とジョブの確定」を参照。

```sh
ORACLE_SEED=619 ORACLE_RUNS_MULTIPLIER=4 bun x vitest run job-lease.oracle job-lifecycle.oracle import-batch-retry.oracle ccip-jobs vector-admission.oracle job-worker.test job-dispatch-service.test job-repository.test ai-batch-targets job-state-persistence tagging-jobs embedding-jobs tag-dictionary.test migration-recovery --testTimeout=60000
bun run --cwd apps/server test:postgres-recovery
```

### 単体ベクトル抽出の投入と書き込み（#619）

[Oracles の回帰試験](../apps/server/src/tests/integration/ai/vector-admission.oracle.test.ts)は、同一 CCIP 要求の連続投入と、メディア変更後の旧結果の書き込みを修正前に検出した。手動・自動の投入、取得、取消、完了、回収、メディア更新の履歴を生成する。推論は実行せず、保存されたベクトルの値まで照合する。

- CCIP と EmbeddingGemma の単体要求では、種別、ソース、メディア、強制実行の有無、モデル名・バージョン・DB のメディア更新日時をキーにする。強制実行の省略は false と同じ。自動投入は重複時に追加件数を増やさず、API は既存 ID を返す。取消処理中の同一要求と実行中の同一要求にぶつかる手動再試行は競合を返す。
- 子ジョブは親ごとに集計する。別バッチの要求や異なる revision は統合しない。旧形式の revision 不明な行は legacy として分離する。旧 JSON 文字列形式は索引の対象外なので、移行前に処理を終える。複数メディアの配列、ソース単位のジョブ、任意の payload の統合はこの制約の対象外。
- ジョブからのベクトル保存は、同じトランザクションでジョブとメディアをロックし、試行番号、token、有効期限、実行状態、取消、ソース、対象と更新時点を確認する。新規の単体要求はマイクロ秒単位の revision も照合する。子ジョブでは推論前の日時をミリ秒単位で照合する。ジョブの終了確定は別トランザクション。タグやファイルの保護は別途検証する。

#### 移行前の確認

新規投入を止めて既存の処理を終え、worker 停止後に件数・容量・空きディスク・復元可能なバックアップを確認する。次の照会で旧形式と重複を確認する。重複時は要求元と処理結果を照合し、旧環境で処理を完了するか、不要と確認した要求を取消して履歴を残す。解消前に移行すると一意索引の作成で停止する。自動削除は行わない。

```sql
SELECT type, source_id, payload->>'mediaId' AS media_id,
       coalesce(payload->>'force','false') AS force,
       coalesce(payload->>'vectorRevision','legacy') AS revision,
       array_agg(id ORDER BY created_at, id) AS job_ids
FROM jobs
WHERE type IN ('extract_ccip_vector','extract_embedding_vector')
  AND parent_id IS NULL AND source_id IS NOT NULL
  AND status IN ('pending','in_progress')
  AND payload->>'mediaId' IS NOT NULL
GROUP BY 1,2,3,4,5
HAVING count(*) > 1;

-- 単体索引の対象外。配列は正常なチャンクになり得る。旧形式の文字列と区別する。
SELECT id, type, jsonb_typeof(payload) AS payload_type,
       jsonb_typeof(payload->'mediaIds') AS members_type
FROM jobs WHERE type IN ('extract_ccip_vector','extract_embedding_vector')
  AND parent_id IS NULL AND source_id IS NOT NULL
  AND status IN ('pending','in_progress') AND payload->>'mediaId' IS NULL;
```

移行セッションで `lock_timeout` を設定し、ロックを取得できなければ中断する。隔離 PostgreSQL 試験では別接続で jobs の読み取りロックを保持し、250 ms で SET LOGGED が失敗した後に行と永続性が元の状態であることを確認する。重複時のロールバック後は試験用の重複だけを除去して移行を再実行する。2 接続の同時投入、再取得後の新旧の出力競合、1 マイクロ秒の更新も検証する。

```sh
ORACLE_SEED=619 ORACLE_RUNS_MULTIPLIER=4 bun x vitest run vector-admission.oracle ccip-jobs.oracle job-lifecycle.oracle import-batch-retry.oracle migration-recovery job-state-persistence ccip-jobs.test embedding-jobs.test --testTimeout=60000
bun run --cwd apps/server test:postgres-recovery
```

### DB・ジョブ刷新の移行前検証（#949、2026-12-13）

Bun 1.4.5、TanStack Oracles 0.0.1、PostgreSQL 18.7、pgvector 0.8.6 で実施した。修正前のコミット `68495d3a` で検出した4件は、修正後の同じ試験で解消を確認した。専用テーブルへの切替は別途検証する。

| Issue | 実行した操作と判定 |
| --- | --- |
| [#952](https://github.com/hmjn023/solid-imager/issues/952) | 辞書更新を pending・実行中・再取得後に再送し、終端後だけ次を受け付けた。重なる ID 群の一括登録で入力集合と追加件数が一致した。旧試行の失敗・完了、取消後の期限切れを照合した。可変 payload の統合、外部ファイルや推論出力の書き込み防止は別途検証が必要。 |
| [#951](https://github.com/hmjn023/solid-imager/issues/951) | 順不同の完了、取消、重複通知、失敗工程の再実行とリポジトリ再生成後の集計が一致した。進捗記録前の dispatch 失敗でも親が終端になった。不正要求はリポジトリへ失敗を渡す地点からの検証。 |
| [#950](https://github.com/hmjn023/solid-imager/issues/950) | [専用試験](../apps/server/scripts/rehearse-postgres.ts)で、並行登録・排他取得、行ロック中の取得除外、子の作成失敗時の親のロールバック、取消と完了の競合を確認した。worker停止後の再取得は成功。DB異常終了と結果の型も修正後に再検証した。 |
| [#953](https://github.com/hmjn023/solid-imager/issues/953) | [移行前後の比較](../apps/server/src/tests/rehearsal/migration.ts)で11テーブルの全行と重複数を照合した。PostgreSQLの別DBへの復元、COPY中断後の再実行、移行後のPGliteバックアップ復元は成功。TARでは2件目の原本書き込みを失敗させ、再実行後に全バイト・タグ・無関係な既存行とIDを照合した。破損TARを拒否し、原本欠落も検出した。 |
| [#954](https://github.com/hmjn023/solid-imager/issues/954) | [共通driver](../packages/db/src/tests/job-drivers.ts)で参照モデルと現行実装を比較した。[誤りを含む比較対象](../packages/db/src/tests/job-drivers.test.ts)では重複・消失・旧結果を最初の不一致で検出した。#620・#621 の実装との比較は未実施。 |

#### 再実行

```sh
bun run check
bun run test
ORACLE_SEED=949 ORACLE_RUNS_MULTIPLIER=4 bun x vitest run job-lifecycle.oracle import-batch-retry.oracle backup-tar-replay.oracle job-drivers.test migration-recovery --testTimeout=60000
bun run --cwd apps/server test:postgres-recovery
```

修正後の全体は183ファイルで1,369件成功。上記の拡張試験は74件成功し、専用PostgreSQL試験も終了コード0。固定seedは14113、952、17103、27279。生成ケースの失敗時はOraclesが出力するseed、path、property、unitと縮小後の操作列を保存し、表示された再実行コマンドで確認する。

専用試験は通常のVitestから独立している。非rootユーザーでPostgreSQL 18のサーバー・クライアントツール、pg_trgm、pgvectorとループバックの待受が必要。pgvectorを別prefixに配置した場合は `TEST_PGVECTOR_PREFIX` で指定する。配下の `share/postgresql/extension/vector.control` の module_pathname は `vector` とし、`lib/postgresql/vector.so` を検索可能にする。試験環境がなければコマンドは失敗する。通常の接続URLは使わない。毎回新しい一時クラスタをSCRAM認証で起動し、data_directoryを照合する。終了時にそのクラスタを停止し、作成した一時領域を片付ける。

- 独立した2接続（各プール上限1）で同じ要求を登録。一方が行をロックしている間に他方の取得が空で返ることを確認し、解放後の同時取得が合計1件であることを確認する。
- 別の Bun プロセスを claim 直後、終了トランザクション内での出力直後、独立した試験用出力のコミット直後の 3 地点で強制停止する。終了トランザクションの途中なら未確定の出力が消え、再取得後に同じ主キーで 1 件だけ保存できることを確認する。期限切れを模擬し、試行2が取得でき、試行1の遅延確定が拒否されることを確認する。実GPU処理や実ストレージへの副作用は含まない。
- 20261122085957までのスキーマにデータを投入し、次の移行の途中でインデックス名を衝突させ、再実行と切り戻しを確認する。物理IDを含むDB比較と、復元先で新しいIDを採番するソースTARの比較は分ける。TARの検証範囲にjobs・CCIP・作者・キャラクターの完全復元は含めない。

#### 修正前の再現手順と修正後の確認

1. [#619](https://github.com/hmjn023/solid-imager/issues/619) のPostgreSQL異常終了。1件を登録・取得し、出力行のcommit後に専用DBを immediate 停止して再起動すると、旧UNLOGGEDテーブルではジョブだけが消えた。[永続化の移行](../apps/server/drizzle/20261213085729_durable_jobs/migration.sql)後は `relpersistence=p` を確認し、試行2で取得して旧試行の更新を拒否できた。
2. [PGliteのデータディレクトリ復元](../apps/server/src/tests/integration/migration-recovery.test.ts)では、旧版で親・完了済み・未完了の3行が0行になった。旧スキーマに投入後に実際の移行を適用してから取得したバックアップでは、別インスタンスに3行とも復元できた。
3. Bun.SQLで `finishAttempt` にオブジェクトを渡すとJSON文字列が保存されていた。シリアライズした値をtextとして渡し、DB側でjsonbに変換する。オブジェクトの型と配列・数値・真偽値・文字列・nullの往復を確認した。
4. [#775](https://github.com/hmjn023/solid-imager/issues/775) のTARでは、2件中1件を削除した状態で画像付きエクスポートが失敗することを確認した。不完全な旧TARは書き込み前に拒否する。`images/` がないTARはメタデータのみとして扱い、復元先に全原本がある場合だけ受け付ける。内容のチェックサム照合や、書き込み途中でのファイルシステム全体のロールバックは含まない。

運用時はジョブの受付・処理を止め、既存行を論理バックアップしてから移行する。`SET LOGGED` はテーブルの書き換えを伴うため、メンテナンス時間と空き容量を確保する。移行前に失われた行や旧バックアップに含まれない原本は復元できない。既存の文字列型の結果には正当な文字列も含まれるため、一律の変換は行わない。

移行PRでは各 `jobDrivers` の `jobs` と並べて移行先のdriverを登録し、別DBで同じ履歴を実行する。物理IDは論理入力に、時刻は開始・終了の有無に変換し、試行番号・結果・集計を維持する。仕様差は根拠となるIssue、変更前後の期待値、固定回帰ケースを記録する。上記の再現ケースが解消し、未説明の差分がゼロになり、移行先の復元・切り戻しが通るまで該当範囲の切替を保留する。

## 2026-12-13 の計測

### 5分を目標にした見直し

対象は `bun run test:e2e --mode=production` の起動から終了まで。モードを省略した場合は、これに先立って dev のスモークテスト10件も実行する。

同じ端末で本番ビルドを新規作成し、3ワーカーで実行した。Playwright の JSON レポートの `stats.duration` は696.7秒から282.5秒と303.1秒に短縮した。2回の平均は約4分53秒で、実行する組み合わせを絞った効果も含めて約58%短縮した。両方とも245件すべて初回成功、スキップ・再試行ともに0件だった。2回目はCCIPの右クリック操作を仮想スクロールの行が表示されてから行うように変更した。

| 実行内容 | 見直し前 | 見直し後 |
| --- | ---: | ---: |
| 画面幅とクライアントの重複を除いたシナリオ数 | 238 | 226 |
| 全対応幅での実行数 | 506 | 483 |
| 通常の実行数 | 506 | 245 |
| 新規ビルドの経過時間（起動・終了を含む） | 11分37秒 | 4分42秒、5分3秒 |
| ビルド再利用時の経過時間 | 未計測 | 4分33秒 |
| 初回成功 | 503/506 | 245/245 |

通常実行と全対応幅の `--list` をファイル・位置・テスト名で比較し、見直し後の226シナリオがすべて通常実行に含まれることを確認した。画面幅やクライアントごとの組み合わせは減っている。リリース前などに全組み合わせを検証する場合は `E2E_MATRIX=1` を使う。

- TAR形式の選択、メニューの表示、コピー・移動ダイアログの確認を、実際に復元やファイル操作を行うテストにまとめた。移動ダイアログでキャンセルするだけのケースは省いた。
- 検索で同じエラー表示になる通信失敗をタイムアウトで代表し、HTTP 503とオフラインからの復帰は別々に検証する。スクロール位置の復元は検索一覧でブラウザーの「戻る」、ソース一覧で画面内の「一覧に戻る」を使う。
- 一括処理の進捗は4種類とも再読み込み後に確認し、画面を往復した際の復元はベクトル抽出に集約した。画像と動画の実モデルによる検索、Tauriの接続切り替え、SSEの再接続は残した。
- 4並列では直接アクセスの表示時間が3件で基準を超えたため、基準はそのままに最大3並列とした。

最初のテストが始まるまでの時間は23.9秒と24.0秒だった。HTML検査、ページの読み込み、操作準備の待機を並行化した後のソース一覧は1回目の計測で初回表示1,208ms、再読み込み674ms。5分は同じ端末で単独実行した場合の目安とする。別に計測した dev スモークは10件成功で91.3秒かかった。両モードを順に実行する通常コマンドの所要時間は、これらを合算すると約6分14秒〜6分34秒となる。

ビルド再利用の初回計測では、スクロール復元時の閲覧記録に通信エラーが発生した。詳細画面を離れる前に記録の完了を待つようにした。仮想スクロールで画面外の行が消える際は、サムネイル取得の中断をこのテスト内で許容し、戻った位置で選択した画像の表示と読み込みを確認する。修正後は2経路が各3回成功し、続く本番ビルド再利用時の通し実行では起動まで17.0秒、全体272.9秒で245件すべて初回成功した。

### 同じ506件での比較

`bun run test:e2e --mode=production` を同じ端末で変更前後に各1回実行した。どちらも新規ビルド、3ワーカーで、ファイル名・テスト名・プロジェクト名の組み合わせは506件すべて一致した。前回はほかの検証と時間帯が重なり、今回は単独で実行したため、負荷の差も含む参考値となる。

| Playwright の JSON レポートで比較した項目 | 前回 | 今回 |
| --- | ---: | ---: |
| 起動・終了を含む全体の経過時間 | 13分25秒 | 11分37秒 |
| ワーカーごとの最終ケース終了時刻の差 | 47.8秒 | 2.2秒 |
| Pixiv 120件の延べ実行時間 | 413.0秒 | 339.1秒 |
| EmbeddingGemma 画像検索4件の延べ実行時間 | 275.6秒 | 110.0秒 |
| 動画AI 1件の実行時間 | 95.3秒 | 94.1秒 |
| 初回成功 | 498/506 | 503/506 |

いずれもスキップ・自動再試行は0件。延べ実行時間には並列で動いた時間も重複して含まれる。動画AIはモデルごとに画像と動画のジョブをまとめて登録したが、経過時間の差は小さかった。

今回失敗した動画コントロール、Tauriの接続切り替え、一覧に戻った後の履歴の3件は、検索結果や先読みの完了前に画面が切り替わる競合を修正した。関連する音声テストを加えた4件を各2回、同じ条件で2セット実行した。新規ビルドでは47.7秒、サーバービルドの再利用時は33.6秒で、両方とも8件すべて成功した。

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
