import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { z } from 'zod';
import { todoSchema, toolResultSchema } from '../src/contracts.ts';
import { createApp } from '../src/server/app.ts';
import { createDeleteApprovals } from '../src/server/delete-approvals.ts';
import { openStore } from '../src/server/store.ts';
import { listen } from './test-app.ts';

test('Todo作成後、データベースを開き直しても一覧に残る', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'todo-test-'));
  const path = join(directory, 'app.sqlite');
  try {
    let saved: unknown;
    {
      using first = openStore(path);
      const response = await createApp(first).request('/api/todos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '歯医者を予約する',
          details: '金曜日\n午後',
        }),
      });
      assert.equal(response.status, 201);
      saved = await response.json();
    }

    using second = openStore(path);
    const list = await createApp(second).request('/api/todos');
    assert.deepEqual(await list.json(), [saved]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('APIキーなしでもTodoを使え、チャットは設定が必要と案内する', async () => {
  using store = openStore(':memory:');
  const app = createApp(store);
  const status = await app.request('/api/chat/status');
  assert.deepEqual(await status.json(), { enabled: false });
  assert.equal((await app.request('/api/todos')).status, 200);
});

test('チャットの削除承認は対象の版と会話に紐づき、一度だけ削除する', () => {
  using store = openStore(':memory:');
  const todo = store.createTodo({
    title: '牛乳',
    details: '駅前',
    status: 'pending',
  });
  const original = store.getTodo(todo.id);
  assert.ok(original);
  const approvals = createDeleteApprovals(store);
  const id = approvals.request('conv_owner', original);
  const first = { decision: 'approve', revision: original.revision } as const;

  assert.deepEqual(approvals.decide('conv_other', id, first), {
    state: 'expired',
  });
  assert.ok(store.getTodo(todo.id));
  store.updateTodo(todo.id, { status: 'in_progress' });
  const refreshed = approvals.decide('conv_owner', id, first);
  assert.equal(refreshed.state, 'changed');
  assert.ok('todo' in refreshed);
  assert.deepEqual(refreshed.todo, { ...todo, status: 'in_progress' });
  assert.deepEqual(approvals.decide('conv_owner', id, first), refreshed);

  const second = { decision: 'approve', revision: refreshed.revision } as const;
  assert.deepEqual(approvals.decide('conv_owner', id, second), {
    state: 'deleted',
  });
  assert.deepEqual(approvals.decide('conv_owner', id, second), {
    state: 'deleted',
  });
  assert.equal(store.getTodo(todo.id), undefined);
});

test('localhostのMCPからTodoを操作し、削除は現在の内容をブラウザーで承認する', async () => {
  using store = openStore(':memory:');
  await using server = await listen(createApp(store));
  const url = new URL('/mcp', server.url);
  const client = new Client({ name: 'todo-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(url));
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(({ name }) => name).sort(), [
      'create_todo',
      'get_todo',
      'request_todo_deletion',
      'search_todos',
      'update_todo',
    ]);
    async function call(name: string, args: Record<string, unknown>) {
      return (await client.callTool({ name, arguments: args }))
        .structuredContent;
    }
    const created = toolResultSchema.parse(
      await call('create_todo', {
        title: '読書',
        details: '第3章まで',
      }),
    );
    assert.ok(created.ok && 'todo' in created);
    const { id } = created.todo;
    assert.equal(created.todo.status, 'pending');
    assert.deepEqual(
      await call('search_todos', {
        keyword: ['技術書', '第3章'],
        statuses: ['pending'],
      }),
      {
        ok: true,
        matches: [{ id, title: '読書', status: 'pending' }],
        total: 1,
      },
    );
    assert.deepEqual(await call('get_todo', { id }), created);

    const deletion = z
      .object({ confirmationUrl: z.url() })
      .parse(await call('request_todo_deletion', { id }));
    assert.ok(store.getTodo(id));
    const preview = await fetch(deletion.confirmationUrl);
    assert.match(await preview.text(), /第3章まで/);
    assert.equal(preview.headers.get('cache-control'), 'no-store');

    const updated = {
      ...created.todo,
      status: 'done',
      details: '<b>更新後</b>',
    };
    assert.deepEqual(
      await call('update_todo', {
        id,
        status: updated.status,
        details: updated.details,
      }),
      { ok: true, todo: updated },
    );
    const todos = todoSchema
      .array()
      .parse(await (await fetch(new URL('/api/todos', url))).json());
    assert.deepEqual(todos, [updated]);
    const confirm = (revision: number, origin?: string) =>
      fetch(deletion.confirmationUrl, {
        method: 'POST',
        headers: origin ? { Origin: origin } : undefined,
        body: new URLSearchParams({
          decision: 'approve',
          revision: String(revision),
        }),
      });
    const stale = await confirm(0, url.origin);
    assert.match(
      await stale.text(),
      /最新の内容を確認してください.*&lt;b&gt;更新後&lt;\/b&gt;/s,
    );
    assert.equal((await confirm(1, 'https://example.com')).status, 403);
    assert.equal((await confirm(1)).status, 403);
    assert.ok(store.getTodo(id));
    assert.match(
      await (await confirm(1, url.origin)).text(),
      /Todoを削除しました/,
    );
    assert.equal(store.getTodo(id), undefined);
    assert.deepEqual(await call('get_todo', { id }), {
      ok: false,
      message: 'Todoが見つかりません。',
    });
  } finally {
    await client.close();
  }
});
