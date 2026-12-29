# solid-imager

AI生成画像などのメディアを管理する包括的なメディア管理システム。

## 機能

- 複数メディアソース対応（ローカル/SFTP/S3）
- メタデータ管理（プロンプト、タグ、キャラクター、IP）
- 検索・ソート・サムネイル生成
- リアルタイム更新 (SSE)
- AI自動タグ付け
- EmbeddingGemma 2 による画像の類似検索・日本語の自然言語検索

### MCP からメディアを操作する

Web とリモート接続中の Electrobun の **Settings → MCP** で、接続先サーバーの公開候補を検索し、HTTP MCP と WebMCP の公開先を個別に選んで **Save Changes** で保存します。HTTP MCP の初期設定は次の6件です。

| ツール | 操作 |
| --- | --- |
| `list_sources` | ソースの `id`、名前、種類と、ローカルソースの場合は `directory` を返します。`path` を指定すると登録済みのローカルディレクトリを確認できます。`limit` と `offset` でページを取得し、続きがあれば `nextOffset` が返ります。 |
| `create_local_source` | サーバー上のディレクトリを `name`、`path`、任意の `description` で登録します。登録したソースの `id`、名前、種類と、初回スキャンの予約を示す `scan: "scheduled"` を返します。 |
| `search_media` | キーワード・タグ・ソースで検索します。結果には `id`、`mediaSourceId`、ファイル名、種類、寸法、`thumbnailUrl` が含まれます。`limit` と `offset` でページを取得できます。 |
| `get_media_details` | 検索結果の `mediaSourceId` を `sourceId`、`id` を `mediaId` に渡すと、原本の `contentUrl`、`thumbnailUrl`、メディアの基本情報、生成パラメーター、作者、キャラクター、作品（IP）、タグを取得できます。 |
| `find_tags` | 既存タグを名前で部分一致検索し、編集に必要なタグ ID を取得します。 |
| `edit_media_tags` | 1件のメディアに対して `action`（`add` または `remove`）と `tagIds` を指定します。追加は positive タグ、解除は指定 ID のすべての割り当てが対象です。 |

**HTTP MCP** — MCP クライアントの接続方式に Streamable HTTP を選び、起動中の Web サーバーの URL に `/api/mcp` を付けます。本番サーバーをローカルのポート 3000 で起動した場合は `http://localhost:3000/api/mcp` です。既定ではループバックのホスト名を許可します。リバースプロキシ経由で使う場合は、サーバーの環境変数 `MCP_ALLOWED_HOSTS` に公開ホスト名を設定し、Web UI と同じアクセス制御を適用してください。

**ジョブ通知（実験的）** — HTTP MCP で `jobs_list` を有効にすると、MCP 2026-07-28 以降の Events 拡張から `job.completed` と `job.failed` を購読できます。`events/list` で確認し、`events/stream` に `{"name":"job.completed","arguments":{"jobId":"対象ジョブのUUID"}}` を渡します。`arguments` を省略すると全ジョブが対象です。通知データは `jobId` のみで、インポートバッチ内部の作業は除外します。接続中の新しい通知だけを届けるため、再接続時は `jobs_list` で状態を確認してください。Webhook とポーリングには対応していません。

メディアの配信用 URL は `API_PUBLIC_ORIGIN` を優先し、省略時はリクエストのオリジンを使います。TLS をリバースプロキシで終端する場合は、クライアントがアクセスできる HTTPS オリジンを設定してください。

