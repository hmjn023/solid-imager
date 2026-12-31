# #621 実行データの移行と復旧

現在の新規受付と実行経路は [ジョブの登録と実行](../architecture/job-execution.md) を参照。

初期運用はサーバー1台。DBを更新した直後は受付も実行も旧版が権限を持つ。自動昇格は行わない。移行先と旧版の照合、バックアップの復元確認、切替作業を環境ごとに記録する。

## 型別の移行先

[型と保存先の一覧](../../apps/server/src/infrastructure/jobs/run-inventory.ts)はワーカーの入力と親型を型検査し、[実DBのテスト](../../apps/server/src/tests/integration/run-authority.oracle.test.ts)は全型の物理テーブルを確認する。

|元の型|作成・再投入|実行・重複判定|保存先|再取得・通知|
|---|---|---|---|---|
|import_request|imports-router|承認または取消。入力ハッシュごとに保留1件|import_requests|imports.listPending、取り込み一覧|
|downloadImage|download-jobs、import-queue-service|一般枠。受付IDから予約IDを導出、宛先ごとにURLを照合|download_runs|jobs、取り込み進捗|
|import_upload、import_register|import-submission、import-submission-retry|予約時の所有者、再開時は一般枠。期限切れの入力は再指定|submission_runs|jobs、取り込み対象一覧|
|import_batch_parent、batch_embedding_parent|import-batch、embedding-jobs|親は取得対象外。子から集計|batch_runs|jobs.targets、取り込み・検索管理|
|bulk_tagging_parent、batch_ccip_parent、thumbnail_generation_parent|ai-router、thumbnails|切替前後とも新規分は対象固定。完了済み項目を再実行しない|batch_runs|jobs.activeBatches、管理画面|
|import_batch_target|import-batch、embedding-jobs、ai-batch-targets|親と工程の中間行。対象IDと工程で重複防止|batch_items|jobs.targets、項目別の状態|
|bulk_tagging_dispatch、batch_ccip_dispatch、extract_embedding_batch|旧ai-router、旧embedding-jobs|未完了分は起動時に対象固定バッチへ変換。終了履歴は照合用に保持|batch_dispatch_runs|jobs、旧バッチの進捗|
|processMedia、generate_thumbnail|media-processing-service、thumbnails、maintenance-service|一般・サムネイル枠。メディア・版・サイズで照合|media_runs と media_processing_states|jobs、ソース更新|
|領域CCIP・Gemma2|region-vectors|AI枠。領域とモデル別に実行権を管理|region_processing_states|メディアの処理状況|
|region_tagging（PixAI・旧複合ジョブ）|region-tagging|AI枠。領域ID、版、抽出モデルと取消状態を照合|region_runs|jobs、人物領域|
|auto_tagging、extract_ccip_vector、extract_embedding_vector|media-tasks、ai-router、各バッチ|AI枠。入力版、force、親、メディアを照合|media_runs と工程別状態・出力|jobs、AI管理|
|source_export、source_restore|sources-router|同一ソース直列、エクスポート枠1。入力と成果物の所有者を照合|source_transfer_runs|jobs、成果物API、ソース管理|
|character_clustering、tag_dictionary_refresh|character-clustering-job-service、tag-dictionary-repository|実行ID、辞書更新は同時1件|maintenance_runs|jobs、文字・辞書管理|
|sync_lancedb、sync_lancedb_full、sync_lancedb_delta|現行の生成経路なし|見つけたら移行停止。#638で扱いを確認|未分類のまま保全|管理者が旧DBを確認|
|ディレクトリ同期|file-watcher-service、directory-sync-service|ソースごとの期限付き取得。変更世代と取得時点を照合|source_sync_runs、source_sync_changes|sources、source-sync-status|

