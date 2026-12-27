# Electrobun 配布検証

Linux x64（glibc）のデスクトップ向けに、共有バックエンド、PGlite、sharp、FFmpeg、FFprobe を同梱した検証専用アプリを作る。通常起動では CEF に既存の Solid SPA のライブラリを表示する。ウィンドウを閉じると画像配信、ワーカー、DB を終了する。初回は Tauri の接続設定を読み取り、選択済みのサーバーがあれば接続する。

## 実行

ルートの `bun run build` からは Linux x64 専用の配布処理を除外している。配布物を作る場合は `bun run --cwd apps/desktop build` を明示的に実行する。

動画ツールは `ffmpeg-static` と `@ffprobe-installer/linux-x64` から取得し、配布物の `bun/_libs/video` に実行ファイルとライセンス・配布元情報を配置する。ビルド時に両方の起動を確認する。インストール先のシステムに FFmpeg と FFprobe は不要。配布検証では動画処理中だけ PATH を空の一時ディレクトリに切り替え、生成した2フレームのうごイラ ZIP から MP4 への変換、動画サイズ取得、WebP サムネイル生成を確認する。

ルートで `bun install` を実行した後、次のコマンドで stable ビルドからインストール、再起動まで検証する。初回は Electrobun の CLI が Hutch とランタイムを取得する。ビルドには unzip と PyPI への接続が必要。

```sh
bun run --cwd apps/desktop smoke
```

GTK と WebKitGTK 4.1、tar、利用可能なディスプレイが必要。画面のない Linux では Xvfb と xauth を用意して実行する。

```sh
xvfb-run -a -s "-screen 0 1280x960x24" bun run --cwd apps/desktop smoke
```

ビルドだけなら `bun run --cwd apps/desktop build`、生成済みの `artifacts-cef/linux-x64-SolidImagerProbe-Setup.tar.gz` の再検証は `bun run --cwd apps/desktop verify` を使う。

### Linux で CEF と WebKitGTK を比較する

Linux では CEF が既定で、`--disable-smooth-scrolling` でホイール入力後の慣性を抑える。WebKitGTK を使う場合はビルドと検証の両方で `SOLID_IMAGER_CEF=0` を指定する。

```sh
SOLID_IMAGER_CEF=0 bun run --cwd apps/desktop build
SOLID_IMAGER_CEF=0 bun run --cwd apps/desktop verify
```

CEF 版は `artifacts-cef/`、WebKitGTK 版は `artifacts/` に出力する。両版のインストーラー名とアプリ ID は共通なので、同じホームにインストールすると切り替わる。比較時は各版を別の一時ホームにインストールする。`verify` は実行ごとに一時ホームを作る。

Linux の CEF では `views://mainview` からの fetch が `Origin: null` になる。CEF 版だけで起動時に生成する確認用キーを IPC で渡し、中継先への fetch で検査する。このヘッダーは転送前に削除する。

### Linux CEF の互換性対応

Electrobun 2.0.8 のヘルパーは、Chromium が fork 後にスタック保護用の値を変更すると、終了時に古い値を照合して異常終了することがある。`--no-zygote` でヘルパーを個別に起動する。Electrobun の更新時には、Linux のサンドボックス設定とこのフラグの互換性を再確認する。

同バージョンの展開処理は CEF に別ファイルとして含まれない `libEGL.so` と `libGLESv2.so` にもリンクを作る。インストール・更新後の初回起動時に、リンク先が存在しない標準の2本だけを削除する。読み取り専用の場合は警告を出して起動を続ける。`verify` は起動後のリンク切れと、ランチャーが正常終了しても子プロセスに発生した `stack smashing detected` を検査する。

## 通常起動と自動検証

配布用インストーラーを展開して `./installer` を実行し、SolidImagerProbe を起動すると `#/search` が開く。通常起動では検証用のデータを作成しないため、新規環境では空のライブラリが表示される。`verify` が一時 HOME のランチャーにだけ `SOLID_IMAGER_VERIFY=1` を指定し、以下の検証を行う。WebView の画面遷移と遅延画像読み込みを確認するため、検証中もウィンドウを表示する。

`bun run --cwd apps/desktop build:spa` は [共有 SPA](../../packages/desktop-spa/src/main.tsx) を Vite の `electrobun` モードで `.runtime/spa` に出力する。[共有 Vite 設定](../../packages/desktop-spa/vite.ts) がルートを生成する。`apps/tauri` や Tauri プラグイン、Rust は不要。配布用ビルドは引き続きモノレポの共有パッケージと `apps/server/drizzle` の SQL を使う。

