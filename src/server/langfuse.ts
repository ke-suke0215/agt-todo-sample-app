import { LangfuseSpanProcessor } from '@langfuse/otel';
import {
  type LangfuseGeneration,
  type LangfuseTool,
  setLangfuseTracerProvider,
  startObservation,
} from '@langfuse/tracing';
import { BasicTracerProvider } from '@opentelemetry/sdk-trace-base';
import type { ResponseStreamEvent } from 'openai/resources/responses/responses';
import { type ChatInput, todoToolNameSchema } from '../contracts.ts';

export function configureLangfuse() {
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY?.trim();
  const secretKey = process.env.LANGFUSE_SECRET_KEY?.trim();
  if (!publicKey || !secretKey) return undefined;

  try {
    const processor = new LangfuseSpanProcessor({
      publicKey,
      secretKey,
      baseUrl: process.env.LANGFUSE_BASE_URL?.trim() || undefined,
    });
    setLangfuseTracerProvider(
      new BasicTracerProvider({ spanProcessors: [processor] }),
    );
    return startChatTrace;
  } catch {
    console.warn('Langfuse の初期化に失敗しました。');
    return undefined;
  }
}

function startChatTrace(model: string, effort: ChatInput['effort']) {
  const trace = startObservation(
    'todo.chat',
    { metadata: { effort } },
    { asType: 'agent' },
  );
  const tools = new Map<string, LangfuseTool>();
  let generation: LangfuseGeneration | undefined;

  return {
    modelEvent(event: ResponseStreamEvent) {
      if (event.type === 'response.created') {
        generation = trace.startObservation(
          'openai.responses',
          { model },
          { asType: 'generation' },
        );
      }
      if (
        event.type === 'response.completed' ||
        event.type === 'response.incomplete' ||
        event.type === 'response.failed'
      ) {
        const usage = event.response.usage;
        generation
          ?.update({
            level:
              event.type === 'response.failed'
                ? 'ERROR'
                : event.type === 'response.incomplete'
                  ? 'WARNING'
                  : 'DEFAULT',
            usageDetails: usage && {
              input: usage.input_tokens,
              output: usage.output_tokens,
              total: usage.total_tokens,
            },
          })
          .end();
        generation = undefined;
      }
    },
    startTool(id: string, name: string) {
      const parsed = todoToolNameSchema.safeParse(name);
      if (!parsed.success) return;
      tools.set(
        id,
        trace.startObservation(parsed.data, {}, { asType: 'tool' }),
      );
    },
    finishTool(id: string, ok: boolean) {
      tools
        .get(id)
        ?.update({ level: ok ? 'DEFAULT' : 'ERROR', metadata: { ok } })
        .end();
      tools.delete(id);
    },
    finish(ok: boolean) {
      generation?.update({ level: 'WARNING' }).end();
      for (const tool of tools.values())
        tool.update({ level: 'WARNING' }).end();
      trace
        .update({ level: ok ? 'DEFAULT' : 'ERROR', metadata: { effort, ok } })
        .end();
    },
  };
}