**WebMCP** — 対応ブラウザで HTTPS または localhost の Web UI を開くと、ツールがそのタブに登録されます。Chrome で試すには `chrome://flags/#enable-webmcp-testing` を有効にして再起動してください。[Chrome の WebMCP ガイド](https://developer.chrome.com/docs/ai/webmcp)

- `search_media`: 検索画面に移動し、キーワード・タグ・ソースの条件と結果を表示します。既存の検索条件を置き換え、検索履歴として「戻る」や再読み込みで復元できます。
- `open_media`: HTTP の `get_media_details` に相当する画面操作です。対象画像とメタデータを開きます。
- `edit_media_tags`: 対象画像を開いて編集し、画面上のタグが更新されてから完了します。
- `get_current_view`: 表示中の画像、検索結果、選択状態を確認します。`limit`（最大5件）と `offset` で取得し、`next_offset` があれば次のページを取得できます。
- `find_tags`、`list_sources`、`create_local_source` も利用できます。検索・一覧の応答は短いページ単位です。

既存の画面随伴ツールは操作の開始・完了・失敗を通知します。ダイアログや Settings を開いている場合、画面を切り替える操作は編集を保護するため実行せず理由を返します。HTTP MCP は画面を遷移させません。

追加の候補は oRPC の契約から生成します。たとえば `tags.list` は `tags_list` として両方で公開でき、WebMCP ではタブを移動せずにデータを返します。設定 API、イベント購読、ファイルやバイナリを扱う API は対象外です。新しい候補は初期状態で非公開です。

類似検索の `media_searchSimilar` と自然言語検索の `media_searchSemantic` も公開できます。結果は `search_media` と同じ一覧項目を含み、各メディアに `cosineDistance` が加わります。距離が小さい順に返ります。

WebMCP で `ai_startCcipExtraction` を公開すると、`showJob: true` を指定して CCIP 特徴抽出を登録し、返された `jobId` の詳細を Jobs 画面で開けます。省略時はジョブを登録したタブに留まります。登録後に別画面へ移った場合もジョブは有効で、結果の `presentation: "unconfirmed"` は表示を確認できなかったことを示します。受け取った ID でジョブを確認できます。

`select_search_source` は Settings → MCP で個別に公開できます。検索フィルターを開いた状態で `sourceId` にソース ID を渡すと、他の条件を保持したままソース欄を変更します。`null` を渡すと「すべてのソース」に戻ります。フィルターは開いたままなので、条件を確認してから閉じられます。

サーバーの `config.json`（通常版はリポジトリ直下からの起動時に `apps/server/config.json`、[単体 AOT 版](docs/development.md#bun-15-の実験的な-aot-でサーバーを起動) は既定で `~/.config/solid-imager/config.json`、パス変更は `CONFIG_PATH`）でも同じ公開リストを指定できます。次の例では HTTP からは検索だけを許可し、ブラウザーでは現在の画面とタグ一覧を参照できます。

```json
{
  "mcp": {
    "http": ["search_media"],
    "web": ["get_current_view", "tags_list"]
  }
}
```

各配列はその公開先で許可するツール名の全件です。空配列で全件非公開になります。設定画面からの保存は稼働中のサーバーに反映され、ファイルを直接編集した場合はサーバー再起動時に読み込みます。外部 MCP クライアントが一覧をキャッシュしている場合は、ツール一覧を再取得してください。

### EmbeddingGemma 2 検索

1. `bun run --cwd apps/server db:migrate` を適用し、Manager → Vector extraction で **EmbeddingGemma 2** を選んでローカル画像の索引を作成します。
2. 検索バーに `text:赤い服のキャラクター` と入力して Enter を押すか、フィルター内「自然言語検索」に文章を入力します。画像詳細の More actions → Find similar (EmbeddingGemma 2) からは画像を基準に検索できます。Web と Electrobun で共通です。
3. 新規登録画像も自動で索引化する場合は、Settings → Jobs の **Enable Auto EmbeddingGemma 2 Extraction** を有効にします（初期値は無効）。

画像と検索文は dghs の Q8・768 次元モデルで符号化し、専用ワーカーで実行します。推論先は全モデル共通の Settings → AI Service の Provider / Device 設定に従い、GPU も同じ設定を使います。Q8 はモデルの重み形式で、CPU/GPU の選択とは独立しています。初回はモデルがダウンロードされます。AI のリモート URL を設定している場合は、同じ API に対応したサーバーへ推論を委譲し、推論サーバー側の共通 Provider / Device 設定を使います。検索にはソースと結果件数を適用し、通常のタグ・ファイル名条件は適用しません。索引作成後に更新された画像は、再抽出されるまで検索結果から除外します。CCIP の索引とは独立しています。

Intel GPU で実行する場合は、推論サーバーに OpenVINO 対応の ONNX Runtime と OpenVINO C ライブラリ（`openvino_c`）を用意し、Settings → AI Service の Provider で **Intel GPU**（`intel_gpu`）を選択します。Q8 モデルは初回推論時に自動変換されるため、手動変換や Python は不要です。変換には時間と追加のディスク容量が必要です。生成物は `IU_HOME/embeddinggemma2/openvino`（既定では `~/.cache/dghs-imgutils/embeddinggemma2/openvino`）に保存され、次回以降は再利用されます。

## 技術スタック

```
Runtime: Bun
Framework: Solid 2 + TanStack Start
API: oRPC v2
UI: Solid UI + UI SDK + Tailwind CSS
Notifications: UI SDK Toast
Database: PostgreSQL / PGlite
ORM: Drizzle ORM
Validation: ArkType
AI/ML: dghs-imgutils-rs
Testing: Vitest / Playwright
Tooling: Vite / Oxlint / Oxfmt
```

### プロジェクト構成（モノレポ）

- `apps/server/`: メインサーバー (TanStack Start + oRPC)。バックエンドAPIとWeb UIを統合。
- `apps/desktop/`: Electrobun アプリ。Web 版の Nitro 本番ビルドを同梱する。[配布検証](apps/desktop/README.md)
- `apps/cli/`: メディア管理・同期用CLIツール。
- `apps/xtracter/`: メディア収集用ブラウザ拡張機能。
- `packages/core/`: ドメインモデル、ArkTypeスキーマ、contract、各種 port。
- `packages/application/`: ユースケース・アプリケーションサービス。
- `packages/db/`: Drizzle schema、DB repository 実装、transaction manager。
- `packages/ui/`: 共通UIコンポーネントライブラリ。
- `packages/client/`: oRPC client factory などの共有クライアント基盤。

oRPC は全クライアントとサーバーで `2.0.0-beta.55` に固定しています。更新時は Web とサーバー、Electrobun、CLI、xtracter、およびリモート推論先の Solid Imager を同じリリースに揃えてください。

人物検出にリモート AI サーバーを使う場合、領域のプレビューと保存時の背景透過も同じサーバーで実行します。背景透過には選択範囲の PNG だけを送信します。先にリモート側を `POST /api/ai/regions/segment` 対応版へ更新してください。リモート側が未対応または通信できない場合、背景透過はエラーになります。

## 人物領域の一括レビュー

1. **管理 → ツール → 領域一括レビュー**（`/manager?review=true`）を開き、**全画像の未検出分を処理** を押します。全ローカルソースの未検出画像をバックグラウンドで処理します。リモート AI を設定している場合、検出対象の画像はそのサーバーに送信されます。
2. **確認待ち** では実線が候補、破線が登録済みの領域です。検出が 0 件の画像も並びます。画像を開くと枠の修正・追加や誤検出の除外ができます。編集時は枠内をドラッグして移動し、四辺と四隅をドラッグしてサイズを変更します。**スキップ** は確認を保留し、**登録して次へ** は残りの候補を登録して確認済みにします。候補がない画像は **確認完了して次へ** で進めます。
3. **確認待ち** では、登録済みの領域がある画像にチェックが入ります。手動で付け外ししたチェックは同じタブでの再読み込みやページ移動後も保持されます。チェックを外した画像でも **選択した領域を保存** を押すと再びチェックが入ります。
4. 一覧で複数の画像を選ぶと、選択した画像の候補をまとめて登録し、確認済みにできます。**表示分をすべて選択** は現在のページだけが対象です。一括登録では特徴量やタグの抽出は行いません。

画像を開いた状態で **← / →** キーを押すと、ページをまたいで前後の画像へ移動できます。**Shift + Enter** で確認を完了し、**Esc** で一覧に戻ります。枠の編集中は先に保存またはキャンセルしてください。絞り込み、ページ、編集中の画像は URL から復元できます。未保存の変更は復元されません。

検出中も同じ画面でレビューできます。検出ジョブが終わると一覧を自動で更新します。編集中は一覧に戻ったときに反映します。途中経過を見るには **更新** を押します。画面を離れても処理は続きます。**ジョブで進捗を確認** から対象ごとの状況を確認し、キャンセルや再試行ができます。元画像の更新日時が変わると再び未検出になります。

## セットアップ

```bash
bun install
cp apps/server/.env.example apps/server/.env
bun run --cwd apps/server db:migrate
bun run dev
```

Aubeを使う場合は、依存関係のインストールとスクリプト実行を次のように置き換えられます。

```bash
aube i
aube -F @solid-imager/server run db:migrate
aube dev
# 本番ビルド済み成果物の起動: aube start
```

Aubeで全workspaceの依存関係を更新する場合は、root packageだけを対象にする
`aube upgrade` を直接実行せず、次のコマンドを使用してください。

```bash
bun run deps:update:aube
# equivalent: aube update -r
```

`-r` を省略すると、Aube 2.2.0では共有 `aube-lock.yaml` からworkspaceの
importerが削除され、依存関係を解決できなくなります。通常のインストールは
引き続き `aube i` を使用します。Bun側の依存関係を更新した場合は
`bun.lock` も合わせて更新してください。

PGliteとPostgreSQLは同じ `db:migrate` コマンドを使います。接続先は `apps/server/.env` で設定します。[DBのセットアップ](docs/development.md#セットアップ)

PostgreSQL 接続は Bun.SQL を既定で使用します。Bun.SQL は `COPY` のストリーミングと `LISTEN/NOTIFY` に対応しており、バックアップ復元ではメディアとタグの関連行の一括取り込みに `COPY` を使います。`DB_POSTGRES_DRIVER=node-postgres` を設定すると `pg` に切り替えられます。

画像処理はサムネイル変換と寸法取得を Bun.Image に寄せ、EXIF/コメント抽出と AI 用 crop は互換性のため sharp を継続利用します。

Bunランタイムの画像変換とPostgreSQL接続を個別に確認するスモークテストも用意しています。

```bash
bun run --cwd apps/server validate:bun-image
BUN_SQL_TEST_DATABASE_URL=postgres://user:password@localhost:5432/solid_imager \
  bun run --cwd apps/server validate:bun-sql
```

### AI ネイティブ依存（GPU 対応）

AI自動タグ付けに使用する `dghs-imgutils-rs` は Rust の N-API アドオンです。インストール時に GitHub Releases からビルド済みバイナリを取得し、チェックサムを検証します。Rust toolchain は不要です。対応プラットフォームは Linux x64 (glibc)、Windows x64、macOS x64/arm64 です。

```bash
bun install
```

Aube を使う場合:

```bash
aube i
```

推論には対応する ONNX Runtime の共有ライブラリが実行環境に必要です。`ORT_DYLIB_PATH` にそのファイルを指定し、プロバイダーとその依存ライブラリを動的ローダーから参照できるようにします。例えば Linux では次のように設定します。

```bash
export ORT_DYLIB_PATH=/opt/onnxruntime/lib/libonnxruntime.so
export LD_LIBRARY_PATH=/opt/onnxruntime/lib:${LD_LIBRARY_PATH:-}
```

CUDA を使用する場合は CUDA 対応の ONNX Runtime、NVIDIA ドライバー、CUDA および cuDNN が必要です。

### 本番コンテナ

本番の `app` は、`Dockerfile` のビルドステージで依存関係をインストールし、`build:aot` で [Bun AOT 版](docs/development.md#bun-15-の実験的な-aot-でサーバーを起動) を生成します。実行ステージは Debian slim に FFmpeg と CA 証明書を追加し、`/usr/local/bin/imager-aot` を直接起動します。ホストでの Bun のインストールや成果物のマウントは不要です。

起動前に PostgreSQL の接続情報と[マイグレーション](docs/development.md#セットアップ)を確認し、`nginx.conf.example` を `nginx.conf` にコピーして接続先を `app:${NITRO_PORT}`、HTTP の待ち受けを `listen ${NGINX_PORT};` に切り替えます。メディアのマウントは `compose.production.override.yml.example` を `compose.production.override.yml` にコピーし、DB に登録したパスに合わせて編集します。

```bash
docker compose -f compose.yml -f compose.production.yml -f compose.production.override.yml up -d --build
```

[GitHub Actions](.github/workflows/publish-image.yml) は `main` への push で `ghcr.io/hmjn023/solid-imager:latest`、`develop` への push で `ghcr.io/hmjn023/solid-imager:develop` を公開します。どちらも `linux/amd64` 向けで、`sha-<40桁のコミットSHA>` タグでバージョンを固定できます。

GHCR のイメージを使う場合は、上のビルドコマンドの代わりに以下を実行します。非公開パッケージの場合は、事前に GHCR にログインしてください。

```bash
APP_RUNTIME_IMAGE=ghcr.io/hmjn023/solid-imager:latest \
  docker compose -f compose.yml -f compose.production.yml -f compose.production.override.yml up -d --no-build --pull always
```

| 名前付きボリューム | コンテナ内の保存先 | 内容 |
| --- | --- | --- |
| `app-data` | `/app/apps/server` | `config.json`、サムネイル、ジョブなどのキャッシュ |
| `model-cache` | `/home/bun/.cache` | AI モデルなどのキャッシュ |

**旧構成から移行する場合**は、初回起動前に旧 `APP_ARTIFACT_DIR` 配下の `apps/server/config.json` と必要な `apps/server/.cache` を専用ディレクトリにコピーします。例えば `/srv/solid-imager/data` にコピーした場合は、override の `app.volumes` に `/srv/solid-imager/data:/app/apps/server` を追加し、UID 1000 に書き込み権限を付与してください。旧 `apps/server/.env` の追加設定は override の `environment` に移します。旧ランタイム専用イメージを指定していた場合は `APP_RUNTIME_IMAGE` を解除するか、AOT 版を含むイメージに変更してください。

mise Daemons で PostgreSQL・Bun・nginx を起動する場合は、[開発環境と管理スクリプト](docs/development.md#mise-でサービスを起動)を参照してください。

## main 向け PR のテスト

[Main PR tests](.github/workflows/main-pr-tests.yml) は `main` 向け PR の作成・更新・再オープン時とマージキューで、通常テスト、PostgreSQL 18 の復旧テスト、Electrobun 用 Web ビルドと型検査、UI ブラウザーテスト、コンポーネント E2E、開発版・本番版の全対応幅のアプリ E2E を並列で実行します。いずれかが失敗してもほかのテストは続行します。

全テストの成功をマージ条件にするには、GitHub の `main` の保護ルールで `All main PR tests` を必須ステータスチェックに指定します。

## 主要スクリプト

| コマンド                                            | 用途                      |
| --------------------------------------------------- | ------------------------- |
| `bun run dev`                                       | 開発サーバー起動          |
| `aube dev`                                          | Aube経由の開発サーバー起動 |
| `aube start`                                        | Aube経由の本番サーバー起動 |
| `bun run check`                                     | lint / format / typecheck |
| `bun run test`                                      | 全workspaceの通常テスト   |
| `bun run test:browser`                              | Chromium で共有 UI を検証 |
| `bun run test:e2e`                                  | devの代表ケースと本番のアプリE2E（操作ごとに画面幅を選択） |
| `bun run test:e2e --changed`                        | HEADとの差分に関係する本番・コンポーネントE2E |
| `bun run test:e2e --changed=develop --list`         | developと比べて実行するテストを一覧表示 |
| `bun run test:e2e --mode=smoke`                     | devの代表ケースだけを検証 |
| `bun run test:e2e --mode=dev route-reload.spec.ts`  | 編集中のspecだけをdevで検証 |
| `bun run test:e2e --mode=production`                | 本番ビルドのアプリE2Eを最大3並列で検証 |
| `E2E_MATRIX=1 bun run test:e2e --mode=production`   | 本番のみで全対応幅のテストを実行 |
| `bun run test:e2e --mode=components`                | DB不要のコンポーネントE2E |
| `bun run test:e2e --mode=full`                      | dev・本番で全対応幅のアプリE2E |
| `bun run format`                                    | Oxfmtによるformat         |
| `bun run lint`                                      | lint                      |
| `bun --filter @solid-imager/server run db:generate` | マイグレーション生成      |

ローカルでは入力が同じなら本番サーバーのビルドを再利用します。画像の推論は隔離テスト用の軽量設定を使います。全画面幅で通常の推論設定を使い、キャッシュを無効にして実行するには `E2E_MATRIX=1 E2E_FRESH=1 bun run test:e2e --mode=production` を使います。失敗時はスクリーンショットを保存します。動画とトレースも残す場合は `E2E_RECORD=1` を付けます。[差分実行・並列数・レポートの確認方法](docs/testing-audit.md#実行方法)

## 設定ファイル

| ファイル                           | 用途                     |
| ---------------------------------- | ------------------------ |
| `packages/db/src/schema.ts`        | Drizzle DBスキーマ       |
| `apps/server/drizzle.config.ts`    | DB接続、マイグレーション |
| `.oxlintrc.json` / `.oxfmtrc.json` | Linter/Formatter         |
| `vitest.config.ts`                 | Vitest projects          |
| `apps/server/playwright.config.ts` | E2Eテスト                |
| `compose.yml`                      | PostgreSQL (Docker)      |

## 詳細

- **テストの棚卸し・実行方針**: [テスト棚卸し](./docs/testing-audit.md)
- **API 仕様と実行**: 起動中のサーバーの `/docs/scalar`（Web・Electrobun の「API Docs」）で操作を選び、**Test Request → Send** から実行できます。[OpenAPI 仕様](./apps/server/public/openapi.json) は `/openapi.json` で配信します。アプリ・CLI・拡張機能は `OpenAPILink` で同じ `/api` を呼びます。`curl http://localhost:3000/api/sources` でソース一覧、`GET /api/sources/{sourceId}/media/{mediaId}/content` で原本を取得できます。
- **Web・デスクトップ共通画面**: [Web ルート](./apps/server/src/routes/)、[Electrobun ホスト](./apps/desktop/src/)
- **UI実装状況**: [REPORT.md](./REPORT.md)（Web / Electrobunの共有画面）
- **DBスキーマ**: `packages/db/src/schema.ts`
- **本番DB移行**: [PostgreSQL 18 / UUIDv7移行手順](./docs/operations/postgresql-18-uuidv7-migration.md)
- **開発ルール**: [AGENTS.md](./AGENTS.md)

### リバースプロキシ経由での API 公開

リバースプロキシが `/imager/` を取り除いて転送する場合、Scalar は `/imager/docs/scalar` から `/imager/openapi.json` を読み、`/imager/api` に送信します。TLS をプロキシで終端する場合は、サーバーに `API_PUBLIC_ORIGIN=https://imager.example.com` のように公開 Origin を設定してください。設定値にはパスを含めません。

`/api` は削除や設定変更も実行できます。Origin 検証はブラウザーからのクロスサイト送信を防ぎます。外部公開時はリバースプロキシなどで利用者の認証・アクセス制御を設定してください。
