# メディア処理の現在状態（#620）

## 導入状況

今回のマイグレーションは空の `media_processing_states` と制約・索引を追加する。
既存の `jobs` と業務データは保持する。親を持たない通常の登録は [requestMediaProcessing](../apps/server/src/infrastructure/jobs/media-tasks.ts) で対象工程を同じトランザクションに登録する。
JobWorker は既存の並列数管理の中で、metadata を一般枠、thumbnail を専用枠、tagging と ccip を対応する AI 処理の順番で取得する。
未移行のメディアに行がないことから成功・失敗を推測しない。

各行はローカルメディアと工程の組を主キーに持つ。メディア削除時は外部キーで連動削除する。
再起動後は `mediaProcessing.list(mediaId)` で完了済みの版、要求中の版、状態、試行数、次回実行時刻、直近の失敗理由を取得できる。
入力にはローカルパスがあるため、公開APIには必要な進捗項目のみを返す。

## 入力と revision

[入力スキーマ](../packages/core/src/domain/processing/schemas.ts) が定める順でオブジェクトを再構築し、
余分なキーを拒否する。配列は評価順を保つ。JSON.stringify の空白なしの結果を UTF-8 で SHA-256 に渡し、小文字の16進文字列にする。
DBのJSONキー順、試行回数、処理時刻はハッシュに影響しない。

共通の入力はメディアID、ソースIDとルートパス、ファイルパス、メディア種別、サイズ、DBの更新日時をマイクロ秒精度で表すepoch文字列、工程の設定。
同一サイズかつ同一更新日時のファイル差し替えは検出できない。全工程で kind と schemaVersion を含め、抽出仕様変更時はバージョンを上げる。

| 工程 | 追加の入力 |
| --- | --- |
| metadata | positiveNodeTypes、negativeKeywords、negativeTags |
| thumbnail | directory、size、quality |
| tagging | model、modelRevision、provider、device、threshold |
| ccip（全画像） | model、modelRevision、provider、device、embeddingVersion、dimensions |

PixAI の threshold が null の場合は推論エンジンの既定値を使用する。modelRevision は実装版と接続先のハッシュで、URL 自体は保存しない。同じ接続先でモデルの重みだけを更新したときは実装版の更新が必要。ワーカーは推論前後に設定の世代を照合する。途中で接続先を変更して元に戻した場合も結果を破棄する。完了済みの全件を設定変更だけで再走査する処理は未実装。

## ワーカーの契約

1. request は同じ版なら処理中・完了・失敗を含めて現在状態を返す。欠損補修や明示的な再処理で refresh を指定すると、同じ版の ready と親の管理下にない failed を再投入できる。版が変われば前回の completedRevision を残し、旧トークンを破棄して pending に戻す。
2. claim は実行可能な行を FOR UPDATE SKIP LOCKED で取得する。DB時刻から1時間の期限を設定し、heartbeat で延長する。処理中の識別には要求版と試行ごとのトークンを使う。
3. complete はソース、メディア、処理状態の順にロックし、版・トークン・期限と現在の入力を検証する。元ファイル情報が変わっていれば新しい入力を再要求する。DB出力はコールバックが受け取るトランザクションに書く。ready 更新時の再検証に失敗した場合は出力もロールバックする。サムネイルは試行別の一時ディレクトリで大小を生成し、メディアと状態のロック中に入力を再確認して各ファイルを rename する。DB の確定時に thumbnail_token を保存する。ファイルシステムとDBにまたがる単一のトランザクションはないため、大小の切り替え途中には短時間のずれがあり得る。公開時には直前のファイルと候補へのハードリンクを保存し、処理終了時、起動時、次の公開のバックアップ作成前に確定トークンを照合する。未確定なら候補と同じデバイス・inode の出力だけを復元する。このためキャッシュにはハードリンクと同一ファイルシステム内の rename が可能なディレクトリを使う。
4. 再試行可能な失敗と期限切れは、5秒・10秒・20秒にそれぞれ1倍以上2倍未満の乱数を掛けて待つ。4回目の失敗、または再試行不可の失敗は failed とする。手動 retry は一致する要求版の failed 行だけを初期化する。

## 移行対象