`electrobun.html` が先に SDK と IPC クライアントを読み込み、共有 SPA がルーターと QueryClientProvider を起動する。IPC がなければ起動を中止する。通常の Tauri ビルドは従来の HTTP クライアントを使う。

## ローカルとリモートの切り替え

サイドバーの「サーバー接続」で接続先を追加・編集・削除し、接続を確認できる。新規登録したサーバーはそのまま選択される。選択中のサーバーを削除するとローカルに戻る。接続に失敗した場合は再試行するか、同じ画面から別のサーバーや「ローカルに切り替え」を選ぶ。ローカルのファイルや DB の内容はリモートと同期しない。

初回は Tauri のアプリデータ配下の `dev.hmjn.solid-imager.desktop/settings.json` から `serverSettings` の接続先一覧と選択 ID だけを読み取る。Linux のアプリデータは `$XDG_DATA_HOME` または `~/.local/share`。旧形式の末尾 `/api/rpc` は取り除く。資格情報を含む URL や HTTP(S) 以外の接続先は除外し、有効な選択がなければローカルで起動する。以降は `~/.solid-imager-probe/connections.json` を使い、Tauri 側の設定変更は取り込まない。

[接続処理](src/connections.ts) は選択中のサーバーの `/api/` 配下だけにリクエストを中継する。接続確認は設定取得に限定する。接続先の切り替え時は WebView を再読み込みし、以前の中継 URL と通信を無効にする。ローカルでは IPC、リモートでは同じ SPA の HTTP クライアントを使う。リモート利用中も内蔵バックエンドとローカルジョブは動作を続ける。

`smoke` は一時領域内に Tauri 形式の設定を用意し、異なるポートの模擬サーバー A と B でプロジェクト、同一 ID の画像、ジョブイベントを照合する。続いて HTTP 503 の接続先からローカルに戻り、再起動時にもローカル選択が維持されることを確認する。実際の Tauri 設定は読み書きしない。

## 外部画像と Pixiv の接続

- X と FANBOX の取り込みプレビューはそれぞれ `pbs.twimg.com` と `downloads.fanbox.cc` の HTTPS 画像に対応する。拡張機能からの返信が必要な作者の X アカウント照合はリモート接続時のみ表示する。
- 検索条件、履歴、メディアの移動履歴、一括ジョブの追跡は接続 ID と URL ごとに分離する。

Danbooru の投稿詳細では `donmai.us` とそのサブドメインの画像・動画を HTTPS で直接表示する。URL 指定のアップロードは配信元が CORS で読み取りを許可した HTTPS 画像に対応する。取得時に Cookie と参照元は送らない。配信元が読み取りを許可していない場合は、保存済みのファイルを選んでアップロードする。

ローカルライブラリの Pixiv 接続は Cookie 入力を使う。拡張機能の接続コードはリモートサーバー利用時に選べる。非ループバックの HTTP サーバーには Pixiv の認証情報を送信できない。

## ローカルフォルダの追加

ライブラリまたはサイドバーの「ソースを追加」で OS のフォルダ選択ダイアログを開く。Bun が選択したディレクトリの実体を確認し、フォルダ名をソース名として登録する。キャンセル時は変更しない。登録済みのフォルダを別のシンボリックリンクから選んでも重複登録しない。WebView から登録するパスは指定できない。

共有の `sources.create` がファイル監視を開始し、初回スキャンを行う。登録とサムネイル生成はバックエンドの処理を使う。Bun はソースの変更通知を Electrobun IPC で転送し、画面側で一覧と件数を更新する。手動の再スキャンは `sources.sync` を使う。監視対象の中にあるドットファイルや隠しディレクトリは監視から除外する。

サイドバーの各ソースの「…」から名前・説明の編集、同期、削除を行う。フォルダのパスは読み取り専用。削除は確認後に監視を停止してライブラリから登録を外し、生成した大小のサムネイルを削除する。ディスク上の元ファイルは残す。表示中のソースを削除すると検索画面に戻る。

スキャン中は対象の列挙後に追加・変更・削除の処理件数と合計を表示する。サムネイル生成は別ジョブで進む。登録フォルダ自体が見つからないときは個々の画像を登録解除しない。フォルダの場所や権限を復旧して「同期」を選ぶ。監視の再開に失敗した場合は同期も失敗として表示する。監視の準備中にアプリを終了すると、同期待ちを解除し、監視の停止を確認してから DB を閉じる。

ネイティブダイアログを確認するには、通常起動で画像を含むテスト用フォルダを選ぶ。サブフォルダの画像も表示されたら、別の画像をそのフォルダにコピーし、その後フォルダ外に移動する。画面を再読み込みせずにタイルとソース件数が増減することを確認する。書き込み中のファイルは安定するまで監視処理が待機する。

