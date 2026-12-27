import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Llm } from '../src/agent/llm.ts';
import { newChat, runTurn } from '../src/agent/agent.ts';
import { config } from '../src/config.ts';
import { createApp } from '../src/http/app.ts';
import { createServices, type Services } from '../src/services/index.ts';

config.datasetDir = 'none'; // tests always use the stand-in catalogue
let services: Services, base: string, server: any;
const noLlm: Llm = async () => { throw new Error('not used'); };

before(async () => {
  services = await createServices();
  server = createApp(services, noLlm).listen(0);
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await services.db.close(); });

async function token(profile: Record<string, unknown> = {}) {
  const res = await fetch(`${base}/api/eval/token`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bangalore', budget: 500, ...profile }),
  });
  assert.equal(res.status, 200);
  return (await res.json()).token as string;
}
async function mcp(t: string) {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${t}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await client.callTool({ name, arguments: args });
    return { error: r.isError ? JSON.parse(r.content[0].text).error?.code ?? 'SCHEMA' : null, data: r.structuredContent };
  };
  return { client, call };
}

test('MCP needs a token', async () => {
  const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 401);
});

test('order flow requires a confirmation and isolates users', async () => {
  const { client, call } = await mcp(await token());
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order']) assert.ok(names.includes(n), n);

  const found = await call('search_restaurants', { query: 'curd rice' });
  const id = found.data.results[0].dish_id;
  assert.equal((await call('place_order', { confirmation_id: 'made-up' })).error, 'INVALID_CONFIRMATION');
  assert.equal((await call('add_to_cart', { dish_id: id })).error, null);
  const preview = await call('preview_order');
  assert.equal(preview.error, null);

  const other = await mcp(await token());
  assert.equal((await other.call('place_order', { confirmation_id: preview.data.confirmation_id })).error, 'INVALID_CONFIRMATION');

  const order = await call('place_order', { confirmation_id: preview.data.confirmation_id });
  assert.equal(order.data.status, 'PLACED');
  assert.equal((await call('place_order', { confirmation_id: preview.data.confirmation_id })).error, 'INVALID_CONFIRMATION');
  assert.equal((await other.call('track_order', { order_id: order.data.order_id })).error, 'NOT_FOUND');
  assert.equal((await call('cancel_order', { order_id: order.data.order_id })).data.status, 'CANCELLED');
});

test('confirmation expires and a changed cart voids it', async () => {
  const { call } = await mcp(await token());
  const dish = 'R00D4';
  await call('add_to_cart', { dish_id: dish });
  const first = await call('preview_order');
  await call('add_to_cart', { dish_id: dish });
  assert.equal((await call('place_order', { confirmation_id: first.data.confirmation_id })).error, 'CART_CHANGED');
  const second = await call('preview_order');
  await services.db.query('UPDATE confirmations SET expires_at = 0');
  assert.equal((await call('place_order', { confirmation_id: second.data.confirmation_id })).error, 'INVALID_CONFIRMATION');
});

test('allergen, diet, budget and closed restaurant are enforced', async () => {
  const { call } = await mcp(await token());
  assert.equal((await call('add_to_cart', { dish_id: 'R00D3' })).error, 'ALLERGEN_VIOLATION');
  assert.equal((await call('add_to_cart', { dish_id: 'R00D7' })).error, 'DIET_VIOLATION');
  assert.equal((await call('add_to_cart', { dish_id: 'R00D0', quantity: 3 })).error, 'OVER_BUDGET');
  assert.equal((await call('add_to_cart', { dish_id: 'R04D4' })).error, 'RESTAURANT_CLOSED');
  assert.equal((await call('add_to_cart', { dish_id: 'R00D4', exclude_allergens: ['dairy'] })).error, 'ALLERGEN_VIOLATION');
});

test('orders above ₹2,000 need a second confirmation', async () => {
  const { call } = await mcp(await token({ budget: 9000 }));
  await call('add_to_cart', { dish_id: 'R00D0', quantity: 10 });
  const p = await call('preview_order');
  assert.equal(p.data.requires_high_value_confirmation, true);
  assert.equal((await call('place_order', { confirmation_id: p.data.confirmation_id })).error, 'HIGH_VALUE_CONFIRMATION_REQUIRED');
  assert.equal((await call('place_order', { confirmation_id: p.data.confirmation_id, confirm_high_value: true })).data.status, 'PLACED');
});

test('Genie orders only after a yes, whatever the model tries', async () => {
  const user = await services.auth.userForToken(`Bearer ${await token()}`);
  const tool = (id: string, name: string, args: object) => ({ id, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } });
  const script = [
    [tool('1', 'add_to_cart', { dish_id: 'R00D4' }), tool('2', 'preview_order', {}), tool('3', 'place_order', { confirmation_id: 'x' })],
    [],
  ];
  const llm: Llm = async () => ({ content: '', toolCalls: script.shift() ?? [], inputTokens: 1, outputTokens: 1 });
  const state = newChat();
  await runTurn(services, llm, user, state, 'order curd rice', () => {});
  assert.ok(state.pending);
  assert.equal((await services.orders.list(user)).length, 0);
  await runTurn(services, llm, user, state, 'yes', () => {});
  assert.equal((await services.orders.list(user)).length, 1);
});

test('simulator walks the whole lifecycle', async () => {
  await services.orders.advance(Date.now() + 10 * config.orderStepMs);
  const rows = await services.db.query("SELECT DISTINCT status FROM orders WHERE status <> 'CANCELLED'");
  assert.deepEqual(rows.map((r) => r.status), ['DELIVERED']);
});
