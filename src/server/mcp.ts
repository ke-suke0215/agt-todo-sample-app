import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { Hono } from 'hono';
import { html } from 'hono/html';
import type OpenAI from 'openai';
import { z } from 'zod';
import type { DeleteApproval } from '../contracts.ts';
import {
  deleteDecisionSchema,
  inputLimits,
  statusLabels,
  todoFields,
  todoInput,
  todoPatch,
  todoSchema,
} from '../contracts.ts';
import { createDeleteApprovals } from './delete-approvals.ts';
import { searchByMeaning } from './meaning-search.ts';
import type { Store } from './store.ts';
import { searchTodos } from './todo-search.ts';

const scope = 'mcp';
const todoId = z.object({ id: todoSchema.shape.id });
const statuses = z.array(todoFields.shape.status).nullable().optional();
const keyword = z.string().max(inputLimits.details);

function result<T extends { ok: boolean }>(data: T) {
  return {
    isError: !data.ok,
    structuredContent: data,
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  };
}

const missing = { ok: false, message: 'Todoが見つかりません。' };

function approvalPage(approval: DeleteApproval) {
  const message = {
    pending: 'このTodoを削除しますか？',
    changed: 'Todoが変更されました。最新の内容を確認してください。',
    deleted: 'Todoを削除しました。',
    cancelled: '削除を取り消しました。',
    missing: '対象のTodoが見つかりません。',
    expired: 'この削除確認は終了しました。',
  }[approval.state];

  return html`<!doctype html>
    <html lang="ja">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Todoの削除確認</title>
      </head>
      <body>
        <main>
          <h1>Todoの削除確認</h1>
          <p>${message}</p>
          ${
            'todo' in approval
              ? html`<h2>${approval.todo.title}</h2>
                <p>${statusLabels[approval.todo.status]}</p>
                <p>${approval.todo.details}</p>
                <form method="post">
                  <input type="hidden" name="revision" value="${approval.revision}" />
                  <button name="decision" value="cancel">キャンセル</button>
                  <button name="decision" value="approve">削除する</button>
                </form>`
              : ''
          }
        </main>
      </body>
    </html>`;
}

export function mcpRoutes(store: Store, client?: OpenAI) {
  const app = new Hono();
  const approvals = createDeleteApprovals(store);
  const handler = createMcpHandler(({ requestInfo }) => {
    const server = new McpServer({ name: 'local-todo', version: '1.0.0' });

    server.registerTool(
      'search_todos',
      {
        description:
          'タイトルと詳細を部分一致で検索する。keywordが配列ならいずれかの語に一致する候補を返す。ステータスで絞り込める。引数なしで最新20件と全件数を取得する。',
        inputSchema: z.object({
          keyword: z
            .union([keyword, z.array(keyword)])
            .nullable()
            .optional(),
          statuses,
        }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      ({ keyword, statuses }) =>
        result(searchTodos(store.listTodos(), keyword, statuses)),
    );

    if (client) {
      server.registerTool(
        'search_todos_by_meaning',
        {
          description:
            'テーマや活動を指定して意味でTodoを検索する。ステータスで絞った候補が100件以下の場合に、タイトルと詳細の冒頭をOpenAIに送って関連度を判定する。名前の部分一致には search_todos を使う。',
          inputSchema: z.object({
            query: z.string().trim().min(1).max(inputLimits.message),
            statuses,
          }),
          annotations: { readOnlyHint: true, openWorldHint: true },
        },
        async ({ query, statuses }, { mcpReq }) => {
          const candidates = store
            .listTodos()
            .filter(
              (todo) => !statuses?.length || statuses.includes(todo.status),
            );
          return result(
            await searchByMeaning(client, query, candidates, mcpReq.signal),
          );
        },
      );
    }

    server.registerTool(
      'get_todo',
      {
        description: 'IDでTodoのタイトル、詳細、ステータスを取得する。',
        inputSchema: todoId,
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      ({ id }) => {
        const todo = store.getTodo(id);
        return result(
          todo ? { ok: true, todo: todoSchema.parse(todo) } : missing,
        );
      },
    );

    server.registerTool(
      'create_todo',
      {
        description:
          'Todoを1件追加する。詳細は空、ステータスは未着手が既定値。',
        inputSchema: todoInput,
        annotations: { destructiveHint: false, openWorldHint: false },
      },
      (input) => result({ ok: true, todo: store.createTodo(input) }),
    );

    server.registerTool(
      'update_todo',
      {
        description:
          'IDでTodoを更新する。変更する項目だけ指定する。空文字列で詳細を消せる。',
        inputSchema: todoFields.partial().extend(todoId.shape),
        annotations: { destructiveHint: true, openWorldHint: false },
      },
      ({ id, ...fields }) => {
        const patch = todoPatch.safeParse(fields);
        if (!patch.success)
          return result({
            ok: false,
            message: '変更する項目を指定してください。',
          });
        const todo = store.updateTodo(id, patch.data);
        return result(todo ? { ok: true, todo } : missing);
      },
    );

    server.registerTool(
      'request_todo_deletion',
      {
        description:
          'IDでTodoを指定して削除確認リンクを発行する。リンクをユーザーに表示し、ブラウザで本人に確認してもらう。リンク発行時点では削除されない。',
        inputSchema: todoId,
        annotations: { destructiveHint: false, openWorldHint: false },
      },
      ({ id }) => {
        const todo = store.getTodo(id);
        if (!todo) return result(missing);
        if (!requestInfo)
          return result({
            ok: false,
            message: '確認リンクを作成できませんでした。',
          });
        const approvalId = approvals.request(scope, todo);
        const confirmationUrl = new URL(
          `/mcp/delete-approvals/${approvalId}`,
          requestInfo.url,
        ).href;
        return result({
          ok: true,
          todo: todoSchema.parse(todo),
          confirmationUrl,
        });
      },
    );

    return server;
  });

  app.use('*', async (context, next) => {
    context.header('Cache-Control', 'no-store');
    await next();
  });
  app.all('/', (context) => handler.fetch(context.req.raw));
  app.use('/delete-approvals/:id', async (context, next) => {
    context.header(
      'Content-Security-Policy',
      "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
    );
    context.header('Referrer-Policy', 'no-referrer');
    await next();
  });
  app.get('/delete-approvals/:id', (context) =>
    context.html(
      approvalPage(approvals.inspect(scope, context.req.param('id'))),
    ),
  );
  app.post('/delete-approvals/:id', async (context) => {
    if (context.req.header('Origin') !== new URL(context.req.url).origin)
      return context.text('確認画面から操作してください。', 403);
    const form = await context.req.parseBody();
    const decision = deleteDecisionSchema.safeParse({
      decision: form.decision,
      revision:
        typeof form.revision === 'string' && /^\d+$/.test(form.revision)
          ? Number(form.revision)
          : undefined,
    });
    if (!decision.success) return context.text('確認内容が無効です。', 400);
    return context.html(
      approvalPage(
        approvals.decide(scope, context.req.param('id'), decision.data),
      ),
    );
  });

  return app;
}