| 入口 | 現在の動作 |
| --- | --- |
| 親なしの登録・アップロード、コピー・移動時の登録、監視による更新 | metadata と thumbnail、設定で有効な画像・動画の tagging と ccip を要求する。EmbeddingGemma は従来のキューに投入する |
| 起動時の欠損補修 | 旧 processMedia やサムネイルジョブが担当中の処理を除外し、欠けている工程を要求する |
| サムネイルのキャッシュミス | thumbnail だけを要求し、実行中の同じ要求は共有する。動画推論の同期要求はバックグラウンドの補修に加えて1枠を利用できる |
| CCIP 状態照会 | 新しい処理状態と既存ベクトル・旧ジョブを照合する。新しい処理に架空の jobId を付けない |
| 親付きインポート・再投入、ディレクトリ同期、一括タグ付け・CCIP・サムネイル生成 | 対象・取消・再試行は既存の親子ジョブで追跡する。ワーカーが実行するときに各メディアの工程を取得し、業務出力と工程の完了、親への進捗反映を同じトランザクションで確定する |
| 手動の単体 CCIP 抽出 | 通常は ccip を直接要求する。履歴が必要な WebMCP は trackJob を指定し、同じ工程にジョブを紐付ける |
| メディア詳細のメタデータ補完、動画推論用のキャッシュ補完、個別タグ付け | 同一メディアの同じ工程が実行中なら結果を待つ。取得できた場合は該当メディアだけを処理する |

[親付き処理](../apps/server/src/infrastructure/jobs/media-tickets.ts) の ticket_id は既存の子ジョブを指す。
親ジョブの実行履歴を保持するため、子ジョブのうち処理を開始したものを状態管理に紐付ける。
ワーカーは同一の claim_token で両方の所有権を確認する。再試行待ちの状態は子ジョブの available_at を引き継ぐ。
親の取消後に単独で実行されないよう、紐付いた行を単独処理の取得と手動再試行から除外する。
通常の処理と親付き処理は DB のアドバイザリロックで並列数を共有し、両方に存在する実行を一度だけ数える。

画像のインポートではサムネイル生成や公開のファイル操作が失敗しても、生成情報と後続の AI 処理を確定する。失敗したサムネイルだけを補修できる。動画ではフレームを推論に使うため、生成失敗は親に伝える。

## 移行と確認

- 既存のDBは通常のマイグレーションを適用してから起動する。起動時の保守処理が既存の生成情報、サムネイル、AIタグ、全画像ベクトルを調べる。50件単位のトランザクションで未登録の工程だけを追加する。中断しても次回起動で再開できる。
- 生成時の設定が不明な出力には unverified を使う。completed_revision は空のまま、現在の設定で再処理した場合の版を requested_revision とする。既存出力を削除せず、移行だけで全件を推論しない。欠損の自動補修は従来通り実施する。
- Web と Tauri のジョブ画面で「メディアの処理状況」を開く。状態別に25件ずつ取得し、画面表示中に5秒間隔で更新する。単独の失敗は「再試行」、未検証は「再処理」で対象の版と工程だけを要求できる。親付きの失敗は既存のジョブから操作する。
- GET `/api/jobs/media/processing` は status、kind、mediaId、offset に対応する。POST `/api/jobs/media/retry` は mediaId、kind、revision が現在の対象と一致する場合に処理する。入力パスや生のエラーは一覧に出さない。
- 単体の `ai.startCcipExtraction` の jobId は省略可能になった。状態は `ai.ccipVectorStatus` で確認する。履歴が必要な呼び出しは `trackJob: true` を指定する。

## 別Issueとの境界

固定したバッチ対象、取消・再開、履歴は #621 の batch_items で扱う。領域の外部キーと座標・領域版を含む crop CCIP は #617・#618 の後に検証する。

## 検証

- `ORACLE_SEED=620 ORACLE_RUNS_MULTIPLIER=4 bun x vitest run media-tasks.oracle media-processing-state.oracle pglite-migration-recovery.oracle source-startup-recovery register-media-integration` で状態遷移と旧PGliteからの移行・再起動を確認する。
- `bun run --cwd apps/server test:postgres-recovery` で一時PostgreSQLの2接続を競合させ、同時取得、新要求の確定待ち、旧出力の拒否、例外時のロールバックを確認する。PostgreSQLとpgvectorが必要。