## ジョブ管理

「管理」から不足している 256px サムネイルの生成、一括タグ付け、CCIP・EmbeddingGemma 2 のベクトル抽出を開始できる。「ジョブ」では種類と状態で絞り込み、行を選んで対象ごとの状態、進捗、失敗件数を確認する。実行中のジョブにはキャンセルを要求できる。取消確定後は未完了の対象を再開でき、失敗時は失敗した工程だけを再実行できる。完了済みの作業は保持する。

Electrobun は新規バッチに対象ごとの処理記録を作る。既存 DB の保存先や過去のジョブは変換しない。旧形式の親ジョブでは操作が制限される。Bun はジョブ通知を WebView に送信し、画面は oRPC の `jobs.events` を通じて購読する。直近 60 秒の最大 100 イベントを再送し、進捗は TanStack Query の一覧・詳細に反映する。画面を閉じると購読を解除する。

通常の `verify` は初回起動時に一時 HOME 内の検証フォルダを一時的に移動し、サムネイル生成が 2 件失敗したことを確認する。フォルダを復旧してジョブ詳細で再実行し、両方の対象が完了するまで待つ。この検証中のファイル未検出ログは意図したもの。

## AI モデルと ONNX Runtime

Electrobun の「設定」では AI モデルの容量、取得状況、進捗を確認できる。ダウンロードはキャンセル・再試行できる。取得済みのモデルは確認後に削除できる。削除しても生成済みのタグやベクトルは残る。ジョブ実行中は削除を制限する。

「管理」で一括処理を開始すると、必要なモデルがなければジョブ登録前に自動取得する。通信量を抑えたい場合は必要なモデルだけを「設定」で事前に取得する。モデルはインストーラーに含めず、Hugging Face からユーザー専用の `~/.solid-imager-probe/models/hub` に保存する。サーバーや既存の Hugging Face キャッシュとは共有しない。

| 処理 | モデル | ダウンロード容量 |
| --- | --- | ---: |
| キャラクター特徴量 | CCIP | 約 150 MB |
| 一括タグ付け | PixAI Tagger v0.9 | 約 1.27 GB |
| 画像ベクトル | EmbeddingGemma 2 Q8 | 約 542 MB |

[モデル一覧](src/catalog.ts) で取得先とリビジョンを固定する。各ファイルを一時ディレクトリに書きながらバイト数と SHA-256 を検査し、すべて揃ってから推論に使う。キャンセルした場合は途中のファイルを破棄し、次回は最初から取得する。

[ビルド処理](scripts/stage.ts) は PyPI の ONNX Runtime 1.29.0 CPU 版 wheel の SHA-256 を検査し、共有ライブラリとライセンス・第三者通知を抽出する。配布先に Python やシステム版 ONNX Runtime は不要。Linux x64 glibc 向けで、GPU 用のランタイムは含まない。

次の検証では空の一時 HOME で設定画面から CCIP を取得し、キャンセル・再開と再起動後の再推論、モデル削除を確認する。再起動時は Hugging Face のオフライン設定と無効な HTTPS プロキシを使う。Linux の `/proc` で推論プロセスが読み込んだ ONNX Runtime の場所も確認する。

```sh
SOLID_IMAGER_VERIFY_AI=1 xvfb-run -a -s "-screen 0 1280x960x24" bun run --cwd apps/desktop verify
```

さらに `SOLID_IMAGER_VERIFY_ALL_MODELS=1` を併用すると、PixAI と EmbeddingGemma 2 の初回自動ダウンロードと各 2 枚の推論も行う。合計約 2 GB の通信が発生する。

## 類似画像検索と意味検索

「管理」→「ベクトル抽出」で CCIP または EmbeddingGemma 2 を選び、検索候補の画像を索引に登録する。画像詳細の個別抽出も使える。モデルのダウンロードだけでは画像の索引は作られない。

- 類似画像検索は画像のメニューからモデルを選ぶ。CCIP は登録済みの基準ベクトルを使う。EmbeddingGemma 2 は基準画像のベクトルが未登録または古い場合に再計算する。検索結果から基準画像を除外する。
- 意味検索は検索欄に `text:オレンジ色の夕焼け` のように入力する。EmbeddingGemma 2 で文章をベクトル化し、登録済みの画像と照合する。

