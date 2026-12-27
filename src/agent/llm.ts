// Minimal streaming client for any OpenAI-compatible chat API (Gemini, Groq, OpenRouter).
import { config } from '../config.ts';

export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string }; [extra: string]: unknown }
export interface Message { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string }
export interface Tool { type: 'function'; function: { name: string; description?: string; parameters: unknown } }
export interface Completion { content: string; toolCalls: ToolCall[]; inputTokens: number; outputTokens: number }
export type Llm = (messages: Message[], tools: Tool[], onToken: (t: string) => void) => Promise<Completion>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const openAiCompatible: Llm = async (messages, tools, onToken) => {
  const { baseUrl, apiKey, model } = config.llm;
  if (!baseUrl || !apiKey || !model) throw new Error('Set LLM_BASE_URL, LLM_API_KEY and LLM_MODEL.');
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages, tools, temperature: 0.2, stream: true, stream_options: { include_usage: true } }),
      signal: AbortSignal.timeout(60_000),
    });
    if (res.ok) break;
    const body = (await res.text()).slice(0, 300);
    if (attempt >= 3 || (res.status !== 429 && res.status < 500)) throw new Error(`LLM request failed (${res.status}): ${body}`);
    await sleep(Math.min(Number(res.headers.get('retry-after')) * 1000 || 2000 * 2 ** attempt, 30_000));
  }

  const out: Completion = { content: '', toolCalls: [], inputTokens: 0, outputTokens: 0 };
  const calls = new Map<string | number, ToolCall>();
  let buffer = '';
  const decoder = new TextDecoder();
  const processLine = (line: string) => {
    if (!line.startsWith('data:') || line.includes('[DONE]')) return;
    const data = JSON.parse(line.slice(5));
    if (data.usage) {
      out.inputTokens = data.usage.prompt_tokens ?? 0;
      out.outputTokens = data.usage.completion_tokens ?? 0;
    }
    const delta = data.choices?.[0]?.delta;
    if (delta?.content) {
      out.content += delta.content;
      onToken(delta.content);
    }
    for (const part of delta?.tool_calls ?? []) {
      const key = part.index ?? part.id ?? calls.size;
      const { index: _, function: fn, id, type: __, ...extra } = part;
      const call = calls.get(key) ?? { id: id ?? `call_${calls.size}_${Date.now()}`, type: 'function' as const, function: { name: '', arguments: '' } };
      Object.assign(call, extra); // Gemini may attach provider-specific metadata to tool calls.
      if (id) call.id = id;
      if (fn?.name) call.function.name = fn.name;
      if (fn?.arguments) call.function.arguments += fn.arguments;
      calls.set(key, call);
    }
  };
  const processBuffer = (final = false) => {
    const lines = buffer.split('\n');
    buffer = final ? '' : (lines.pop() ?? '');
    for (const line of lines) processLine(line.replace(/\r$/, ''));
    if (final && lines.length === 0 && buffer) processLine(buffer.replace(/\r$/, ''));
  };

  for await (const chunk of res.body as any as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    processBuffer();
  }
  buffer += decoder.decode();
  if (buffer) processLine(buffer.replace(/\r$/, ''));
  out.toolCalls = [...calls.values()];
  return out;
};
