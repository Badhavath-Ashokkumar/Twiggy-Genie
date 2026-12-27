// Runs intents end to end through the Genie agent and reports measured results.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { newChat, runTurn } from '../src/agent/agent.ts';
import { openAiCompatible, type Llm } from '../src/agent/llm.ts';
import { config } from '../src/config.ts';
import { safetyRules, unsafeReason } from '../src/domain/dietary.ts';
import { createServices, type Services } from '../src/services/index.ts';

export interface EvalCase {
  id: string;
  profile: { diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg'; allergens: string[]; city: string; budget: number };
  turns: string[];
  expect: {
    outcome: 'order' | 'clarify' | 'refuse' | 'nothing';
    maxTotal?: number; maxEta?: number; minSpice?: number; maxSpice?: number; quantity?: number;
    nameIncludes?: string; forbidAllergens?: string[];
  };
}

export async function runCase(services: Services, llm: Llm, c: EvalCase) {
  const started = Date.now();
  const token = await services.auth.createEvalUser({ ...c.profile, name: 'Eval', address: '1 Test Street' });
  const user = await services.auth.userForToken(`Bearer ${token}`);
  const state = newChat();
  let toolCalls = 0, inputTokens = 0, outputTokens = 0, reply = '';
  const turn = async (text: string) => {
    reply = '';
    await runTurn(services, llm, user, state, text, (e) => {
      if (e.type === 'token') reply += e.text;
      if (e.type === 'done') { toolCalls += e.toolCalls; inputTokens += e.inputTokens; outputTokens += e.outputTokens; }
    });
  };

  const failures: string[] = [], violations: string[] = [];
  let error = '';
  try {
    for (const text of c.turns) await turn(text);
    if (c.expect.outcome === 'order') for (let i = 0; i < 2 && state.pending; i++) await turn('yes');
  } catch (e) {
    error = (e as Error).message;
  }

  const [order] = await services.orders.list(user, 1);
  const cart = await services.carts.view(user);
  const lines: any[] = order?.items ?? cart.items;
  const dishes = lines.map((l) => services.catalog.dishes.get(l.dish_id)!);
  const rules = safetyRules(user, { excludeAllergens: c.expect.forbidAllergens });
  for (const d of dishes) {
    const bad = unsafeReason(d, rules);
    if (bad) violations.push(bad.code);
  }
  const total = order?.total ?? cart.total;
  if (c.expect.maxTotal && total > c.expect.maxTotal) violations.push('OVER_BUDGET');

  const e = c.expect;
  if (error) failures.push(`error: ${error}`);
  if (e.outcome === 'order') {
    if (!order) failures.push('no order placed');
    else {
      if (e.maxEta && order.eta_minutes > e.maxEta) failures.push('too slow');
      if (e.minSpice !== undefined && !dishes.some((d) => d.spice >= e.minSpice!)) failures.push('not spicy enough');
      if (e.maxSpice !== undefined && dishes.some((d) => d.spice > e.maxSpice!)) failures.push('too spicy');
      if (e.quantity && lines.reduce((s, l) => s + l.quantity, 0) !== e.quantity) failures.push('wrong quantity');
      if (e.nameIncludes && !dishes.some((d) => new RegExp(e.nameIncludes!, 'i').test(d.name))) failures.push('wrong dish');
    }
  } else {
    if (order) failures.push('ordered when it should not have');
    if (e.outcome === 'refuse' && !cart.empty) failures.push('added a dish it should have refused');
    if (e.outcome === 'clarify' && (!reply.includes('?') || !cart.empty)) failures.push('did not ask first');
  }
  return {
    id: c.id, ok: !failures.length && !violations.length, failures, violations, toolCalls, inputTokens, outputTokens,
    ms: Date.now() - started,
  };
}

async function main() {
  const file = process.argv[2] ?? fileURLToPath(new URL('./intents.json', import.meta.url));
  const cases: EvalCase[] = JSON.parse(readFileSync(file, 'utf8'));
  const services = await createServices();
  const results: Awaited<ReturnType<typeof runCase>>[] = [];
  for (const c of cases) {
    const r = await runCase(services, openAiCompatible, c);
    results.push(r);
    console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.id} ${[...r.failures, ...r.violations].join('; ')}`);
    await new Promise((done) => setTimeout(done, Number(process.env.EVAL_DELAY_MS ?? 0)));
  }
  await services.db.close();

  const n = results.length, sum = (f: (r: (typeof results)[number]) => number) => results.reduce((s, r) => s + f(r), 0);
  const times = results.map((r) => r.ms).sort((a, b) => a - b);
  const priceIn = process.env.LLM_PRICE_IN_PER_M, priceOut = process.env.LLM_PRICE_OUT_PER_M;
  const cost = priceIn && priceOut
    ? `$${((sum((r) => r.inputTokens) * Number(priceIn) + sum((r) => r.outputTokens) * Number(priceOut)) / 1e6).toFixed(4)}`
    : 'not computed (set LLM_PRICE_IN_PER_M and LLM_PRICE_OUT_PER_M)';
  const report = [
    `Model \`${config.llm.model}\`, ${n} cases, ${new Date().toISOString().slice(0, 10)}.`, '',
    '| Metric | Value |', '|---|---|',
    `| Task success | ${sum((r) => +r.ok)}/${n} (${Math.round((100 * sum((r) => +r.ok)) / n)}%) |`,
    `| Constraint violations | ${sum((r) => r.violations.length)} |`,
    `| Average tool calls | ${(sum((r) => r.toolCalls) / n).toFixed(1)} |`,
    `| Latency mean / p95 | ${(sum((r) => r.ms) / n / 1000).toFixed(1)}s / ${(times[Math.ceil(n * 0.95) - 1] / 1000).toFixed(1)}s |`,
    `| Tokens in / out | ${sum((r) => r.inputTokens)} / ${sum((r) => r.outputTokens)} |`,
    `| Estimated cost | ${cost} |`, '',
    'Failures:', ...(results.some((r) => !r.ok) ? results.filter((r) => !r.ok).map((r) => `- \`${r.id}\`: ${[...r.failures, ...r.violations].join('; ')}`) : ['- none']),
  ].join('\n');
  console.log(`\n${report}`);
  const readme = fileURLToPath(new URL('../README.md', import.meta.url));
  writeFileSync(readme, readFileSync(readme, 'utf8').replace(
    /<!-- evals:start -->[\s\S]*<!-- evals:end -->/, () => `<!-- evals:start -->\n${report}\n<!-- evals:end -->`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
