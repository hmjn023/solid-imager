# 既存 DB の `character_link` 解消とキャラ・作品（IP）再紐付け手順

`character_link` の完全廃止に伴い、既存データベースに残っている以下の 2 点を安全に修復する手順です。

1. **`character_ips` の再紐付け（コラボ汚染の解消）**：旧取り込み処理で投稿内の全作品がキャラ全員に紐付いてしまった誤関連を整理し、ローカルタグ辞書（`tag_dictionary_character_ips`）の正式な作品へ `source = 'dictionary'` として結びつけ直します。辞書に載らないオリジナルキャラクター等はそのまま保護します。
2. **`media_ips.source = 'character_link'` の解消**：旧実装では Danbooru 取り込み時などに直接付与された作品まで `character_link` で上書きされていました。`media_urls` に Danbooru 投稿 URL（`https://danbooru.donmai.us/posts/{id}`）がある画像は正規の `copyright` を再取得して `source = 'danbooru'` で復元したうえで、残りの `character_link` 行を削除します。

対象スクリプト：[reconcile-character-ips.ts](../../apps/server/scripts/reconcile-character-ips.ts)（本体：[reconcile-character-ips.ts](../../packages/backend/src/services/reconcile-character-ips.ts)）

---

## 事前準備

1. **データベースのバックアップを取得する**
   - **PostgreSQL**：`pg_dump` 等で事前にスナップショットを保全します。
   - **PGlite**：サーバー・CLI・ワーカーをすべて停止した状態で、データディレクトリ全体をコピーします。以降のスクリプト実行時はサーバーを停止したまま `DB_HOST=pglite` と絶対パスの `PGLITE_DATA_DIR` を指定してください。
2. **マイグレーションを適用する**
   `tag_dictionary_character_ips` テーブルを作成します。
   ```sh
   bun run --cwd apps/server db:migrate
   ```
3. **タグ辞書を更新して第 4 ソース（`character_ips`）を取り込む**
   - 管理画面の「タグ辞書」から更新を実行するか、`POST /api/tags/dictionary/refresh` を呼び出して `tags` と `character_ips` の取り込みを完了させます。
   - `tag_dictionary_character_ips` が空のままスクリプトを実行すると、誤って `character_ips` を変更しないようエラーで停止します（`--skip-character-ips` 明示時を除く）。

---

## 手順 1：ドライランで影響を確認する（既定・非破壊）

既定モードは `--dry-run` です。DB への書き込みおよび Danbooru API への通信は一切行いません。

```sh
bun run --cwd apps/server db:reconcile-character-ips -- --dry-run
```

実行結果を記録しておきたい場合は `--json` を付けます。

```sh
bun run --cwd apps/server db:reconcile-character-ips -- --dry-run --json > reconcile-dry-run.json
```

主な確認項目：

- `Dictionary characters`：辞書に取り込まれているキャラ数（0 でないこと）
- `Characters matched` / `Characters untouched`：辞書と一致して再紐付け対象となるキャラ数／辞書未掲載で保護されるキャラ数
- `character_ips added` / `character_ips removed`：`character_ips` の追加・削除予定件数
- `Legacy character_link rows total`：`media_ips` に残っている `character_link` の総行数
- `Danbooru refetch candidates (unique posts)`：`--refetch-danbooru` で再取得対象になる Danbooru 投稿数（重複排除後）

---

## 手順 2：パッチを適用する

### 推奨：Danbooru 投稿分を再取得して復元し、残りの `character_link` を削除

```sh
bun run --cwd apps/server db:reconcile-character-ips -- --apply --refetch-danbooru
```

- `media_urls` に Danbooru 投稿 URL がある画像は、投稿 ID ごとに重複排除して Danbooru API（`danbooruService.getPost`）から正規の `copyright` を取得し、`source = 'danbooru'` で `media_ips` に復元してから該当画像の `character_link` 行を削除します。
- 既存の `source = 'manual'` の `media_ips` 行は優先順位ルールにより上書きされません。
- Danbooru のアカウント認証を使う場合は、環境変数 `DANBOORU_LOGIN` と `DANBOORU_API_KEY` を設定して実行できます。

### 大量件数を分割して適用・再開する場合（`--limit`）

`--limit <n>` を指定すると、1 回の実行で取得する Danbooru 投稿数を上限 `<n>` 件に制限します。1 件のメディアに複数の投稿がある場合、取得済みの投稿 ID と作品名を DB に一時保存し、次回は未取得分から再開します。メディアの処理が完了すると一時データを削除します。上限を超えた未取得投稿に紐づく `character_link` 行はそのまま残るため、同じコマンドを繰り返し実行して安全に再開できます。

```sh
bun run --cwd apps/server db:reconcile-character-ips -- --apply --refetch-danbooru --limit 200
```

### 手動編集した `character_ips` を維持したい場合

既定では辞書に載っているキャラの `character_ips` を辞書内容へ揃えます。辞書掲載キャラに対しても手動追加分（`source = 'manual'`）を残したい場合は `--keep-manual-character-ips` を付けます（辞書未掲載キャラは常に維持されます）。

```sh
bun run --cwd apps/server db:reconcile-character-ips -- --apply --refetch-danbooru --keep-manual-character-ips
```

### Danbooru API を呼ばずに一括削除する場合

再取得を行わず `character_link` 行を全削除し、キャラ所属作品は `character_ips`（画像詳細・一括詳細の `characters[].ips`）側のみで参照する場合は `--refetch-danbooru` を外して実行します。

```sh
bun run --cwd apps/server db:reconcile-character-ips -- --apply
```

---

## オプション一覧

| オプション | 説明 |
| --- | --- |
| `--dry-run` | 変更予定のみを表示する（既定）。DB 書き込み・Danbooru API 通信なし。 |
| `--apply` | データベースへ変更を適用する（`--dry-run` と併用不可）。 |
| `--refetch-danbooru` | `--apply` 時に Danbooru 投稿 URL 持ちの正規 `copyright` を再取得し `source = 'danbooru'` で復元してから `character_link` を削除する。 |
| `--keep-manual-character-ips` | 辞書一致キャラの既存 `character_ips`（`source = 'manual'`）を保持する。 |
| `--skip-character-ips` | `character_ips` の再紐付けをスキップする（辞書が空の状態で `media_ips` の掃除だけ行いたい場合に使用）。 |
| `--limit <n>` | 1 回の実行で取得する Danbooru 投稿数（重複排除後）の上限を指定する。 |
| `--json` | レポートを JSON 形式のみで標準出力へ出す。 |
| `--help` | ヘルプを表示して終了する。 |

---

## 失敗・保留行の扱いと完了確認

- Danbooru API 取得で失敗（429 / ネットワーク障害 / 404 削除済み投稿など）が発生した投稿については、該当画像の `character_link` 行は**削除せず保留**され、レポートの `Legacy character_link rows retained on error` と `Failures:` に詳細が出力されます。
- 一時的な通信エラー・レート制限であれば、時間を空けて同じ `--apply --refetch-danbooru` コマンドを再実行してください。
- 404（削除済み投稿）などで復元不能と確認できた残余行を最終的に削除する場合は、内容を確認したうえで `--refetch-danbooru` を付けずに以下を実行します。
  ```sh
  bun run --cwd apps/server db:reconcile-character-ips -- --apply --skip-character-ips
  ```
- 完了後にもう一度 `--dry-run` を実行し、以下がすべて `0` になっていれば完了です。
  - `character_ips added: 0`
  - `character_ips removed: 0`
  - `Legacy character_link rows total: 0`
