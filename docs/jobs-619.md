# #619 ジョブの永続性、再実行、移行の完了条件

[Issue #619](https://github.com/hmjn023/solid-imager/issues/619) の開発ゴールは、異常停止、再送、複数ワーカーの競合があっても要求を失わず、実行権を失った試行が後続の結果を上書きできないことを、移行から復旧まで再現できる状態にすること。対象は現在の jobs キュー。#620・#621 の再設計や過去の消失行の復元は含めない。

| 完了条件 | 検証 |
| --- | --- |
| CCIP の単体・配列をソース別に検索し、部分失敗や再送後も親が正しい件数で終端する | ccip-jobs、ai-batch-targets、PostgreSQL の並行完了 |
| 未知の型・不正入力を終端失敗にし、未作成の子を待たない | job-dispatch、job-worker、型検査 |
| 同一の有効な要求だけを共有し、異なる入力を保持する | job-capacity、vector-admission、2接続の単体・一括投入 |
| 期限と再試行の判定にDB時刻を使い、旧試行からの更新を拒否する | job-lease、job-retry、job-lifecycle、import-batch-retry |
| メディア処理・タグ・ベクトル・エクスポート情報を完了と同じトランザクションで確定する | job-output、transfer-output、PostgreSQL の強制終了 |
| 旧試行が原画像・復元データ・成果物を上書きしない | backup-tar-replay、transfer-output、job-transfer-storage、thumbnail-generation |
| 複数ワーカーの合計が上限を守り、同じソースの転送だけを直列化する | job-capacity、PostgreSQL の独立した2接続 |
| 移行の中断・再適用・バックアップ復元・再起動後の取得に成功する | migration-recovery、test:postgres-recovery |

各試験の詳細は[テスト監査](testing-audit.md#tanstack-oracles)を参照。

## 要求を共有する範囲

再試行待ちを含む pending と in_progress が有効。完了・取消・失敗で枠を解放する。取り消し要求中の処理を勝手に再開しない。新しい revision は別の要求として残し、古い出力は確定前に拒否する。

| 種類 | キーと処理 |
| --- | --- |
| processMedia、auto_tagging の単体 | 種類、ソース、メディア、DB精度の modified_at、force、skipMetadataExtraction、sourcePath。パスは索引で MD5 を使用。以前の revision 無しの行は legacy として区別 |
| extract_ccip_vector、extract_embedding_vector の単体 | 種類、ソース、メディア、force、モデルと版、modified_at。単体と一括で同じキーを使用 |
| bulk_tagging_dispatch、batch_ccip_dispatch、extract_embedding_batch | 明示的なバッチごとに独立。タグ付けは親と対象に部分一意制約。CCIP は同じ親の配列に含まれる既投入IDを読み、実行権をロックしてページを追加。配列の各要素に対する一意索引はない。埋め込みは対象のスナップショットを使う |
| import_register、import_upload、downloadImage | 取込先と工程、要求IDに従う。URLの競合は投入時のDBロックで調停し、再開時は保存済みの進捗を使う。別の親の進捗は共有しない |
| generate_thumbnail、tag_dictionary_refresh | ソース・メディア・サイズ、または辞書更新の有効な1件を共有 |
| source_export、source_restore、character_clustering | 成果物・入力・分析実行ごとに独立。転送は同じソースで取得可能な古い要求を優先 |

廃止済みの sync_lancedb_delta に相当する可変リストの併合対象はない。異なる入力を最後の payload で置換しない。全ワーカーで同じ設定を使用する。取得トランザクションは advisory lock 取得後に別の文で使用中の枠を再集計する。AIと一般は各設定値、サムネイルとエクスポートは各1件。処理中はこのロックを保持しない。

DBとファイルシステムには共通のコミットがない。エクスポートは試行別のファイルを作り、DBで参照先を確定する。復元はファイル公開ごと、DBは最大2,000件のバッチごとに所有権を検証する。中断時は確定済み部分が残るため同じ入力で再開する。外部推論の実行回数や、ファイル公開後に停止した場合の孤立ファイルの即時消去は保証しない。

## 移行手順と中止条件

1. 投入元、定期処理、全ワーカーを停止し、書き込みが止まったことを確認する。旧ワーカーと新ワーカーを混在させない。
2. [読み取り専用の事前検査](../apps/server/scripts/jobs-preflight.sql)を対象DBで実行する。重複があれば移行を中止する。出力された全IDの入力と状態を照合し、同一要求なら正規の取消手順で重複分を終端する。親子のあるものは親の進捗も照合する。異なる入力・不明な旧データは保持し、キーを見直す。直接削除しない。再検査が0件になるまで進めない。
   - 停止後に in_progress の重複が残る場合は移行を保留し、投入元を止めたまま旧版だけで運用を一時再開する。対象IDの取消を旧版のAPIから要求し、旧ワーカーの期限切れ回収・取消処理を待つ。他の待機中の仕事も実行され得るため、許容できない場合はここで中断する。
   - 対象IDが終端し、親の成功・失敗・取消件数と子の履歴が一致することを確認する。旧ワーカーをすべて再停止し、事前検査とバックアップをやり直す。回収できない行や集計不一致があれば移行せず調査する。
3. 下記SQL、データ領域とWAL・退避先の空き容量、停止見積もりを記録する。論理バックアップを pg_dump -Fc で取得し、別DBへ pg_restore -e で復元して確認する。旧 UNLOGGED 表は異常停止で失われ得る。
4. 移行接続に lock_timeout=5s を設定し、別接続で pg_locks を監視する。ロック取得失敗時はロールバックと移行履歴・件数を確認して中断する。取得後の書き換え時間にはこの上限は効かない。
5. 移行後に件数、永続性 p、索引名・有効性、経過時間とロック観測時間を記録する。再起動後、確認用の要求を取得・完了できることを確認してから投入を再開する。
6. コミット後の切り戻しは投入停止を維持したまま、検証済みの別DBと対応する旧版へ切り替える。書き込み再開後は差分を退避・照合するまでバックアップで上書きしない。

```sql
SELECT count(*), pg_table_size('jobs'), pg_indexes_size('jobs'),
       (SELECT relpersistence FROM pg_class WHERE oid='jobs'::regclass)
FROM jobs;
SELECT indexrelid::regclass, indisvalid, indisready
FROM pg_index WHERE indrelid='jobs'::regclass ORDER BY 1;
```

## 隔離環境での実測（2026-12-13）

PostgreSQL 18 の専用クラスタで旧スキーマに合成した processMedia 20,774件を投入し、外部の投入元もワーカーも接続しない状態で実施。実運用のデータ分布、負荷、空き容量は別途測定する。

| 指標 | 移行前 | 移行後 |
| --- | ---: | ---: |
| 行数 | 20,774 | 20,774 |
| 表容量（bytes） | 4,194,304 | 4,202,496 |
| 索引容量（bytes） | 3,072,000 | 6,201,344 |
| 索引数 | 11 | 16 |
| relpersistence | u | p |

空き 16,207,929,344 bytes。ダンプ81 ms、移行76 ms、別DBへの復元144 ms。AccessExclusiveLock の最初と最後の観測間隔は67 ms。約1 msごとの標本なので正確な最大保持時間は不明で、移行全体の76 msが上限。停止時間の目安はこの環境でダンプと移行の合計157 msに停止・確認・再起動と復元確認の時間を加えたもの。別試験で250 msのロック待ち中止とロールバック、強制停止後の再取得を確認した。

## PR #956 の追加回帰試験

- CCIP のチャンク内で推論失敗とメディア更新が重なった場合も、鮮度を満たす結果だけを保存し、親の成功・失敗件数と照合する。旧形式の Embedding バッチは保存失敗後も次の項目を処理する。
- ファイル準備中のリース更新、登録コミット後の通知、リース喪失時の通知抑止とハードリンクの回収を検証する。公開先が別のファイルに置き換わっていれば削除しない。
- 失敗した復元の入力は最終更新から24時間保持する。期限切れまたは消失した場合は再試行を拒否するため、新たに復元を依頼する。既存ファイルを置き換えるときはアクセス権を引き継ぐ。

- [取込の再開とロック](../apps/server/src/tests/integration/import-checkpoints.oracle.test.ts)では、動画の保存先が衝突し、一時ファイル削除直後に停止しても別の動画を登録しないことを検証する。アップロードでは保存先を先に確定し、メディア登録または次工程の投入が失敗した場合も再保存しない。動画には実ファイル、アップロードにはストレージのモックを使う。
- 取込から子を作る場合は、作業行より先にバッチの共有ロックを取得する。PGlite で書き込み時の保持とコミット後の解放を確認し、PostgreSQL では別接続の排他ロック取得が拒否されることと、並行キャンセルが新しい子にも反映されることを確認する。
- [ベクトル確定時の更新判定](../apps/server/src/tests/integration/ai/vector-stamp.oracle.test.ts)では、CCIP 配列、取込配下の単体処理、旧形式の埋め込みバッチで推論前の各対象の modified_at をDB精度で記録する。1マイクロ秒の変更でも古い出力を拒否し、変更がなければ書き込みを許可する。

## 再実行

```sh
bun run check
bun run test
ORACLE_SEED=619 ORACLE_RUNS_MULTIPLIER=4 bun x vitest run import-checkpoints.oracle vector-stamp.oracle job-output.oracle media-processing-service tagging-service job-dispatch job-retry.oracle tagging-jobs thumbnail-generation download-jobs job-retry.test job-lease.oracle job-lifecycle.oracle import-batch-retry.oracle ccip-jobs vector-admission.oracle job-worker.test job-repository.test job-state-persistence embedding-jobs tag-dictionary.test migration-recovery job-capacity.oracle transfer-output.oracle ai-batch-targets job-transfer-storage backup-tar-replay.oracle character-clustering --testTimeout=60000
DB_HOST=pglite bun run --cwd apps/server db:check
bun run --cwd apps/server test:postgres-recovery
```

同日の実行結果は check、db:check、test:postgres-recovery が成功。全体テストは194ファイル1,626件、seed 619 と試行倍率4を指定した関連テストは33ファイル515件が成功した。後者には固定ケースと通常のテストも含む。PostgreSQL の試験では TEST_PGVECTOR_PREFIX に一時配置した pgvector のインストール先を指定した。

## 既存 PGlite の移行

旧スキーマ（移行履歴40件）に親・完了済み・未完了の計3件と関連メディアを保存して検証した。修正前の単独移行では再接続後も3件が残った。同じディレクトリを別プロセスが開いたまま移行すると、移行コマンドが成功しても、先に開いていた接続の終了後に旧履歴、列不足（42703）、索引の読み取りエラー（XX001）が再現した。再現試験では jobs 本体が 8,192 bytes から 0 bytes、jobs_pkey と idx_media_created_at がそれぞれ 16,384 bytes から 0 bytes になった。対象の移行には旧メディア索引の削除と jobs の SET LOGGED による書き換えが含まれる。実際の障害発生時にどのプロセスが同時接続したかは未確定。

[既存ディレクトリの Oracles 試験](../apps/server/src/tests/integration/pglite-migration-recovery.oracle.test.ts)はディスク上の DB と別プロセスの `db:migrate` を使用する。別名パスでの同時接続の拒否、解放後の移行と再適用、11テーブルの全行の比較、再起動後の未完了ジョブ取得を確認する。重複による移行失敗時のロールバック、ゼロバイトの索引での中止、強制終了後のロック回収も試験する。

```bash
ORACLE_SEED=619 ORACLE_RUNS_MULTIPLIER=4 bun x vitest run migration-recovery --testTimeout=60000
```

排他対象はこのアプリの共通接続処理を使うローカルプロセス。旧版や独自に PGlite を直接開く外部ツールは停止してから移行する。ロックは DB ディレクトリ内に置き、親ディレクトリが異なるパスからも同じロックを参照する。起動前には jobs と media の索引サイズ、ジョブ用スキーマ、重複を防ぐ6本の索引が jobs に属する有効な一意索引かを検査する。ディスク全体の整合性や過去の消失行は別途、バックアップと照合する。