次の検証では、一時 HOME に CCIP と EmbeddingGemma 2 を取得し、テスト画像 2 枚を両方のモデルで索引に登録する。各モデルで基準画像を入れ替え、類似検索の除外と距離を検査する。次に 2 種類の日本語クエリで意味検索の順位が逆転し、WebView のグリッドにもその順番で表示されることを確認する。再起動後は再抽出前に同じ検索を行い、距離を照合してから画像単位の再抽出も確認する。全モデル検証にもこの手順を含む。

```sh
SOLID_IMAGER_VERIFY_SEARCH=1 xvfb-run -a -s "-screen 0 1280x960x24" bun run --cwd apps/desktop smoke
```

## 判定

検証スクリプトはインストーラーだけに一時 HOME を指定する。アプリの検証モードは一時ディレクトリ直下の専用フォルダ（`SOLID_IMAGER_VERIFY_ROOT`）を要求する。配布物のネイティブランチャーを別プロセスで2回起動する。各起動で同梱の SQL を使って専用 DB に未適用のマイグレーションを適用し、`@solid-imager/backend` の `createBackend().start()` でワーカーを含むサービスを起動する。同梱した `views://mainview/index.html#/manager` から `health`、`sources.list`、`projects.list` を並行して呼ぶ。WebView の検証が完了し、`close()` 後に DB ロックが消えた場合だけ結果を書き出す。両方の終了コードが 0 で、次の順に結果が出れば成功。

- `PASS write` でマイグレーション済みの PGlite に検証用スキーマ `probe` を作成し、ベクトルを1件保存する。WebView から既存の `projects.create` でプロジェクトを作成し、TanStack Query の一覧を無効化して再取得する。キャッシュ上の ID と日付型、`projects.get` の結果、既存の管理画面に表示されたプロジェクト名を照合する。sharp で 128×96 の PNG から 32×24 の可逆 WebP を生成し、復号した寸法と先頭画素を照合する。
- `PASS read` で前回の DB から行を読み、ベクトルの距離と文字列類似度がともに 1 であることを確認する。WebP も再度読み込んで検査する。`projects.list` と `projects.get` で前回のプロジェクトを取得し、検証スクリプトが2回の起動で返った ID を照合する。

自動検証ではネイティブダイアログの選択結果だけを一時フォルダに固定する。初回は `lagoon.png` が入ったフォルダを WebView から登録し、最初のサムネイルが表示されるまで待つ。その後に `sunset.png` を追加し、監視通知による自動更新を待つ。検証コードで DB へのメディア挿入やサムネイル生成は行わない。両方の起動で次を検証する。

1. 全件検索でグリッドに2枚が並ぶ。
2. `lagoon` の検索履歴を復元すると1枚だけ残り、WebView が選んだサムネイルを復号できる。
3. タイルのクリックで同じ ID の詳細画面を開き、原画像の寸法（960×640）と先頭画素を確認する。再起動前後でメディア ID も照合する。

終了時に一時 HOME を削除する。インストーラーを手動で実行した場合は通常のユーザー環境にインストールされ、アプリは `~/.solid-imager-probe/` にデータを保存する。

## API の呼び出し

WebView の `createDesktopClient` は `AppContractClient` から対象操作の型を取得する。oRPC のリンクが Electrobun の `rpc.proxy.request.api` を呼び、Bun の `createApiHandler` が共有ルーターの `backend.client` に渡す。別プロセスのサーバーを起動する必要はない。Electrobun の IPC には SDK のループバック WebSocket を許可している。

検索画面は `media.search`、`media.searchSimilar`、`media.searchSemantic`、`searchSnapshots.capture/get`、検索候補の一覧を使う。詳細画面は `media.getDetails`、`media.getRelated`、`media.recordView`、関連プロジェクトと領域・ベクトル登録状態の読み取りに対応する。公開する操作は [ipc-operations.ts](src/ipc-operations.ts) に列挙し、[dispatch.ts](src/dispatch.ts) で入力検証と呼び出しを行う。検索履歴やメディアの入力を検証し、戻り値は oRPC の `RPCJsonSerializer` で日付を復元する。空のプロジェクト名が `BAD_REQUEST`、未公開の `config.callWebTool` が `FORBIDDEN` になることも確認する。

[ローカル配信処理](src/media-server.ts) は `127.0.0.1` の自動割当ポートを使う。起動ごとにランダムなパスを生成して IPC で渡し、Origin 付きの要求は `views://mainview` だけを許可する。原本とサムネイルはソース ID とメディア ID で取得する。画像・動画・音声の原本には Range と If-Range を引き継ぐ。

