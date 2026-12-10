# チャット付きTodo

画面とチャットからTodoを追加・検索・確認・更新・削除できるローカルアプリです。

## 起動

Node.js 26 と npm を使います。

```sh
npm ci
npm run dev
```

ブラウザーで [http://127.0.0.1:5173](http://127.0.0.1:5173) を開きます。Todoは `data/todo.sqlite` に保存されます。初回起動時にSQLマイグレーションを適用します。

チャットを使うには `.env.example` を `.env` にコピーし、`OPENAI_API_KEY` を設定してサーバーを再起動します。キーが空欄でも、Todoの追加・編集・検索・削除は使えます。チャット本文・返答・ツールの引数や結果の履歴はOpenAIのConversations APIから取得します。アプリは履歴一覧用のIDと更新日時などのメタデータだけを保存します。

チャットから削除を依頼すると、対象のタイトルと詳細を表示します。「削除する」を押すと削除されます。確認中にTodoが更新された場合は最新の内容が表示され、もう一度確認できます。削除確認は30分またはサーバーを再起動するまで有効です。

会話履歴には、最初に送ったメッセージの先頭行から作ったタイトルと最終更新日時が表示されます。タイトルは履歴を開くときにOpenAIのデータから作成します。

チャットで「本を読む系」などのテーマを指定すると、OpenAI Decisions APIで意味の近いTodoを探します。ステータスで絞った候補が100件以下の場合に、各候補のタイトルと詳細の先頭300文字を判定に使います。意味での検索ができない場合は、キーワードで検索します。

## Langfuse でチャットをトレースする

1. [Langfuse Cloud（日本リージョン）](https://jp.cloud.langfuse.com) でプロジェクトを作成し、**Settings → API Keys** からキーを発行します。
2. `.env` に `LANGFUSE_PUBLIC_KEY`、`LANGFUSE_SECRET_KEY`、`LANGFUSE_BASE_URL=https://jp.cloud.langfuse.com` を追加し、`npm run dev` を再起動します。別のリージョンやセルフホストを使う場合は、その URL を設定します。
3. チャットで「未完了のTodoを教えて」と送り、Langfuse の **Tracing** で `todo.chat` を開きます。チャットの所要時間と成否、モデルのトークン数、実行されたツール名と成否を確認できます。

チャット本文・返答・Todoの内容・ツールの引数や結果は Langfuse に送信しません。試用を止めるには `.env` の Langfuse キーを空欄にしてサーバーを再起動します。

## CodexからTodoを操作する

`npm run dev` で起動したら、ローカル実行のCodexで Streamable HTTP のMCPサーバーとして `http://127.0.0.1:3001/mcp` を登録します。デスクトップ版は **Settings → MCP servers → Add server**、CLIは次のコマンドを使います。

```sh
codex mcp add local-todo --url http://127.0.0.1:3001/mcp
```

Codexで「未完了の読書のTodoを探して」や「読書のTodoを完了にして」と頼めます。Web画面と同じSQLiteを使います。削除を頼むと確認用リンクが返るので、ブラウザで内容を確認して「削除する」を押します。候補が更新されていた場合は、最新の内容を確認してから削除できます。

キーワード検索・取得・作成・更新・削除確認はAPIキーなしで使えます。`OPENAI_API_KEY` を設定すると、Decisions APIを使う意味検索ツールも利用できます。

## 確認

```sh
npm run check
npm test
npx playwright install chromium
npm run test:e2e
```

Biomeは `npm run lint` でリンティング、`npm run format` で整形、`npm run format:check` で整形の確認ができます。`npm run check` はリンティング・整形・import順・TypeScriptの型をまとめて確認します。GitHub Actionsは `main` へのプルリクエストとpushで、上記のチェックとテストを実行します。

Playwrightではブラウザーから実際のSQLiteとHonoを使います。チャットのテストはOpenAI APIを代替するローカルサーバーへ接続するので、APIキーは不要です。

[設計メモ](docs/draft.md)
