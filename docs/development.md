# 開発環境と管理スクリプト

構成・共通規約・検証コマンドは [AGENTS.md](../AGENTS.md) を参照する。

## デザインシステムの差分確認

`bun run design:lint` は現在の `DESIGN.md` を検査する。`bun run design:diff` はローカルに取得済みの `origin/develop`（なければ `develop`）の `DESIGN.md` と作業ツリーを比較し、色・書体・角丸・余白・コンポーネントの変更と指摘件数の増減を JSON で出力する。自動で fetch はしない。

```bash
bun run design:diff
bun run design:diff HEAD
bun run design:diff origin/develop /tmp/proposed-design.md
```

終了コードは指摘の増加なしが 0、エラーまたは警告の件数が増えると 1、比較元の不明な参照や入力の読み込み失敗は 2。トークンの値が変わっただけでは失敗しない。

## TanStack Intent

ルートの `package.json` の `intent.skills` に、利用するスキルを `パッケージ名#スキル名` で個別に登録する。スキル本体は依存パッケージに同梱される。サブディレクトリでは一覧の範囲が変わるため、リポジトリのルートで実行する。

```bash
cd "$(git rev-parse --show-toplevel)"
bunx --no-install --package @tanstack/intent intent list
bunx --no-install --package @tanstack/intent intent load @tanstack/solid-router#solid-router
bunx --no-install --package @tanstack/intent intent load @tanstack/router-core#router-core
bunx --no-install --package @tanstack/intent intent load solid-js#solid-2.0
```

`load` は指定したスキルだけを出力する。上の例では `solid-router` の `requires` にある `router-core` を一覧から探して読み、Solid 2 の仕様と照合する。プロジェクト固有の指示は `AGENTS.md` の Intent 自動生成ブロックの外に置く。

依存更新・許可リスト変更後は `bun run skills:check` を実行する。`bun run check` でも同じ検査を行う。重複、検出結果との不一致、読み込みエラー、前提スキルの不足や曖昧な参照があると失敗する。依存のインストール状況とスキル名を確認し、追加が必要な前提は内容を確認してから個別に許可する。

## セットアップ

リポジトリルートで依存をインストールし、初回はサーバー環境変数を設定する。

```bash
bun install
cp apps/server/.env.example apps/server/.env
```