共通の読み書きは active_runs を経由する。既存APIとイベント名は維持し、ジョブ一覧・詳細・対象・ソースの再読込で状態を取得する。SSEの再送に完全性はない。複数サーバー運用には永続的な通知経路が必要。メディアの単独処理と既存予約の関係は [#619](../jobs-619.md) を参照。

## 実行コードと移行用スキーマ

通常の処理とテストは `@solid-imager/db` の `activeRuns` を使う。Drizzle Kit は [移行用の入口](../../apps/server/drizzle-schema.ts) から旧表の定義も読み込む。旧表を通常のスキーマから外しても、物理削除を生成する必要はない。移行用の入口を通常の処理で使うと `bun run lint:boundaries` が失敗する。

メディア処理は検証済みの入力と設定に基づいて対象・処理種別・強制実行・後続処理を決める。単独ジョブの再試行では失敗時の試行回数と対象の版を照合する。専用テーブルでは一意インデックスの名前が変わるため、同等の処理が実行中なら旧表と同じく API は CONFLICT を返す。

退避後の回帰テストには `retireTestJobs` を使う。旧配布データの変換、未分類の型、移行と復旧のテストは旧表がある状態から始める。PostgreSQL の並行再試行は `bun run --cwd apps/server test:postgres-recovery` で切替前と退避後の両方を確認する。

[実行操作の型](../../packages/core/src/domain/jobs/run-ports.ts) は登録、取得・リース、完了、取消・照会、バッチに分けている。サービス登録経由のハンドラーには RunOperations、ワーカーには RunWorker を渡す。成果物の保存処理は同一トランザクション内で PublicationQueue の3操作だけを呼び出せる。

## 対象固定バッチの照合

EmbeddingGemma、タグ付け、CCIP、サムネイルは登録時に対象を確定する。再試行では失敗・取消済みの対象だけを再開する。

バックエンドは起動時とリース回収後に [migrateSavedBatches](../../packages/backend/src/services/ai-batch-targets.ts) を実行する。親ごとにロックし、実行中の子があれば次の回収まで待つ。旧形式の処理を実行するワーカーはない。終了済みのバッチは履歴として保持する。

- Gemma は親 ID を保持し、カーソルより後だけを登録する。
- タグ付けと CCIP は配布済みの画像を除き、未完の配布要求があれば残りの対象を確定する。親のない複数画像の CCIP 要求も同じ ID の親と画像別の工程に変換する。サムネイルは保存済みの対象だけを移す。
- 画像別の結果が残っていない Gemma の処理済み範囲と CCIP の終了済みチャンクは、親の checkpoint に集計として残す。この分は個別再試行できない。
- カーソルや入力を解釈できない場合は、その親の変換をロールバックし、元の入力を残して失敗として記録する。

切替前に `inconsistentBatches` を確認する。対象固定バッチでは終了済みの親も含め、対象メディアの重複、各項目に対応する工程の件数・種類・ソース・入力ID・状態、親の集計値を照合する。件数が0以外なら切替を止め、復元先の `active_runs` で親から `parent_id` を2段たどって対象と工程を調査する。入力が配列になっている古い工程など、不整合のある履歴は自動修復しない。

## 停止と照合

1. サーバー、CLI、監視、ワーカーの書き込みを停止し、実行中の処理を完了させる。期限切れの取得は旧環境の復旧処理で解消する。DB、入力ファイル、成果物を一緒に保全し、一時環境で復元する。PGliteは全接続を閉じてデータディレクトリ全体をコピーする。旧行の複製、索引、アーカイブの空き容量を確保する。
2. 接続先を確認する。以下は apps/server で実行する。PGlite は DB_HOST=pglite と絶対パスの PGLITE_DATA_DIR を明示する。マイグレーション後に旧版と新版のサーバーを混在させない。特に旧ファイル監視は同期のリースを取得できない。
3. 下記の世代番号は初回の例。毎回 inspect の epoch に合わせる。runtime の inventory は型別に全件と未完了件数を示す。unclassified があれば停止し、由来と保存方針を確認する。unknown を別の型に読み替えない。

```sh
bun run db:migrate
bun scripts/run-cutover.ts imports inspect
bun scripts/run-cutover.ts runtime inspect
bun scripts/run-cutover.ts runtime prepare --writers-stopped 0
bun scripts/run-cutover.ts runtime inspect
```

prepare は全行を旧版から再構成する。以後は旧版の変更が同一トランザクションで複製される。観測を挟む場合は旧権限のまま新版サーバーを再開し、切替前に再停止する。diff の全項目と inconsistentBatches が0件であることを確認する。差分のある状態で昇格しない。

```sh
bun scripts/run-cutover.ts imports activate --writers-stopped 0
bun scripts/run-cutover.ts runtime activate --writers-stopped 1
bun scripts/run-cutover.ts runtime inspect
```

受付は独立して切替可能。重複した旧IDは代表IDに紐付ける。不正入力、失敗、既存予約の疑いは blocked として隔離し、管理者が blocked_reason と件数を確認する。入力やアーカイブに Cookie が含まれ得るため、内容をログに出さない。

実行系はダウンロード、対象、後続処理の親子関係と取得枠を保つため同一トランザクションで切り替える。個別の部分昇格はサポートしない。実行ID、親ID、再試行日時、試行回数、結果、成果物を維持する。旧テーブルを空にし、旧クライアントの書き込みを拒否する。中断時は inspect でコミット済み世代を取得してから再開する。

## 移行記録の保存

apps/server で下記を実行する。PGlite はサーバー停止中に限る。切替前、prepare 後、退避後、複製での切り戻し後に別々のファイルへ保存する。定期的な観測でも同じ形式を使える。

```sh
LOG_LEVEL=silent bun scripts/run-cutover.ts runtime audit > "audit-$(date -u +%Y%m%dT%H%M%SZ).json"
```

1. runtime.inventory で型、移行先、総数、未完了数を照合する。unclassified があれば分類するまで停止する。imports.receipts と sync の未処理件数、取得中のソース数も記録する。
2. prepare 後、各権限の切替前に runtime.diff と imports.diff の missing、extra、changed、および runtime.inconsistentBatches がすべて 0 であることを確認する。専用テーブルへの切替後の null は照合対象外を表す。
3. 退避後は runtime.storage.retired と両方の authority を確認する。archive は過去の切替分も含む。family と切替時の epoch ごとに集計し、退避前の型別件数と照合する。複製での切り戻し後にも件数と差分を再確認する。

記録は同じトランザクションのスナップショットから作成し、入力や結果を含めない。PostgreSQL の累積統計は反映に時間がかかるため、以下の観測条件も確認する。

## 旧表の退避と観測

両方の切替が済み、バックアップの復元を検証したら、旧名への依存を検出するために空の旧表を退避できる。まず複製環境で試す。退避中に旧版バイナリを起動したり、`jobs` を参照するマイグレーションやスキーマ同期を実行したりしない。旧名を使う処理はエラーになる。CLIは退避を自動実行しない。

サーバー、CLI、監視、ワーカーを再停止し、同期と取得中の作業を排出する。両系統の authority が dedicated、inconsistentBatches が0であることを確認する。次の例の2は runtime の最新 epoch に置き換える。

```sh
bun scripts/run-cutover.ts imports inspect
bun scripts/run-cutover.ts runtime inspect
bun scripts/run-cutover.ts runtime retire --writers-stopped 2
bun scripts/run-cutover.ts runtime inspect
```

退避では旧表が空であること、active_runs の参照先と権限の一致を検査し、排他ロック下で public.jobs を public.retired_jobs に改名して世代を進める。接続競合や中断時は inspect で世代と storage.retired を確認する。退避後は旧表の行を読まずに runtime inspect で統計を取得できる。読み取り失敗を含めて調査するため、クライアント側のエラーとDB監査ログも保管する。

- 退避時の検査による読み取りが統計に反映されてから、時刻、epoch、storage.relationId、scans、writes、startedAt、statsReset、tracking を記録する。scans はシーケンシャルスキャンとインデックススキャンの合計、writes は挿入・更新・削除行数の合計。
- tracking が off、統計欠落、再起動、統計リセット、表の差し替え、カウンターの増減がある場合はゼロアクセスの根拠にしない。PGlite のプロセス再起動をまたぐ記録には別途監査ログが必要。失敗したSQLや0行の更新は統計だけでは検出できない。
- 退避後に問題があれば次節の runtime rollback を実行する。旧名を手動で作成しない。退避から戻す場合も表名の復元、現行行の書き戻し、権限の切り戻し、差分照合は同じトランザクションで行う。

## 切り戻しと廃止条件

再停止し、実行・同期を排出後、切替と逆の順で戻す。切替後の新規行や完了状態も書き戻す。旧アーカイブだけを上書き復元すると新規行を失う。旧形式で再承認されないよう、未承認の重複別名と隔離行は失敗扱いとする。取消済みの受付は旧版の削除仕様に合わせる。

```sh
# 退避後の初回例は3。退避前は2。必ず inspect の現在値を使う。
bun scripts/run-cutover.ts runtime rollback --writers-stopped 3
bun scripts/run-cutover.ts imports rollback --writers-stopped 1
bun scripts/run-cutover.ts runtime inspect
bun scripts/run-cutover.ts imports inspect
```

退避後の統計基準値を取得してから連続14日間は切り戻し可能な状態を保つ。復元可能なバックアップと legacy_run_archive は少なくとも観測終了まで保管する。旧表の行数だけでは読み取りゼロを証明できない。切替直後の統計基準値、監査ログ、統計リセット・再起動の有無、各日の読取・書込差分を環境ごとに記録する。観測が欠けた場合は期間を取り直す。旧版照合や復元テストは複製環境で行う。

#621 の物理削除条件は環境ごとに判定する。運用DBの型別照合、旧表の未完了行ゼロ、#620の展開、全経路の移行、実測記録、切り戻し期限の経過を確認する。互換リポジトリ、旧表を使う受付・復旧コード、スキーマ公開、旧テストと直接SQLの参照を除去し、型検査と復旧試験を再実施する。全条件を満たしてから別PRで削除マイグレーションを作成する。
