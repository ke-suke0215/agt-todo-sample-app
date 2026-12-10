import type { Todo, ToolResult } from '../contracts.ts';
import { inputLimits, todoSummarySchema } from '../contracts.ts';

export function searchTodos(
  todos: Todo[],
  keyword: string | string[] | null | undefined,
  statuses: Todo['status'][] | null | undefined,
): ToolResult {
  const terms = Array.isArray(keyword) ? keyword : [keyword ?? ''];
  const keywords = terms
    .map((term) => term.trim().toLowerCase())
    .filter(Boolean);
  if (keywords.some((term) => term.length > inputLimits.details))
    return { ok: false, message: '検索キーワードが長すぎます。' };

  const matches = todos.filter((todo) => {
    if (statuses?.length && !statuses.includes(todo.status)) return false;
    if (!keywords.length) return true;
    const title = todo.title.toLowerCase();
    const details = todo.details.toLowerCase();
    return keywords.some(
      (term) => title.includes(term) || details.includes(term),
    );
  });
  return {
    ok: true,
    matches: matches.slice(0, 20).map((todo) => todoSummarySchema.parse(todo)),
    total: matches.length,
  };
}