[専用ルーター](../../packages/backend/src/api/desktop-http.ts) にはファイル転送と外部ビューアーの操作だけを登録する。共有 SPA は OpenAPILink でアップロード、取り込み、成果物のダウンロード、領域分割、ビューアーのセッション操作を呼び出す。`ai.tag`、`ai.tagOppaiOracle`、`ai.detectAndCropCharacters` はファイル入力時だけこの経路に切り替え、[一覧](IPC.md) では通常 IPC に数える。

設定画面ではモデル管理に加え、ジョブ、ダウンロード、メディア、ログ、タグ辞書の設定を扱う。保存先や推論プロバイダー、MCP の設定変更はローカル IPC に公開しない。Linux の外部ログインは [許可した URL](src/external.ts) に限り xdg-open で開く。

### 画像の編集・整理と検索プリセット

- 画像詳細で説明とポジティブタグを編集できる。星評価は 0〜5、お気に入りは独立して保存する。
- 一覧で画像を右クリックすると、ほかの登録済みソースへのコピー・移動、削除ができる。削除は確認後に実行する。複数選択ではソース間の一括操作と、ローカルソース内の相対フォルダへの移動にも対応する。フォルダ移動では同名ファイルを上書きせず、シンボリックリンク経由の移動を拒否する。ハードリンクを利用できないファイルシステムでは、移動先に新規ファイルとしてコピーしてから元ファイルを削除する。コピー中は元ファイルと同じ容量の空きが必要になる。
- 検索のフィルターから条件を名前付きで保存し、選択して適用・削除できる。選択中の条件を更新するときは保存ダイアログで上書きを明示する。
- `smoke` は生成した画像を使い、詳細編集、評価、お気に入り、プリセット保存、右クリックメニューでのコピー・移動・削除を WebView から操作する。一括操作は WebView の IPC クライアントで実行する。テスト用に追加した 2 ソース内のコピーだけを移動・削除し、元の PNG が 2 枚残ることと再起動後の保存内容を照合する。

`smoke` は設定と関連付けの永続化、フォルダー操作、アップロード、取り込み通知とキャンセル、NDJSON の書き出し・再取り込みも検査する。外部サービスの実アカウントを使うログインや各動画コーデックの再生は検査に含まない。ルートで `bunx --no-install vitest run apps/desktop/src` を実行すると画面なしで IPC と画像配信のテストを実行できる。

## IPC の棚卸し

[共有 API の対応一覧](IPC.md) は `appContract` を走査し、通常の IPC、専用経路、未公開に分類する。ネイティブのモデル管理など、共有契約に含まれない機能は集計しない。専用経路は [生成スクリプト](scripts/ipc-coverage.ts) に手動で記録し、通常の IPC では拒否する。例えば `sources.create` はネイティブのフォルダ選択に限定している。

ルートで `bun run --cwd apps/desktop ipc:check` を実行すると、契約と一覧の差分を検出する。通常の IPC はサンプル入力を実際のハンドラーに渡し、モックが受け取る操作名を照合する。ほかの操作が通常の IPC で拒否されることと、専用ルーターの登録内容が許可一覧と一致することを確認する。実データの処理、専用経路の動作、画面での利用可否はそれぞれ個別のテストや配布版で検証する。この検査は `bun run check` と `bun run test` の両方に含まれる。

[デスクトップ移行記録](TAURI-RETIREMENT.md) に沿って、未公開の各操作を [優先度の定義](scripts/ipc-priorities.ts) に一度だけ記載する。分類の漏れ、重複、公開済み・削除済みの操作の残存は検査でエラーになる。

1. API を追加するときは、WebView に必要な操作と公開可能な入力を検討する。未公開なら優先度と理由を記載し、通常 IPC や専用経路に移したら優先度の定義から外す。
2. 通常の IPC に追加する場合は、許可リストとハンドラーを更新し、[疎通テスト](src/ipc-coverage.test.ts) に入力例を追加する。入力境界やエラーのテストは [ipc.test.ts](src/ipc.test.ts) に置く。
3. `bun run --cwd apps/desktop ipc:generate` で一覧を再生成し、差分をレビューして検査を再実行する。

## 同梱方式

`electrobun.config.ts` で PGlite、pgvector、sharp をバンドル対象から外す。`scripts/stage.ts` が必要なパッケージをステージングし、Hutch が `Resources/app/node_modules` にコピーする。これにより、WASM、拡張アーカイブ、sharp のネイティブモジュールと libvips を各ローダーから相対参照できる。

sharp の依存や対象 OS、CPU、libc が変わる場合はステージング対象を見直す。`apps/server/drizzle` の SQL はビルド時に `Resources/app/drizzle` へコピーする。開発用の pino-pretty を読み込まないよう、Bun のバンドル時に `NODE_ENV` を `production` に固定する。
