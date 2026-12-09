# 開発環境と管理スクリプト

構成・共通規約・検証コマンドは [AGENTS.md](../AGENTS.md) を参照する。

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

PGlite と PostgreSQL のどちらも、同じコマンドでマイグレーションを適用します。

```bash
bun run --cwd apps/server db:migrate
```

Drizzle 0.x から更新する既存環境では、DBをバックアップしてから `db:migrate` を実行する。初回実行時にDrizzleが適用履歴をv1形式に更新し、未適用のマイグレーションを実行する。リポジトリの履歴は `bun run --cwd apps/server db:check` で検証できる。schemaやrepositoryの変更は `database-schema` を参照する。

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

## パスエイリアスの解決

`~/*` が解決できない場合は、まずcwdと `apps/server/tsconfig.json`、ルート設定との継承を確認する。serverでは `~/*` は `./src/*`、`scripts/**/*.ts` はinclude対象。

スクリプト実行のためだけに `baseUrl` を追加せず、実際の解決エラーを確認する。パッケージをまたぐimportには各workspaceの公開exportsを使う。


## 文言と表示言語

固定のUI文言は `packages/i18n/src/en.ts` と `ja.ts` に同じキーで定義し、
`@solid-imager/i18n` の `t` を使います。日本語が既定です。Web・Tauriは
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

言語は端末の設定として保存し、切り替え時に再読み込みします。Web・Tauriは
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
