# ジョブの登録と実行

## 新規バッチ

タグ付け、EmbeddingGemma、CCIP、サムネイルの一括操作は [queueFixedBatch](../../packages/backend/src/services/ai-batch-targets.ts) を通す。Web とデスクトップで同じ経路を使う。DB の移行状態によって登録方法を切り替えない。

[createFixedMediaBatch](../../packages/db/src/repositories/batch-runs.ts) が親、対象、工程をひとつのトランザクションで作る。対象を確定した後で増えたメディアは次のバッチで処理する。対象がゼロなら受付時点で完了する。以前の配布単位を指定する API の batchSize は、対象固定バッチの並列数には影響しない。

ダウンロードを含む一括取込では登録時点でメディア ID が決まっていない。取込対象と保存したメディアを対応づけ、準備処理の確定時に後続の AI 工程を登録する。

## 実行と結果確定

[checkpointJob と withClaimWrite](../../packages/backend/src/jobs/claim-guard.ts) は実行権を確認して、アップロード入力、ダウンロード保存先、動画の登録位置を記録する。入力ファイルの期限が切れた場合は、共通の完了処理がアップロードを再送待ちに戻す。ファイルの保持・削除は確定した結果に従う。エクスポートは試行ごとに別のファイルを作り、完了時に成果物を登録する。

取り込み後のメタデータ抽出とサムネイル作成、タグ付け、CCIP は [processMediaTicket](../../packages/backend/src/jobs/media-tickets.ts) を通し、単独実行と同じ処理関数で計算する。自動再試行の可否は [shouldRetryJob](../../packages/backend/src/jobs/job-retry.ts) と DB で検査する。外部への書き込みを伴う処理は一律に再実行しない。


- [inferenceStages](../../packages/core/src/domain/jobs/import-batch.ts) に工程順、設定、モデルを共有する領域処理、親の種類を定義する。取込の依存関係、ワーカーの処理順、ジョブ一覧、モデル解放判定が参照する。
- [JobWorker](../../packages/backend/src/jobs/job-worker.ts) が実行枠を管理する。初回アップロードとディレクトリ登録も、予約した行を取得した後はワーカーと同じ [JobExecution](../../packages/backend/src/jobs/job-execution.ts) で実行する。クライアントが入力を持つ初回分は、その場で結果を返す。通常のジョブと複数画像を処理する枠は [executeJobGroup](../../packages/backend/src/jobs/job-group.ts) で実行する。各ジョブに取消、リース、結果、後始末がある。複数件の一括確定に適さない場合も、計算済みの出力を個別に確定する。
- [processJob](../../packages/backend/src/services/job-dispatch-service.ts) が検証済みの入力を処理関数に渡す。ジョブの出力は JobOutput.write で完了と同じトランザクションに書く。通知は確定後に行う。コミットの成否が不明なときは再度失敗を書き込まず、リース回収に委ねる。
- [processingState](../../packages/db/src/repositories/processing-state.ts) がメディアと領域の要求、取得、リース更新、差し替え、結果確定、再試行、期限切れ回収を管理する。対象ごとに入力版の検証方法と保存先を指定する。[executeAttempt](../../packages/backend/src/jobs/attempt.ts) が全工程のリース更新と後始末、単独工程の失敗分類を管理する。親付きのメディア工程は親子ジョブの実行権と結びつけ、二重に枠を消費しない。

## 同じ画像への重複要求

AI 枠を取得する際に、ソース、工程種別、メディア ID が同じ単一画像ジョブを同時に取得しない。すでに実行中の行と、今回取得する候補内の重複を両方確認する。バッチごとに対象と進捗を保持するので、片方の取消や失敗がもう片方に伝播しない。

後続の要求は先行処理が確定してから、現在の画像と保存結果を照合する。Gemma は同じモデル・版・更新日時なら結果を再利用する。明示的に再抽出を指定した場合や更新日時が変わった場合は再計算する。バイト列が同じ別メディア ID は別の対象になる。

## 検証

- [共通の実行処理と再試行](../../apps/server/src/tests/integration/ai/job-retry.oracle.test.ts)
- [アップロード再送とダウンロードの中断復旧](../../apps/server/src/tests/integration/import-checkpoints.oracle.test.ts)
- [動画の登録位置と再開](../../apps/server/src/tests/integration/media/video-recovery.oracle.test.ts)
- [エクスポート成果物の確定](../../apps/server/src/tests/integration/ai/transfer-output.oracle.test.ts)
- [メディアと領域のリース、再試行上限、古い実行権の拒否](../../packages/db/src/repositories/media-processing-state.oracle.test.ts)
- [保存済み CCIP の分割と集計](../../apps/server/src/tests/integration/ai/ccip-jobs.oracle.test.ts)
- [保存済み Gemma のカーソルと入力変更](../../apps/server/src/tests/integration/ai/vector-stamp.oracle.test.ts)

- [取得の競合、取消、失敗後の解放](../../apps/server/src/tests/integration/ai/vector-admission.oracle.test.ts)
- [結果確定、後続ジョブ、エンコーダーの呼び出し回数](../../apps/server/src/tests/integration/ai/job-output.oracle.test.ts)
- [対象の固定と再開](../../apps/server/src/tests/integration/fixed-batches.oracle.test.ts)

既存 DB に配布途中のジョブやカーソルが残っている場合の扱いは [実行データの移行と復旧](../operations/run-cutover.md) を参照。
