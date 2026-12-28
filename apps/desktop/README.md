# Electrobun デスクトップ版

Linux x64（glibc）向け。Web 版と同じ [TanStack Start のルート](../server/src/routes/) と API 契約を使う。[デスクトップ用の Nitro エントリー](../server/server/desktop.ts) が公開する fetch を [ホスト](src/index.ts) が直接呼び出す。Nitro の起動プラグインが PGlite とワーカーを管理する。別途サーバーをインストールする必要はない。

## ビルドと起動

ルートで `bun install` を実行した後、用途に合わせて次のコマンドを使う。初回は Electrobun が Hutch とランタイムを取得する。ONNX Runtime の取得に PyPI への接続と unzip が必要。ルートの `bun run build` は Linux 専用の配布処理を含まない。

| コマンド | 内容 |
| --- | --- |
| `bun run --cwd apps/desktop dev` | Web 版を本番ビルドして Electrobun の開発版を起動 |
| `bun run --cwd apps/desktop build:web` | Web 版をデスクトップ用に `apps/server/.output/desktop` へ出力 |
| `bun run --cwd apps/desktop package` | 直前のデスクトップ用 Web ビルドを梱包 |
| `bun run --cwd apps/desktop build` | Web ビルドから stable インストーラー作成まで |
| `bun run --cwd apps/desktop verify` | 作成済みのインストーラーを一時ホームで検証 |
| `bun run --cwd apps/desktop smoke` | ビルドと配布検証を続けて実行 |

CEF 版の配布物は `apps/desktop/artifacts-cef/linux-x64-SolidImagerProbe-Setup.tar.gz`。展開後に `./installer` を実行する。GTK、WebKitGTK 4.1、tar とディスプレイが必要。画面のない Linux では Xvfb と xauth を用意する。CEF のソケットパス長に制限があるため、検証には `/tmp` などの短い一時ディレクトリを使う。

```sh
xvfb-run -a -s "-screen 0 1280x960x24" bun run --cwd apps/desktop smoke
```

検証では同梱の FFmpeg・FFprobe による動画変換とサムネイル生成、未認証アクセスの拒否、画像の登録・検索、プロジェクトの保存、WebView の初期化とサムネイル表示を確認する。接続設定画面からサーバーを追加し、IPC と HTTP の両方で拒否応答を確認してローカルに戻る。[配布検証](scripts/verify.ts) は同じ一時ホームで2回起動し、SSR に画像が含まれること、オリジンと画像・プロジェクトの ID が一致すること、IPC で作ったプロジェクトを再取得できること、ダークテーマが復元されることを確認する。通常起動では検証データを作成しない。

## データと接続

- ローカルの設定は[単体版 server](../../docs/development.md#bun-15-の実験的な-aot-でサーバーを起動) と共有し、既定で `~/.config/solid-imager/config.json` を使う。`CONFIG_PATH`、絶対パスの `SOLID_IMAGER_HOME/config.json`、絶対パスの `XDG_CONFIG_HOME/solid-imager/config.json` の順で優先する。設定を別々に管理する場合は `CONFIG_PATH` で分ける。設定ファイルを共有する場合は同時編集を避け、もう一方のアプリは再起動して変更を読み込む。
- 共有ファイルがなければ `~/.solid-imager-probe/config.json` をコピーする。旧ファイルは残す。`CONFIG_PATH` または絶対パスの `SOLID_IMAGER_HOME` を指定したときはコピーしない。新規のサムネイル保存先は単体版と同じ `~/.cache/solid-imager/thumbnails`。移行した設定の絶対パスは引き続き使う。
- DB、モデル、接続先は従来の `~/.solid-imager-probe/` 内の `postgres/`、`models/`、`connections.json` を使う。初回は旧 Tauri の接続設定から名前・URL・選択状態を移行する。
- ローカルではフォルダ選択、モデル管理をホストが担当する。「サーバー接続」で接続を切り替えると Web 画面を読み直す。リモート利用時は SSR とブラウザーの API 要求を選択先へ中継し、接続できなくてもローカルに切り替えない。
- WebView は毎回 `http://127.0.0.1:43182` を使う。ポートが使用中の場合は起動を中止する。先に起動したアプリや他のプロセスがそのポートを使用していないか確認する。
- テーマなどの localStorage は同じホームで再起動しても保持される。以前の可変ポートに保存した値は自動移行しない。pixiv Viewer の接続は同一ウィンドウの再読み込みでは保持されるが、アプリ再起動後は再接続が必要。Viewer のトークンは sessionStorage、組み込みサーバーのセッションはメモリにのみ保持する。外部ブラウザーでの pixiv・X のログインはそのブラウザーで管理する。Danbooru の認証には起動時の `DANBOORU_LOGIN` と `DANBOORU_API_KEY` を使う。
- 既定は CEF。WebKitGTK 版はビルドと検証の両方で `SOLID_IMAGER_CEF=0` を設定し、出力先は `artifacts/` になる。アプリ ID は共通なので同じホームへインストールすると置き換わる。

## SSR と IPC

- ページの SSR、静的ファイル、メディア、SSE、ファイル転送、Authorization 付き要求には HTTP を使う。起動ごとに一度だけ使える URL を発行し、HttpOnly Cookie と交換する。リモート接続先にはこの Cookie を転送しない。
- WebView では [ブリッジ](src/view.ts) が OpenAPILink の JSON 要求とフォルダ選択・接続設定などの操作を Electrobun RPC で送る。[ホスト](src/ipc.ts) は API のパスとメソッドを検証する。ローカルの API は同梱の Nitro の fetch を直接呼ぶ。IPC で失敗した更新を HTTP で再送しない。
- RPC のため WebView の sandbox を無効にし、遷移を固定オリジン内に制限する。オリジンだけでは認証せず、SSR 文書ごとに新しいトークンを発行する。文書の更新や接続先の変更で古いトークンを失効させ、処理中の IPC の API 要求を中止する。

## Linux CEF の互換性

[SSR 文書の変換](src/document.ts) で Electrobun 2.0.8 の CEF プリロード直後に CSP を meta で適用し、プリロードが挿入したノードを Solid の hydration 前に取り除く。フレーム埋め込みの禁止は HTTP ヘッダーで適用する。ランタイム更新時は初回表示と再読み込みの両方で操作可能になることを確認する。

Linux ではヘルパーの終了時にスタック保護の検査で異常終了するのを避けるため `--no-zygote` を使う。インストール時に作られる libEGL.so と libGLESv2.so のリンクは、標準のリンク先が存在しない場合に限り起動時に削除する。
