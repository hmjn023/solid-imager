# Anima Studio Stack での生成

サーバーで DB マイグレーションを適用し、次の環境変数を設定する。

- `COMFY_MCP_URL` は信頼するサービスの Streamable HTTP エンドポイント（例 `https://gpu.example/mcp`）。同じ階層で uploads と artifacts にアクセスできるようにする。
- `COMFY_MCP_TOKEN` はサーバーの秘密設定に置く。workflows の get、search_models、upload_file、validate_workflow、run_workflow、job、fetch_outputs の権限が必要。生成を許可する利用者だけがアクセスできる環境で運用する。
- `ANIMA_STACK_PROFILE` はサーバー上の設定 JSON のパス。[テスト用の例](../../apps/server/examples/anima.json) をコピーし、workflows の get が返す保存名、revision、実際のノード ID、型、入力名に置き換える。UI 形式の位置指定は widgets_values のゼロ始まりの添字。リンク先は直接書き換えず、上流の入力元を指定する。LoRA と参照は枠の数だけ配列に記述する。ワークフローを編集した場合は再確認して revision を更新する。

設定した正負欄には選択順のプリセットとその後の手入力をカンマ区切りで設定する。空欄は空文字で上書きする。指定外の入力と保存済みグラフには変更を加えない。無効な枠のスイッチは切る。対応モデルを指定したプリセットはモデル名の完全一致が必要。

prepare は GPU 側に参照素材を送って検証済みの計画を作る。実行は run に同じ ID を渡す。通信断後も新しい計画を作らず同じ ID で再照会する。計画の有効期限は通常 15 分。unknown の場合は GPU 側で状態を確認する。認証情報やダウンロード URL は履歴に含めない。

生成履歴を復元すると、保存したプリセットと設定を使い、取得できた場合は画像の確定 seed と行番号を優先する。行番号は 0 始まりで、該当行だけを再実行するにはプロファイルに以下のような入力先を追加する。未指定なら行指定を外すまで実行を止める。実際の行別の文字列を取得するには comfy-mcp 拡張の MCPIndexedPrompts と MCPSaveWithPrompt を使用する。

```json
{"rows":{"start":{"node":"101","type":"MCPIndexedPrompts","input":"start_index","widget":3},"count":{"node":"101","type":"MCPIndexedPrompts","input":"max_rows","widget":4}}}
```