既存の `.env` がある場合は上書きせず、exampleとの差分を確認する。
テンプレートの既定は PGlite です。保存先は `PGLITE_DATA_DIR` で指定でき、未指定なら `apps/server/.data/pglite` です。PostgreSQL は [mise Daemons](#mise-でサービスを起動) または Compose で起動できます。Compose を使う場合は `apps/server/.env` の `DB_HOST=127.0.0.1` と接続情報を設定し、Compose にも同じファイルを渡します。

```bash
docker compose --env-file apps/server/.env --project-directory . up -d
```

PGlite と PostgreSQL のどちらも、次のコマンドでマイグレーションを適用します。既存の PGlite では、先に開発サーバー、配信サーバー、Studio など同じディレクトリを使うプロセスをすべて停止し、停止後のディレクトリ全体を別の場所へバックアップします。初回は旧版のプロセスが新しいロックに対応していないため、手動で停止を確認してください。

```bash
bun run --cwd apps/server db:migrate
```

Drizzle 0.x から更新する既存環境では、DBをバックアップしてから `db:migrate` を実行する。初回実行時にDrizzleが適用履歴をv1形式に更新し、未適用のマイグレーションを実行する。リポジトリの履歴は `bun run --cwd apps/server db:check` で検証できる。

スキーマやリポジトリの変更時は [TanStack Intent](#tanstack-intent) で `drizzle-kit#drizzle` を参照する。スキーマを変更したら `bun run --cwd apps/server db:generate` でマイグレーションを生成し、SQL の差分を確認してから `bun run --cwd apps/server db:check` を実行する。適用には上記の `db:migrate` を使う。

### 既存の PGlite を更新するとき

PGlite 0.6 は PostgreSQL 19 を使用します。データディレクトリの `PG_VERSION` が `18` の場合は、通常の `db:migrate` の前に、[PGlite の移行手順](https://github.com/electric-sql/pglite/blob/@electric-sql/pglite@0.6.0/docs/docs/upgrade.md) に従って別のディレクトリへ論理移行します。外部 PostgreSQL には不要です。

1. サーバーと Studio を停止し、旧ディレクトリ全体のバックアップを保管します。以下はリポジトリのルートで実行します。`old` は実際の旧 DB の絶対パスに合わせ、`new` には存在しないパスを指定してください。コピー、SQL、新 DB の空き容量と、SQL 全体を読み込めるメモリが必要です。
2. 旧版のツールでコピーから SQL を書き出し、新版で復元します。ダンプには非公開データが含まれ、復元時には SQL が実行されます。自身で作成した信頼できるダンプだけを使用してください。

```bash
set -e
old="$PWD/apps/server/.data/pglite"
new="$PWD/apps/server/.data/pglite19"
test "$(cat "$old/PG_VERSION")" = 18
work=$(mktemp -d)
cp -R "$old" "$work/source"
(
  cd "$work"
  npm install --ignore-scripts --no-audit --no-fund --prefix . @electric-sql/pglite@0.5.17 @electric-sql/pglite-pgvector@0.0.18 @electric-sql/pglite-tools@0.4.17
  node --input-type=module <<'JS'
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { pgDump } from "@electric-sql/pglite-tools/pg_dump";
import { writeFile } from "node:fs/promises";
const db = new PGlite("./source", { extensions: { vector, pg_trgm } });
try {
  await db.waitReady;
  const dump = await pgDump({ pg: db, args: ["--no-owner", "--no-privileges"] });
  await writeFile("dump.sql", await dump.text(), { flag: "wx", mode: 0o600 });
} finally {
  await db.close();
}
JS
)
bun apps/server/scripts/import-pglite19.ts "$work/dump.sql" "$new"
DB_HOST=pglite PGLITE_DATA_DIR="$new" bun run --cwd apps/server db:migrate
```

3. 件数、検索結果、ジョブ状態を照合してから、サーバーの `PGLITE_DATA_DIR` を新しい絶対パスへ切り替えます。検証後は `$work` 内のコピーとダンプを安全に処分してください。失敗した場合は旧 DB を保持し、再試行時に別の新規パスを指定します。旧版に戻す場合はアプリと DB の両方を旧版の組み合わせに戻してください。

- `DB_HOST=pglite` の `db:migrate` はサーバーと同じファイルロックを取り、索引を検査し、Drizzle の移行を実行して DB を閉じる。更新後は同じ `PGLITE_DATA_DIR` を指定して起動する。PostgreSQL は従来どおり Drizzle Kit を使う。
- `already in use` が出た場合は、表示された所有プロセスを調べる。稼働中のロックは削除しない。同じローカル環境で所有プロセスの終了を確認できた場合は次の接続時に回収する。別コンテナや外部ツールとの共有は対象外。
- `missing or empty indexes` または `XX001` が出た場合はそのまま停止し、元ディレクトリを保全する。復旧は独立したコピーで行い、元データとの件数・内容の照合後に切り替える。索引の再構築だけでは消失したテーブル本体の行は戻らない。
- `schema is out of date` の場合はサーバーを停止し、上記のバックアップと移行を行ってから再起動する。[再現試験と適用範囲](jobs-619.md#既存-pglite-の移行)も参照。

### ファイル公開や後続処理の途中で取り込みが中断したとき

単独・バッチのアップロードと直接 URL からのダウンロードでは、ファイルを公開する前に `media_publications` に保存先と復旧情報を記録します。起動時とワーカーのリース回収前に、同じソースの同じファイルかをデバイス番号、inode、サイズ、更新時刻、作成時刻で確認します。

- 単独アップロードは出典・説明と必要な処理要求をまとめて登録します。DB 確定済みなら一時ファイルの片付けだけを行います。
- バッチアップロードと直接ダウンロードは、取消のない同じ試行に保存先を戻します。ワーカーはリース失効後にその保存先から再開します。入力の一時保管期限が切れたアップロードでは再送が必要になることがあります。
- 公開先が別ファイルに置き換わっていた場合、そのファイルには手を加えません。`Media publication recovery deferred` が出た場合は、ソースの接続先や権限、DB のエラーを確認し、原因を解消してください。ワーカーが定期的に復旧を再試行します。復旧が終わるまで、同じ DB を共有する他のワーカーも該当ジョブのリースを回収できません。

書き込み前に一時ディレクトリを記録し、復旧時には作成時と同じディレクトリだけを回収します。アップロードと直接ダウンロードの準備中は 5 分ごとに期限を延長し、最終更新から 1 時間後に回収対象になります。動画は実行中の試行や再開用の記録が参照する間は保持します。X の添付一覧の取得途中で失敗や取消が確定した場合は、未公開の一時ファイルと途中記録を破棄します。

X の動画とうごイラの公開先にはハードリンクが必要です。非対応の場合は公開前に停止します。X の複数動画とうごイラの MP4 は、取得・変換が完了したファイルごとにジョブに保存先とファイルの識別情報を記録します。各動画の登録、後続処理の要求、次に登録する位置を同時に確定します。X の一部だけ取得済みなら、再取得した投稿の添付一覧を照合して残りを取得します。変換中だったうごイラは取得からやり直します。公開後のファイルが消失・置換された場合や、旧形式の記録から所有を確認できない場合は、別の動画を誤登録しないよう停止します。

メタデータ抽出やサムネイル生成中にジョブのリースが切れると、ワーカーがジョブと処理中の工程を一緒に再試行待ちに戻します。取り消されたジョブは再開しません。処理工程は元のジョブに紐付いたままなので、単独のワーカーが二重に実行することはありません。

回帰試験は次のコマンドで実行します。一時 PostgreSQL 18 と Bun.SQL の試験では、アップロードの一時ファイル書き込み後、ファイル公開直後、DB 確定直後、サムネイル公開から DB 確定までの間に子プロセスを SIGKILL します。

```bash
ORACLE_SEED=771 ORACLE_RUNS_MULTIPLIER=4 bun x vitest run publication.oracle registration.oracle import-checkpoints.oracle pglite-migration-recovery.oracle pglite-migration-data
ORACLE_SEED=771 ORACLE_RUNS_MULTIPLIER=4 bun x vitest run video-recovery.oracle media-tasks.oracle media-processing-state.oracle import-checkpoints.oracle download-jobs.test --maxWorkers=2
bun run --cwd apps/server test:postgres-recovery
```

## ArkType による検証

アプリの入力・出力・設定・ジョブには `@solid-imager/core/validation` を使う。Core 内では相対 import する。型は `ark.Input<typeof schema>` と `ark.Output<typeof schema>` から導出する。共通モジュールは初回利用時に ArkType の検証処理を組み立てて再利用し、Standard Schema と JSON Schema の両方を提供する。日付やバイナリの公開形式、入力の既定値、未知キーの扱いは `packages/core/src/validation/schema.test.ts` で確認できる。

メディア検索などの出力は `new OutputSchema(公開用スキーマ, 検証用スキーマ)` で事前コンパイルした検証処理に切り替える。サーバーの Vite ビルドでは `packages/core/src/domain/` 配下で `arktype` を直接 import する定義を `@ark/aot` で変換する。通常版と Bun AOT 版がこの処理を共有する。再帰や動的な合成が必要な共通モジュールは ArkType のランタイムを使う。

検索条件では、入れ子がなく既定値がすべて指定されたグループを `domain/search/flat-group.ts` の事前コンパイル済みスキーマで検証する。省略値・余分なキー・入れ子・不正な値があるときは `criteria.ts` の再帰処理に戻り、既定値の補完やエラーの位置を維持する。条件の形式を変更するときは `criteria.test.ts` で両経路の結果を照合する。

公開フィールドを変更するときは契約から両方の定義をたどり、各領域の `*-output.test.ts` で変換結果と拒否条件を照合する。メディア検索の場合は `packages/core/src/domain/media/` の `schemas.ts` と `media-output.ts` を一緒に更新する。OpenAPI・HTTP・MCP・WebMCP は共通の `schemaConverter` を使う。`bun run --cwd apps/server openapi:generate` の差分と `mcp.spec.ts` の検索結果も確認する。

CLI の引数定義は `apps/cli/src/command-schema.ts` が JSON Schema から Incur 用に変換する。Incur と MCP SDK は内部で Zod を使うため、推移的依存はロックファイルに残る。

## Bun 1.5 の実験的な AOT でサーバーを起動

リポジトリルートで実行する。PGlite を使う場合は起動前に下記の手順で AOT 版の保存先にマイグレーションを適用する。

```bash
bun run --cwd apps/server build:aot
bun run --cwd apps/server start:aot
```

`build:aot` は通常の本番ビルド後に Nitro のエントリーをコンパイルし、公開ファイル、PGlite の拡張、`dghs-imgutils-rs` のランタイムファイルを埋め込む。生成した `apps/server/.output/server/imager-aot` を同じ OS・アーキテクチャと互換性のある実行環境にコピーし、配置先で `./imager-aot` を起動する。画面配信・検索・静止画の取り込みとサムネイル生成には、外部の Bun や `node_modules` は不要。DB、設定、メディアは別途用意する。通常の `build` で `.output` を作り直した場合は `build:aot` を再実行する。

単体 AOT 版（`start:aot` を含む）は次の保存先を使う。各 XDG 環境変数に絶対パスを指定すると、表の基準ディレクトリを変更できる。未設定、空文字、相対パスの場合は既定値を使う。

| 用途 | 基準ディレクトリ | 既定の保存先 |
| --- | --- | --- |
| 設定 | `XDG_CONFIG_HOME` | `~/.config/solid-imager/config.json` |
| PGlite | `XDG_DATA_HOME` | `~/.local/share/solid-imager/pglite` |
| サムネイル | `XDG_CACHE_HOME` | `~/.cache/solid-imager/thumbnails` |

[Electrobun 版](../apps/desktop/README.md#データと接続) は単体版と設定ファイルとサムネイルのパス解決を共有する。PGlite のデータは引き続き `~/.solid-imager-probe/postgres/` に置く。

個別指定の `CONFIG_PATH`、`PGLITE_DATA_DIR`、`storage.thumbnailDir` が優先される。絶対パスはそのまま使う。相対パスの基準は、`CONFIG_PATH` は作業ディレクトリ、PGlite とサムネイルはそれぞれ表の基準ディレクトリ直下の `solid-imager/`。設定ファイル内の既定値 `.cache/thumbnails` は表のサムネイル保存先を指す。初回起動時に設定ファイルとその親ディレクトリを作成する。

通常版や `db:migrate` の既定の保存先は変わらない。単体 AOT 版の既定の PGlite にマイグレーションを適用する例を示す（`XDG_DATA_HOME` は未設定または絶対パス）。

```bash
DB_HOST=pglite PGLITE_DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/solid-imager/pglite" \
  bun run --cwd apps/server db:migrate
```

旧 AOT 版のファイルは自動移行しない。データを引き継ぐ場合は旧サーバーを停止してバックアップを取り、以前の設定ファイル、DB、サムネイルの絶対パスを個別に指定するか、起動前にそれぞれの保存先へコピーする。コピー先に既存 DB がある場合は上書きしない。コンテナは `SOLID_IMAGER_HOME=/app/apps/server` を指定し、その配下の `config.json`、`.data/pglite`、`.cache/thumbnails` を引き続き使う。

動画処理には `ffmpeg` と `ffprobe` を実行環境に用意する。

AI 推論は通常版と同じく別プロセスでネイティブモジュールを実行する。AOT 版は同じ実行ファイルを `--inference-worker` 付きで起動し、子プロセス内で埋め込みモジュールを読み込む。外部の Bun は不要。推論モデルと対応する ONNX Runtime は別途用意する。CPU での動作確認にはモデルキャッシュを用意し、`bun run bench tagging --smoke --prebuilt aot` と `bun run bench embedding --smoke --prebuilt aot` を使う。比較時は `aot` を `bun` に変更する。

## mise でサービスを起動

Linux で mise 2026.11.10 以降、Docker または Podman、`curl` を用意します。ルートの `.env` に `DB_HOST=127.0.0.1`、`POSTGRES_DB`、`POSTGRES_USER`、`POSTGRES_PASSWORD` を設定します。作成済みの DB には初期化時の認証情報を指定します。従来の `DB_DATABASE`、`DB_USER`、`DB_PASSWORD` を使っていた場合は、mise の PostgreSQL 用に同じ値を `POSTGRES_*` に移します。初回とアプリのコード変更後は、リポジトリルートでサーバーをビルドします。

```bash
bun run --cwd apps/server build
```

```bash
mise daemons start nginx
mise daemons status
mise daemons logs --follow
mise daemons stop
```

`start nginx` は PostgreSQL 18 + pgvector を起動し、DB マイグレーションを適用してから `bun run start` でアプリを起動します。アプリの `/api/health` と nginx のワーカー起動を順に確認します。初回起動時に mise が Pitchfork をインストールします。

ポートを省略すると PostgreSQL は `5432`、Bun は `3000`、nginx は HTTP `80` と HTTPS `443` を使います。上書きする場合は `.env` の `PGPORT`、`NITRO_PORT`、`NGINX_PORT`、`NGINX_TLS_PORT` を設定します。80 番へのバインド権限がない場合は `NGINX_PORT=8080` などを指定してください。mise の PostgreSQL は [専用の認証設定](../tools/mise/pg_hba.conf) を使い、既存のデータディレクトリでも TCP 接続に SCRAM パスワード認証を要求します。

mise で `NGINX_CONFIG` を省略すると `nginx.conf.example` のループバック HTTP 設定を使います。公開用や Compose 用には `nginx.conf.example` を `nginx.conf` にコピーし、接続先・待ち受け・TLS の該当箇所を切り替えます。mise でコピーを使う場合は `.env` に `NGINX_CONFIG=./nginx.conf` を設定します。相対パスはリポジトリルートが基準です。指定ファイルはコンテナに読み取り専用で渡し、起動時にポート変数を展開します。

nginx の設定ファイルだけを差し替える場合は `mise daemons stop nginx` に続けて `mise daemons start nginx` を実行します。TLS では `~/.config/letsencrypt` をコンテナの `/etc/letsencrypt` から参照できます。公開先に合わせて `.env` の `API_PUBLIC_ORIGIN` や `MCP_ALLOWED_HOSTS` を設定します。mise の DB データは `.data/mise-postgres` に保存します。Compose から切り替える場合は既存 DB を論理ダンプから復元します。

## nginx の画像・動画直配信

`nginx.conf.example` は JSON、HTML、CSS、JavaScript の gzip と Bun への接続再利用を有効にしています。SSE はバッファリングと圧縮を無効にしています。

原寸と生成済みサムネイルの直配信を使う場合は、両方の保存先を含む専用ディレクトリを Bun と nginx から参照できるようにします。Bun の `NGINX_MEDIA_ROOT` にアプリから見た絶対パスを設定し、nginx には同じディレクトリを `/_solid-imager-files/` の `alias` で読み取り専用マウントします。設定例の `proxy_set_header X-Solid-Imager-Accel "";` を `"1"` に切り替えると、Bun が検証済みのファイルを nginx の内部ロケーションに渡します。共有ルート外のソース、範囲取得と条件付きリクエスト、生成中のサムネイルは Bun が処理します。

ETag は配信経路にかかわらずアプリが決めます。nginx 側は `etag off` にして独自の validator を付けず、原寸は開いたファイルから、サムネイルは生成世代から ETag を作ります。そのため nginx が返した初回の `200` を再検証しても `304` になり、`If-Range` による再開も成立します。原寸は `private, no-cache` で再検証します。Bun は外部変更でずれた更新日時を取得時に DB へ反映し、その世代のサムネイル再生成をキューします。アプリの上書きは同じファイルシステム内で原子的に公開し、読み取り中に外部ツールが同じ inode を書き換えた場合は本文を途中で失敗させるため、異なる世代の断片が 1 つの応答として結合されません。

サムネイルの URL は原寸の `modifiedAt` を `t` として持ちます。配信するサムネイルが要求された世代より古い場合だけ `no-cache` で再検証させ、再生成をキューします。それ以外は `immutable` を付けます。インポートやコピーでは DB の `modifiedAt` が書き込んだファイルより古くなることがあるため、一致ではなく「古くないこと」で判定します。

PostgreSQL の検索用マイグレーションは `pg_trgm` を使用します。本番で適用する前にデータベース側で拡張が利用可能であることを確認してください。大きいライブラリではインデックス作成中の書き込み待ちを見込んで適用します。

## Chromium のブラウザテスト

アプリとコンポーネントのテストは `e2e@0.27.0-nightly-20261230031723` と `@e2e-dev/web@0.18.0-nightly-20261230031723` で実行します。リポジトリルートで `bun install` 後、初回とブラウザ更新時に次のコマンドを実行します。

```sh
bun run --cwd apps/server e2e-web install chromium --only-shell
bun run test:browser
bun run test:e2e --mode=components
bun run test:e2e --mode=production
```

[アプリ用の設定](../apps/server/e2e.app.config.ts) と [実行方法](testing-audit.md#実行方法) を参照してください。共有 UI は Vitest Browser Mode の Preview のロケーターを使い、e2e が Chromium を起動・終了します。全画面表示のようにユーザー操作が必要な場合は、テスト用 iframe 内のボタンを e2e から操作します。

依存更新時には `patches/` の2つの互換パッチを確認してください。e2e のパッチは DOM 要素の同一性と計測のために Chromium 内の参照 ID を公開し、読み取り後の候補要素を解放します。また、スクリプトの保留と通信障害の種類別の再現に使います。Vitest のパッチは実時間を使うテストで模擬時計を進めるのを防ぎます。

Vite は 8.4.5（Rolldown 1.5.1）に固定しています。Vite 8.4.6 が使う Rolldown 1.6.0 では、本番ビルドで検索一覧と詳細を往復すると、初回のタイルと評価欄が GC 後も残ります。固定を解除する際は `bun run test:e2e --mode=production --workers=1 media-activity.spec.ts --grep "repeated visits"` で両方の要素が解放されることを確認してください。

ダイアログのキーボード操作は `bun run test:e2e:pilot` で確認できます。`bun run test:e2e:media 11` は独立した DB とメディアを使い、検索から詳細への遷移とタグ編集を2並列で11回検証します。実行時間は `apps/server/test-results/media-pilot/<実行ID>/timings.csv` に記録します。

### AIによる画面レビュー

リポジトリルートで `bun run review:ui` を実行します。初回は上記の `e2e-web install chromium --only-shell` でブラウザを用意します。[撮影シナリオ](../apps/server/src/tests/e2e/ui-review.e2e.ts) は隔離した本番ビルドとテスト用メディアを使い、1440×900、390×844、360×568、320×568 に加え、タブレット（1024×768）、横向きスマホ（844×390）、文字サイズ150%（412×915）、200%（430×932）の Chromium で画面を撮影します。追加4条件はいずれもタッチ操作です。文字拡大はルートの文字サイズを24px・32pxに設定し、再読み込み後も各撮影で実測します。rem指定の余白や操作領域も拡大します。OS固有の文字拡大や画面回転中の状態遷移は再現しません。

領域一括レビューでは、管理のツールへの復帰、空一覧からの移動、未検出件数、部分保存後の選択状態、連番末尾の表示、日英の選択バー、画像とチェック欄の同時表示、部分選択中の全件登録の無効化を確認します。保存結果と Shift+Enter は `region-review.spec.ts` でも検証します。

各条件は別々のテスト用DBで実行します。`UI_REVIEW_WIDTH=844 bun run review:ui` のように1条件だけ再実行できます。検索フィルターでは初期表示でファイル名欄の上下端を操作できることを検証します。検索プリセット展開後などは必要に応じてスクロールします。`*-layout.json` に文字サイズ、タッチ判定、操作領域、ページの横あふれを記録します。拡大時のファイルパスの表示上の問題は `layout-issues.jsonl` とログに警告として残します。`UI_REVIEW_STRICT_LAYOUT=1 bun run review:ui` ではこの警告も撮影後に失敗扱いにします。操作や保存結果の検証失敗は常にエラーです。

生成プリセットは全6種の絞り込みボタンの文字切れと重なりを検査し、各ボタンを順に押して選択状態と「Blue coat」の表示を照合します。

標準では外部モデルを呼びません。Codex で作業するときは、表示された `apps/server/test-results/ui-review/<実行ID>/` 内の `review.md` と PNG を開いて比較します。撮影の成功だけではレビューは完了していません。

| 画像 | 比較する操作 |
| --- | --- |
| `find` → `filterOpen` → `filterDraft` → `filterPresets` → `filterApplied` → `filterCleared` | フィルターを開き、ファイル名で絞り込んで条件チップから解除。高さ40rem未満では表示領域を使ってプリセットを折りたたみます。全幅で最初から入力欄が見え、検索プリセットの開閉で入力が消えず、「読込」「プリセットに保存」が横に欠けず、「適用」と区別できることを確認。320px幅ではアイコンと並び替えの識別、タップのしやすさ、適用・解除の分かりやすさを確認 |
| `jaName`・`enName` → 各 `NameReveal` → `NameCopied` → `NamePath` | 長い日英ファイル名でヘッダー、タップで開く全文ダイアログまたはホバー表示、コピー後のボタン内の成功表示、ファイル情報での折り返しを比較。タッチ端末では2ペインでも入口とコピーの44px以上の操作領域、コピー前後のラベルの収まり、全文の収まり、閉じた後のフォーカスを確認。全幅で通知の重なりがなく、コピーした文字列が拡張子まで完全一致することを検証。コピー領域とツールチップは各 `Name.json` に記録 |
| `opened`・`longOpened`・`longSaved`、`enOpened`・`enTagSaved` | 日英のスマホ詳細ヘッダーで戻る、前後移動、書類アイコンが44px以上で同じ行に収まり、拡大時もファイル名の幅と主操作のラベルが確保されるか確認し、保存後に書類アイコンを押して編集欄へのフォーカスを検証 |
| `enTagDraft` → `enTagSaved` | 英語で案内と Add・Cancel・Save の配置を確認。スマホは `enTagOverlay`・`enTagResize` でも確認し、直接 Save して再読み込み後のタグを検証 |
| `filterOverlay`・`filterResize`、`tagOverlay`・`tagResize` | スマホでファイル名とタグ名の入力中にソフトキーボードを模擬し、入力欄・候補と適用／保存の見え方を比較。表示領域を戻して入力の保持と操作の継続を確認 |
| `matches` → `opened` → `tagSection` → `editTag` → `draftTag` → `savedTag` → `returned` | ファイル名検索から詳細、タグ編集・保存、検索結果への復帰までを順に評価。自動テストで検索条件の維持と再読込後の保存状態も検証。既定文字サイズの縦向きスマホでは検索前・絞り込み後・一覧復帰後にフィルター、並び替え、グリッド、リスト、複数選択の5つが同じ行に収まり、各操作のタップ領域が44px四方以上あることを確認 |
| `longOpened` → `longDraft` → `longSaved` | 24行の説明文がある画像を開き、スクロール前にタグ編集が可能かを確認。入力欄・保存ボタン・保存済みタグの表示と、再読込後のタグ・説明文を検証 |
| `imeSearch` → `imeSearched`、`imeFilename` → `imeApplied`、`imeQuickFilename` → `imeQuickApplied`、`imeTag` → `imeAdded` | 日本語の変換確定と通常のEnter・適用を区別し、検索条件、結果一覧、タグ候補と割り当て数を比較 |
| `imeTagQuickAdd` → `imeTagQuickSaved`、`imeTagDirect` → `imeTagDirectSaved` | 入力中のタグも保存される案内が追加後に消えることを確認。変換直後に「追加」→「保存」と続ける場合と直接「保存」を押す場合で、再読み込み後に既存タグと新しいタグが各1件残ることを確認 |
| `collection` と `search` | ツールバーの検索、絞り込み、表示切替の位置と順序 |
| `tile`、`focus`、`tileMenu`、`bulk` | ホバー（1440以外はタッチ端末の通常表示で「…」が見え、44px以上の操作領域があること）、キーボードフォーカス、一覧メニュー、複数選択を比較。右上の重なり、単体操作の混在、追加操作の必要性を確認 |
| `detailMenu` と `tileMenu` | メニュー内の操作名と対象、ヘッダーやタイルとの重複、主操作との競合 |
| `detail` とスクロール後の `inspector` | 見出しと編集操作の対応、戻る・前後移動と副次操作の優先順位 |
| `record`、`register`、`presets`、`presetMenu`、`drawer` | 生成条件のコピー、画像からのプリセット登録、管理画面のカード・操作メニュー・編集。生成実行の導線が残っていないか確認 |
| `relations` と `tags` | 閉じる・キャンセル・保存の位置と強調、入力欄との距離。関連付けでは両ボタンの収まりを確認し、キャンセルで閉じる |

スマホのキーボードは Chromium 上で下端を覆って VisualViewport の高さ変更を通知する場合（Overlay）とレイアウト領域ごと縮む場合（Resize）を別々に再現します。高さは320×568と360×568で248px、390×844で300pxと仮定しています。入力欄と主操作に加え、タグ編集では先頭候補、保存案内、追加、キャンセルも検査します。各要素の上端・中央・下端でヒットテストし、左右の画面外へのはみ出しや内容の収まりも確認して、画像と同名の JSON に記録します。どちらかの状態で隠れた場合は、両方の撮影後にテストを失敗させます。実機の自動スクロールやOSの変換候補ウィンドウは再現しません。

日本語IMEの導線は8画面幅で Chromium の `Input.imeSetComposition` と `Input.insertText` を使い、「さくら」を「桜」に変換します。変換中のEnter（`isComposing`）と変換終了直後のEnter（キーコード229）は合成イベントで検証します。検索欄とタグ欄では次の通常Enter、ファイル名欄では「適用」まで確認します。ファイル名では各幅で3回、変換終了直後に待機せず「適用」を押し、押下時点で条件が0件であること、1回の操作で閉じて「桜」の条件が1件だけ残ることも確認します。ファイル名の変換終了後に250msで条件を反映する既存動作は維持し、229で即時反映しないことをブラウザテストで検証します。

タグの連続操作は各幅で2通りを各3回実行します。「風景」を割り当て済みの状態で「桜」に変換し、変換終了から「追加」「保存」まで撮影や状態確認を挟みません。「保存」を押した時点の入力値と「桜」の割り当て数、更新リクエストの件数と内容、再読み込み後の表示と編集欄を照合します。直接保存でも未追加の入力が取り込まれるため、「追加」が効いたかは保存前に記録した値で区別します。

自動判定には環境変数 `AI_GATEWAY_API_KEY` と `UI_REVIEW_MODEL`（Vercel AI Gateway で複数画像と構造化出力に対応するモデルの ID）を設定し、`bun run review:ui --ai` を実行します。この場合はデスクトップと追加4条件が各64枚、キーボード模擬を含む縦向きスマホ3条件が各70枚の画像と [DESIGN.md](../DESIGN.md) の抜粋を含む評価指示を Gateway 経由で指定モデルに送ります。利用料金が発生する場合があります。キーはコミットしないでください。

結果は幅別の `<幅>-review.json` に保存します。`journey` には指摘の有無にかかわらず、各段階で次の操作や結果を判断する手掛かりをデスクトップと追加4条件で各39件、キーボード模擬を含む3条件で各45件記録します。指摘には画面、操作、根拠、比較対象、修正案を含めます。`warning` は要確認、`blocking` は重大な操作上の問題です。`blocking`、判定できない画像（`unassessable`）、撮影・判定エラーは終了コードが非ゼロになります。画像は同じビルドの類似画面同士で比較します。過去版との差分や画面外の操作、実際のクリック可否は別に確認してください。

## ベンチマーク

リポジトリルートから実行する。通常のテストは実測を走らせない。最初に Chromium を用意し、短い動作確認でデータ・画面・ジョブの整合性を確認する。

```sh
(cd apps/server && bun run e2e-web install chromium --only-shell)
bun run bench all --smoke
bun run bench db --size 10000 --seed 42
bun run bench api --size 1000 --seconds 1
bun run bench web --size 1000
bun run bench jobs
bun run bench compare <変更前の結果ディレクトリ> <変更後の結果ディレクトリ>
```

通常版と AOT 版は、同じ `build:aot` で生成したサーバーを使って比較できる。

```sh
bun run --cwd apps/server build:aot
bun run bench jobs --prebuilt bun
bun run bench jobs --prebuilt aot
bun run bench api --postgres --prebuilt bun --size 1000 --seconds 1
bun run bench api --postgres --prebuilt aot --size 1000 --seconds 1
```

`--prebuilt` はサーバーの再ビルドを省略する。ソースを変更したら計測前に再ビルドする。DB とメディアは各回で一時領域に用意し、実行方式は `manifest.json` の `runtime` に記録する。`api`、`import`、`web`、`memory` などにも指定できる。`db` と `vector` はサーバーを通らないため対象外。

`all` は db、api、web、jobs の順に実行する。計測ごとに一時領域を作り、専用の DB、設定、画像、サムネイルを使う。サーバーは本番ビルドを loopback で起動し、初期同期を待つ。普段使っている DB の接続情報は不要。比較時は他の負荷を止め、同じマシンで同じコマンドを実行する。合成画像は16種類の単純な図形を使うため、実際の写真や大きなイラストの処理時間とは差が出る。

| コマンド | 計測区間と条件 |
| --- | --- |
| db | 全体、ソース限定、タグ、複合、次ページ、0件の6条件。リポジトリ呼び出しから結果変換まで。予熱10回、100回×3セット |
| api | 同じ6条件を型付き HTTP クライアントから実行。並列度1・4・16で各30秒×3セット、計約27分。短縮時は `--seconds 1` など1〜300秒を指定。成功した応答のデコードまでの時間、成功 RPS、試行数、エラー率、タイムアウトを記録。異常時は実行を打ち切り、その結果を無効にする |
| web | Chromium 1440×900。新規コンテキストと再訪、検索、タグ、プレビュー、次画像を各30回。操作イベントから対象画像のデコード後の描画機会までを近似する。最初のコンテキストでスクロール時のフレーム間隔と詳細画面で画像ビューアーを50回開閉した際の JS ヒープ推移も記録。サーバーや OS のキャッシュは消去しない |
| jobs | 100枚×3バッチ、並列度1。専用ソースのキャッシュを削除して512pxのサムネイル生成を投入し、完了確認までを計測。WebPの寸法と件数を検証。待機、実行、合計を分け、再試行は時間集計から外す |

一覧系の件数は `--size` で100〜100000件、既定は10000件。固定 seed は `--seed` で変更できる。`--smoke` は既定1000件、反復を省略し、バッチは4枚のみ。バッチの枚数は固定。ジョブの完了確認は100ms間隔なので、小さいバッチでは観測の遅れが影響する。

### 追加の計測

以下は `all` に含まれない。個別に `--smoke` を指定できる。

- `bun run bench vector` は固定の768次元ベクトルを登録して既知の近傍10件を検証する。推論は含めない。
- `bun run bench api --postgres`、`bun run bench db --postgres`、`bun run bench vector --postgres` は PostgreSQL 18 の initdb、pg_ctl と pgvector を使う。専用の一時クラスターを起動して接続先のデータディレクトリを確認する。`api --postgres` ではサーバーも同じ一時クラスターに Bun.SQL で接続し、既存の DB や mise デーモンは使用しない。拡張を別途配置した場合は `TEST_PGVECTOR_PREFIX` に share/postgresql と lib/postgresql を含むディレクトリを指定する。
- `bun run bench memory --size 10000 --seed 42` はビューアー開閉、隣の画像との往復、検索一覧と詳細の往復を別々の Chromium コンテキストで実行する。5回の予熱後、0〜100回を10回ごとに500ms待って強制GCを2回実行し、JSヒープ、DOMノード数、イベントリスナー数、ドキュメント数、LinuxではサーバーのRSSも記録する。`samples.jsonl` は時系列、`.delta` は最終値と予熱後の差。`--smoke` は予熱1回、計測2回。
- `bun run bench web` は共通画面を Chromium で測定する。Electrobun の起動時間は含まない。
- `bun run bench import` は新規ローカルソース登録から初期同期完了までを測り、ファイル名と件数を確認する。後続ジョブの完了時間は含まない。
- `bun run bench tagging` と `bun run bench embedding` は CPU で実モデルを使う。ネイティブモジュールとモデルキャッシュを事前に用意する。E2E 用の縮小推論を無効にし、初回バッチ（ロード込み）を cold として分離する。個別時刻が公開されない場合はバッチ全体の観測時間と処理速度を使う。missing は時間集計から外した件数を表す。

### 結果の読み方

`apps/server/test-results/bench/<run-id>/` に条件と Git 情報の manifest.json、系列ごとの生値 samples.jsonl、セット別集計と代表値 summary.json、一覧 summary.md が残る。終了時に表示された絶対パスを compare に渡す。Git 管理外なので長期間の比較には結果ディレクトリを保管する。

分位点は昇順で ceil(p × n) 番目を採用する。20件未満は p95、100件未満は p99 を出さない。3セットの場合、各セットの分位点の中央値を比較する。compare は条件不一致、欠測、失敗、smoke を拒否する。時間は短いほど、FPS と処理速度は大きいほど良い。自然変動を把握するまで差分に対する合否判定は行わない。

## 読み取り経路の性能計測

2026-12-07 に最初の改修の前後を同じローカル環境で測定しました。PostgreSQL 18.7 は同一の合成データ25万件と適用済みマイグレーションを使用し、各クエリを１回ウォームアップしてから９回測定しました。HTTP は nginx 1.30.8 と Bun 1.4.5 の本番ビルドに602件の E2E フィクスチャを入れ、２回ウォームアップしてから11回測定しました。

| 測定項目 | 変更前 | 変更後 |
| --- | ---: | ---: |
| PostgreSQL 日付順の最初の72件 | 8.88 ms | 8.09 ms |
| PostgreSQL 日付順の20万件目以降の72件 | 28.33 ms | 0.56 ms |
| 部分一致キーワード検索の最初の72件 | 147.77 ms | 1.72 ms |
| 評価５以上の検索の最初の72件 | 131.80 ms | 11.16 ms |
| 直近30日の統計 SQL | 108.49 ms | 75.20 ms |
| 全期間の統計 SQL | 266.43 ms | 268.50 ms |
| nginx 経由の直近30日統計の再取得 TTFB | 3.32 ms | 0.41 ms |
| nginx 経由の初回検索 JSON のボディ | 83,802 B | 4,506 B |
| nginx 経由の検索 SSR HTML のボディ | 235,207 B | 34,273 B |
| nginx 経由の検索 SSR TTFB | 18.90 ms | 20.14 ms |
| Chromium での画像送り | 47.90 ms | 18.60 ms |
| Chromium で詳細を開いて４回送ったときの原寸転送量 | 27,588 B | 600 B |

計測時間は中央値です。深いページは同じ先頭 ID と件数を比較し、カーソルの境界は計測前に取得しました。`EXPLAIN (ANALYZE, BUFFERS)` で日付順には複合インデックス、部分一致には４本の GIN インデックス、評価条件には評価インデックスが使われることを確認しました。全期間の統計はキャッシュミス時の集計コストが残ります。

初回検索 JSON は200件から72件への変更と gzip の両方を含みます。両方を72件にそろえた比較では30,170 Bから4,463 Bでした。ファイル直配信では原寸とサムネイルを確認し、原寸の再検証は `304` でボディなし、部分取得は `206`、範囲外は `416`、内部ファイル URI への直接アクセスは `404` でした。

ブラウザ計測は５回の詳細オープンで各４回、前後に交互に移動し、キー入力直前から対象画像の読み込み完了までを測定しました。転送量は原寸リクエストの Resource Timing の `transferSize` を操作ごとに合計した中央値です。数値はローカルの合成データとフィクスチャに対する結果です。

レビュー後に同じフィクスチャで原寸配信と画像送りを再計測しました。nginx 経由では再検証の TTFB が 1.50 ms、本文は 0 B でした。8 B の範囲取得は 1.48 ms でした。どちらもウォームアップ２回後の11回の中央値です。Bun に直接接続した Chromium では画像送りが 26.60 ms、詳細を開いて４回送ったときの原寸転送量が 1,200 B でした。送る画像や操作回数は表と同じです。

## 生成テストの互換性

テストの入力生成には fast-check 5 を使います。TanStack Oracles 0.0.11 の実行処理は同期版の `sample`、`check`、旧レポーターに依存するため、パッチで実行部分だけを `fast-check-oracles`（4.11.0）に分離しています。型定義と各テストは 5 系に統一します。Oracles が 5 系に対応したらパッチ、エイリアス、override を外し、失敗例の縮小とシード・パスによる再現を確認してください。

バックエンドの結合テストでは `apps/server`、`packages/backend`、`packages/db` をまたいで実装を検証するため、Oracles の `owns` はリポジトリルートを基準にします。通常の `bun run test` で固定シードとランダムシードの検証が走ります。次の例では、インポート用ルーターのコードを意図的に変えたケースを3件抽出し、既存のテストが違いを検出できるか調べます。

```sh
bunx --no-install oracle-gaps --package . --config apps/server/vitest.oracles.config.ts \
  --tsconfig apps/server/tsconfig.json --source packages/backend/src/api/routers/imports-router.ts \
  --seed 621 --contexts 1 --pool forks --sample 3
```

`--sample` を外すと対象ファイル全体を検査します。検出できなかった変更は出力先の `summary.md` で確認します。

## 通常テストの性能計測

- 通常テストでは core、application、client だけがファイル間でワーカーを共有します。グローバル状態を変更するテストは終了時に元に戻してください。結合テストはファイルごとに DB を分け、8 論理 CPU・16 GiB 以上のローカル環境では最大 6 並列、CI とそれ以外では最大 4 並列で実行します。
- `bun run test:browser` は 2 論理 CPU 以上で Chromium を 2 プロセス起動します。ファイルやオプションを指定すると単独実行になります。例として `bun run test:browser region-inspector` で対象を絞れます。
- PR の E2E は画面幅とファイルの組を実行時間の長い順に、推定合計が最小のジョブへ割り当てます。`E2E_MATRIX=1 E2E_TIMED_SHARD=1/6 bun run test:e2e --mode=production --workers=1 --list` で 1 組目を確認できます。通常の `--shard` とは併用しません。
- 配分には全ジョブで同じ `apps/server/scripts/e2e-timings.json` を使います。初期値は既存の production の `worker-*/timings.json` から、desktop と responsive-desktop のファイル別実行時間（ミリ秒、重複時は最大値）を採用しました。更新時は全件実行の記録を使い、モバイルの絞り込み実行は含めません。未計測ファイルは 10 秒と見積もります。

リポジトリルートで `time bun run test` を実行し、先行する文言検査、辞書、パッケージ境界、X のアクティビティのテストも含めた経過時間を測ります。実行順への依存は `bun run test --sequence.shuffle --sequence.seed=1897` で確認できます。

2026-12-13 に同じ端末（8論理コア、Bun 1.4.5、Node.js 26.15.0、Vitest 5.1.2）で測定しました。変更前は1回で60.64秒、変更後は3回で16.06秒、18.38秒、38.88秒でした。中央値は18.38秒で、変更前の測定値から約70%短縮しました。ほかの処理の CPU 負荷で所要時間は変動します。ルートの Vitest では変更前と同じ180ファイルを実行し、作者の回帰テストを1件追加しました。変更後は先行テスト107件と Vitest 1,320件が毎回成功しました。

サーバーの統合テストでは、開始時に空の PGlite にマイグレーションを適用し、一時ディレクトリにスナップショットを作ります。各ファイルは独立した書き込み可能な DB を使い、同時実行は最大4ファイルです。設定ファイルとサムネイルの保存先も分け、終了時に一時ディレクトリを削除します。DB パッケージやサーバーの単体テストだけを実行したときは、スナップショットがなくてもマイグレーションから起動できます。

サービスの初期化が必要な統合テストでは `beforeAll(initServices)` を使い、バックグラウンド処理が必要なケースだけがワーカーを起動・停止します。実際のファイル変更を検証するテストは OS の通知を使い、再試行の時刻を検証するテストは Vitest の仮想タイマーで待機時間の境界を確認します。

### 通常テストで見つかったサーバー処理

2026-12-13 に同じ端末の PGlite でリポジトリの処理時間を測りました。表はデータ準備と後片付けを除いた中央値です。

| 処理 | 変更前 | 変更後 | 測定回数 |
| --- | ---: | ---: | ---: |
| 名前だけの作者500人を新規登録 | 287.3 ms | 14.2 ms | 5 |
| 登録済みの作者500人を名前で取得 | 141.5 ms | 5.0 ms | 5 |
| メディア32,768件に紐づく作者を統合 | 548.4 ms | 306.0 ms | 3 |
| 実行期限を過ぎた単独ジョブ1,000件を再キュー | 36.92 ms | 12.53 ms | 7 |

作者の一括処理は、重複のない500人を新規登録した直後に同じ入力で再実行しました。トランザクションの開始と終了を除き、SQL は新規登録で1,502文から3文、登録済みで1,002文から2文になりました。外部アカウントを持つ作者は名前だけで同一人物と判定しません。統合先の作者には、統合元と重複するメディアを1件登録して計測しました。

ジョブは各 `processMedia` の入力に4,096文字の文字列を入れ、2回のウォームアップ後に `requeueStaleInProgress` を測定しました。DB から返す列を絞った後も、全件が待機状態に戻り、入力が保存されていることを確認しました。

### 外部アカウント付きの作者と起動時のジョブ登録

同日、名前だけの作者を一括処理できるようにした時点を基準に、追加の変更を測定しました。表は PGlite で各5回の中央値です。作者は500人で、外部アカウントには Twitter の固定 ID と取得時刻を指定しました。再登録は新規登録と同じ入力です。

| 処理 | 変更前 | 変更後 | SQL 文数の変化 |
| --- | ---: | ---: | ---: |
| 1人だけアカウント付きで新規登録 | 215.6 ms | 10.3 ms | 1,004 → 8 |
| 全員アカウント付きで新規登録 | 274.6 ms | 27.2 ms | 1,503 → 7 |
| 全員アカウント付きで再登録 | 225.9 ms | 9.0 ms | 1,503 → 4 |
| 起動時の復旧用ジョブ1,000件を登録 | 967.2 ms | 43.5 ms | 1,000 → 2 |

作者の照合では、同じアカウントが複数回現れる場合や複数のアカウントを持つ作者がいる場合、外部アカウントは順番に照合します。取得時刻も含めてプロフィールに変更がなければ書き込みを省きます。ジョブは起動時のスキャンを除き、従来の50件ずつの並列登録と500件ずつの一括登録を交互に測りました。

作者統合は更新と件数取得をまとめ、SQL を6文から3文に減らしました。32,768件を同じデータで比較した3回の中央値は324 msから315 msで、処理時間の差は測定のばらつきの範囲です。追加変更後の `bun run test` は回帰テスト3件を加えた計1,430件が17.07秒で成功しました。

## E2E で見つかったサーバー処理の性能計測

2026-12-13 に同じ端末の PGlite で処理ごとに計測しました。画像の検索とジョブ処理にはそれぞれ独立した DB を使いました。

| 測定項目 | 変更前 | 変更後 |
| --- | ---: | ---: |
| 空のジョブキューを1回確認する時間の中央値 | 8.36 ms | 0.31 ms |
| 通常ジョブ15件の受け取りから全件完了まで | 4,069 ms | 45 ms |
| 関連情報のない画像で `getRelated` を呼ぶ時間の中央値 | 4.65 ms | 0.76 ms |

ジョブ用の DB には完了済みの履歴を1万件入れました。空のキューは160回のウォームアップ後に100回測定しました。従来は毎回6トランザクションでジョブの取得を試みていました。現在は1回の読み取りで待機中の種類を調べ、64件に達した場合は全種類を確認して取りこぼしを防ぎます。

通常ジョブは並列数3、定期確認の間隔1秒で各1回測定しました。処理関数を空にして、DB での取得と完了記録、空きが出てから次の処理を始めるまでの待ち時間を測りました。画像変換や推論の時間は含みません。作成通知や再試行通知を受けたとき、または処理枠が空いたときにもキューを確認します。

関連検索は602件の E2E フィクスチャから、キャラクター、IP、正の重みのタグ、画像ベクトルがない画像を ID 順に取得しました。上限48件で20回のウォームアップ後に100回測定し、3セットの中央値を使いました。画像の取得時に関連の有無を確認することで、Drizzle が発行する SQL は1回あたり6文から2文に減りました（トランザクションの開始と終了を除く）。

`video-ai.spec.ts` では、取り込みと AI 解析が同じ動画のサムネイルを同時に要求します。サーバーログで `video-ai-fixture.webm` の生成開始を数えたところ、変更前は2回、変更後は1回でした。入力ファイルの世代、入出力パス、サイズ、画質が一致した場合だけ実行中の処理を共有し、成功時も失敗時も完了後に共有を解除します。

## 一覧スクロールの性能計測

本番ビルドに同じ602件の E2E フィクスチャを入れ、1280×720 の Chromium で計測しました。検索の追加ページを読み込んでから先頭に戻り、スクロール位置を18ステップで 7,815 px まで進めました。表は各条件５回の中央値です。

| ローカル直接接続 | 変更前 | 変更後 |
| --- | ---: | ---: |
| 計測中に生成した画像要素 | 348 | 30 |
| 移動中に開始したサムネイル取得 | 54 | 0 |
| サムネイルの転送量 | 139,896 B | 116,580 B |
| 停止から可視範囲の画像30枚が揃うまで | 3.2 ms | 145.2 ms |

取得の開始時刻と転送量は Resource Timing で集計しました。この計測での変更後は、スクロール中に入った行の取得を保留し、100 ms の停止判定後に可視行を読み込む方式でした。検索は通常ページ72件のカーソル取得を使い、追加ページ取得中に受けた更新通知はその取得が終わってから反映します。

HTTP/1.1 のローカルプロキシでサムネイル応答に 150 ms の遅延を加え、同じ操作を各５回実行しました。変更前は停止４秒後に可視画像30枚のうち中央値０枚、変更後は30枚で、全画像が揃うまでの中央値は 1.83 秒でした。本番ネットワークの遅延や帯域は環境ごとに異なります。

### スクロール速度に応じた取得順の再計測

100 ms 一律待機の方式と、スクロール速度に応じて取得を始める方式を、同じフィクスチャで各５回比較しました。低速は２描画フレームごとに 20 px、高速は別の範囲へ移ってから２フレームごとに 105 px ずつ、どちらも24ステップ進めています。遅延ありの条件は、サムネイル応答に 150 ms を加えた HTTP/1.1 プロキシ経由です。

| 条件 | 移動中の初表示（変更前 → 今回） | 停止後に可視画像36枚が揃うまで（変更前 → 今回） |
| --- | ---: | ---: |
| ローカル・低速 | 0/5回 → 5/5回、最初の観測フレーム | 113.6 ms → 0.1 ms |
| ローカル・高速 | 0/5回 → 5/5回、24.7 ms | 134.7 ms → 68.1 ms |
| 150 ms 遅延・低速 | 2/5回、114.8 ms → 5/5回、最初の観測フレーム | 114.8 ms → 0.1 ms |
| 150 ms 遅延・高速 | 0/5回 → 5/5回、192.0 ms | 1,961.0 ms → 1,908.1 ms |

初表示は、新しいタイルが可視範囲に入る最初の観測から、新しく可視になった画像のうち１枚が読み込まれるまでです。移動中の時間は表示できた試行の中央値です。「最初の観測フレーム」は、読み込み済みの画像がそのフレームで見えたことを示します。停止後の時間は、最後の移動フレームから全可視画像の読み込み完了までの中央値です。

低速時は可視画像を最大６件、高速時は２フレーム続けて可視だった画像を最大２件ずつ取得します。高速移動で画面外に出た未完了の取得を打ち切り、48 ms の停止判定後に残っている可視画像を読み込みます。可視画像の取得が完了した静止時は、進行方向の隣接行から最大２枚を先読みします。

## Modern Web Guidance

[GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) の公式CLI 1.0.0以降と公式スキルを使用する。スキル本体は共通スキルディレクトリで管理し、このリポジトリでは `skills-lock.json` の取得元・ハッシュを追跡する。

初回導入は公式ウィザードで利用するエージェントとグローバルへのインストールを選択する。この方法で導入したスキルは `update` で更新できる。他の方法で導入済みの場合は、そのインストール方法で更新する。

```bash
npx -y modern-web-guidance@latest install
npx -y modern-web-guidance@latest update
```

`skills-lock.json` の更新には、リポジトリルートで以下を実行する。生成された外部スキル本体はコミットせず、lockfileの差分を確認して反映する。

```bash
npx -y skills@latest add GoogleChrome/modern-web-guidance --skill modern-web-guidance --agent codex --yes --copy
```

Web実装では `search` → `retrieve` → 適用内容・フォールバックの確認を行う。`legacy-scan` はコードベース全体の近代化を依頼された場合に使う。Origin Trial・volatile featureのガイドは既定の制限に従い、必要性を確認してから明示的に有効化する。

## サーバー管理スクリプト

配置先は `apps/server/scripts/`。所属パッケージをcwdにしてBunで実行する。

```bash
cd apps/server
bun scripts/your-script.ts
```

サービスレジストリに依存するスクリプトは、利用前に初期化する。

```typescript
import { initServices } from "../src/infrastructure/bootstrap";

initServices();
```

`initServices` はサービスと設定の登録用で、DB migration完了やworker起動までを保証する入口ではない。処理に必要なbootstrap順序は既存の同種スクリプトに合わせる。サービスを使わない単独スクリプトへ不要な初期化を追加しない。

### バックエンドを組み込む場合

サーバーと同じサービス一式を Bun プロセス内で使う場合は、`@solid-imager/backend` から `createBackend` を読み込む。PGlite を使う場合は起動前に `DB_HOST=pglite`、`PGLITE_DATA_DIR`、`CONFIG_PATH` を設定し、対象 DB に `db:migrate` を適用しておく。`start()` はスキーマを確認するが、自動で移行しない。

```ts
import { createBackend } from "@solid-imager/backend";

const backend = createBackend({ backgroundWorker: false });
try {
	await backend.start();
	const sources = await backend.client.sources.list();
	console.log(sources.length);
} finally {
	await backend.close();
}
```

`backend.client` は起動中の Bun プロセスから共有 oRPC ルーターを呼ぶ型付きクライアント。入力検証、出力検証、ライブラリ更新後のキャッシュ無効化を行う。呼び出しごとにヘッダーを渡すには `createBackend({ headers: () => new Headers(...) })` を使う。メディアリンクの基点は `mediaOrigin` で指定できる。既定の `views://mainview` でファイルを配信するにはホスト側の URL 処理が必要になる。

既定ではジョブワーカー、辞書更新、起動時のメンテナンスとファイル監視が有効になる。上の例ではこれらを起動しない。HTTP の受付と終了シグナルの処理は呼び出し側が担当する。新規リクエストを止め、処理中のリクエストが完了してから `close()` を呼ぶと、バックグラウンド処理の終了を待って DB を解放する。DB とサービス登録はプロセス内で共有するため、同時に起動できるのは 1 インスタンスまで。終了後は同じインスタンスを再起動できる。

## パスエイリアスの解決

`~/*` が解決できない場合は、まずcwdと `apps/server/tsconfig.json`、ルート設定との継承を確認する。serverでは `~/*` は `./src/*`、`scripts/**/*.ts` はinclude対象。

スクリプト実行のためだけに `baseUrl` を追加せず、実際の解決エラーを確認する。パッケージをまたぐimportには各workspaceの公開exportsを使う。


## 文言と表示言語

固定のUI文言は `packages/i18n/src/en.ts` と `ja.ts` に同じキーで定義し、
`@solid-imager/i18n` の `t` を使います。日本語が既定です。Web・Electrobunは
設定 → 画面表示から切り替えます。拡張機能はポップアップで選択します。

```tsx
import { t } from "@solid-imager/i18n";

<Button>{t("actions.save")}</Button>
```

保存・削除・キャンセルなどは `actions.*`、主要ナビゲーションは `navigation.*`
を共有します。新しい文には意味の分かるキーと `{count}` などの引数名を付け、
文全体を辞書に登録します。語順が言語で変わるため、翻訳した断片の連結は避けます。
キーの誤記、翻訳の不足、余分なキー、空の翻訳、引数名の不一致は型チェックで検出します。
不足時に原文や別言語で隠すフォールバックはありません。

`bun run lint:ui-text` はOxlintの独自ルールで、JSX本文・表示用属性・ラベル定義・
通知・フォーム検証・DOMへの文言設定と、ローカル定数やヘルパーを経由する直書きを検査します。
通常のlint、`bun run check`、コミット時のチェックにも接続しています。
辞書の用語・重複・埋め込み引数と検査ルールの回帰ケースは `bun run test` に含まれます。

ファイル名、タグ、作者名、ユーザー入力、サーバーから返された詳細、API識別子は翻訳しません。
テスト・生成コード・Design Labの静的プロトタイプは製品文言の検査対象外です。
独自の表示用propや通知APIを増やすときは `tools/ui-text.mjs` と対応するテストへ
表示先を追加してください。全ファイル・ディレクトリ単位で検査を無効化せず、
必要な例外は最小の箇所に理由を残します。

言語は端末の設定として保存し、切り替え時に再読み込みします。Web・Electrobunは
`localStorage`、拡張機能はサービスワーカーとコンテンツスクリプトでも共有できる
`chrome.storage.local` を使います。拡張機能を挿入済みの外部ページは再読み込み後に
新しい言語になります。外部サイトの `lang` 属性や保存データは変更しません。
WebのSSRでは `solid-imager.locale` Cookieをリクエスト単位で読み取り、本文と
`<html lang>` の言語を揃えます。ブラウザーは初回HTMLの言語でhydrationを行います。
`localStorage` だけに保存された既存設定は初回表示後にCookieへ移行します。
Cookieを保存できない場合はhydrationの完了後に`localStorage`の言語を適用します。
サーバー処理で言語を明示する場合は `createTranslator(locale)` を使います。
フォームの標準検証メッセージと動画コントロールも表示言語に合わせます。
外部UIの翻訳は、部品の初期化前にブラウザー内で登録します。

## 統計画面のタイムゾーン

統計画面の初回アクセスでは、ブラウザーでタイムゾーンを取得してから集計します。
次回以降は保存したタイムゾーンを使ってサーバーで集計し、初回HTMLに反映します。
