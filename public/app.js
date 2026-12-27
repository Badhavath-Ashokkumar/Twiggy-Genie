const $ = (s) => document.querySelector(s);
/** Builds elements with textContent only, so restaurant data can never become markup. */
function el(tag, attrs = {}, ...children) {
  const node = Object.assign(document.createElement(tag), attrs);
  node.append(...children);
  return node;
}
const store = {
  get: () => { try { return localStorage.getItem('token'); } catch { return null; } },
  set: (t) => { try { t ? localStorage.setItem('token', t) : localStorage.removeItem('token'); } catch {} },
};
let token = store.get();
let mode = 'login';
let events;

async function api(path, method = 'GET', body) {
  const res = await fetch(path, {
    method,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error?.message ?? res.statusText), { status: res.status });
  return data;
}

/** Reads a server-sent event stream with an Authorization header (EventSource cannot send one). */
async function stream(res, onEvent) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  const consume = (chunk) => {
    const parts = (buffer + chunk).split('\n\n');
    buffer = parts.pop() ?? '';
    for (const part of parts) {
      const line = part.split('\n').find((row) => row.startsWith('data: '));
      if (line) onEvent(JSON.parse(line.slice(6)));
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) {
      if (buffer.trim()) consume('\n\n');
      return;
    }
    consume(value);
  }
}

async function showAuth(next) {
  mode = next;
  $('#auth').hidden = false;
  $('#app').hidden = true;
  $('#nav').hidden = mode !== 'profile';
  $('#profile-fields').hidden = mode === 'login';
  for (const e of document.querySelectorAll('.creds')) e.hidden = mode === 'profile';
  $('#auth-title').textContent = { login: 'Log in', signup: 'Create account', profile: 'Your profile' }[mode];
  $('#auth-submit').textContent = { login: 'Log in', signup: 'Sign up', profile: 'Save' }[mode];
  $('#auth-toggle').textContent = { login: 'Create an account', signup: 'I already have an account', profile: 'Back to chat' }[mode];
  $('#auth-error').textContent = '';
  const select = $('#auth').elements.city;
  if (!select.options.length) for (const c of await api('/api/cities')) select.append(el('option', { textContent: c }));
  if (mode === 'profile') {
    const me = await api('/api/me');
    for (const k of ['name', 'address', 'city', 'diet', 'budget']) $('#auth').elements[k].value = me[k];
    $('#auth').elements.allergens.value = me.allergens.join(', ');
  }
}

$('#auth-toggle').onclick = () => (mode === 'profile' ? start() : showAuth(mode === 'login' ? 'signup' : 'login'));
$('#auth').onsubmit = async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const profile = {
    name: f.name, address: f.address, city: f.city, diet: f.diet, budget: Number(f.budget),
    allergens: f.allergens.split(',').map((s) => s.trim()).filter(Boolean),
  };
  try {
    if (mode === 'profile') await api('/api/me', 'PUT', profile);
    else {
      token = (await api(`/api/${mode}`, 'POST', { email: f.email, password: f.password, profile })).token;
      store.set(token);
    }
    await start();
  } catch (err) {
    $('#auth-error').textContent = err.message;
  }
};

function add(node) {
  $('#messages').append(node);
  $('#messages').scrollTop = $('#messages').scrollHeight;
  return node;
}

async function refreshCart() {
  const cart = await api('/api/cart');
  const box = $('#cart');
  if (cart.empty) return box.replaceChildren(el('p', { className: 'muted', textContent: 'Your cart is empty.' }));
  const change = (id, quantity) => api(`/api/cart/${id}`, 'PATCH', { quantity }).catch((e) => add(el('div', { className: 'msg', textContent: e.message }))).finally(refreshCart);
  box.replaceChildren(
    el('p', { className: 'muted', textContent: cart.restaurant_name ?? '' }),
    ...cart.items.map((i) => el('div', { className: 'row' },
      el('span', { textContent: `${i.quantity} × ${i.name}` }),
      el('span', {},
        `₹${i.line_total} `,
        el('button', { textContent: '−', ariaLabel: 'One less', onclick: () => change(i.dish_id, i.quantity - 1) }),
        el('button', { textContent: '+', ariaLabel: 'One more', onclick: () => change(i.dish_id, i.quantity + 1) })))),
    el('div', { className: 'row' }, el('strong', { textContent: 'Total' }), el('strong', { textContent: `₹${cart.total}` })),
    el('p', { className: cart.problem ? 'error' : 'muted', textContent: cart.problem ?? `About ${cart.eta_minutes} min` }),
  );
}

async function refreshOrders() {
  const list = await api('/api/orders');
  $('#orders').replaceChildren(...(list.length ? list.map((o) => el('div', { className: 'row' },
    el('span', {}, el('div', { textContent: `${o.restaurant_name} · ₹${o.total}` }), el('div', { className: 'muted', textContent: o.status.replaceAll('_', ' ') })),
    ['PLACED', 'ACCEPTED'].includes(o.status)
      ? el('button', { textContent: 'Cancel', onclick: () => api(`/api/orders/${o.order_id}/cancel`, 'POST').finally(refreshOrders) })
      : '')) : [el('p', { className: 'muted', textContent: 'No orders yet.' })]));
}

async function watchOrders() {
  events?.abort();
  events = new AbortController();
  const { signal } = events;
  while (!signal.aborted) {
    try {
      const res = await fetch('/api/events', { headers: { authorization: `Bearer ${token}` }, signal });
      if (!res.ok) return;
      await stream(res, (o) => {
        add(el('div', { className: 'msg', textContent: `📦 ${o.restaurant_name}: ${o.status.replaceAll('_', ' ')}` }));
        refreshOrders();
      });
    } catch {}
    if (!signal.aborted) await new Promise((r) => setTimeout(r, 3000));
  }
}

async function send(message) {
  if (!message.trim() || $('#send').disabled) return;
  $('#send').disabled = true;
  document.querySelectorAll('.actions').forEach((n) => n.remove());
  add(el('div', { className: 'msg user', textContent: message }));
  let bubble, lastTrace, spoken = '', preview = false;
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ message }),
    });
    if (!res.ok) throw new Error((await res.json()).error.message);
    await stream(res, (e) => {
      if (e.type === 'token') {
        bubble ??= add(el('div', { className: 'msg' }));
        bubble.textContent += e.text;
        spoken += e.text;
        $('#messages').scrollTop = $('#messages').scrollHeight;
      } else if (e.type === 'tool') {
        bubble = null;
        lastTrace = add(el('details', { className: 'trace' }, el('summary', { textContent: `⚙ ${e.name}…` }), el('pre', { textContent: JSON.stringify(e.args) })));
      } else if (e.type === 'tool_result' && lastTrace) {
        lastTrace.querySelector('summary').textContent = `${e.ok ? '✓' : '✗'} ${e.name}${e.ok ? '' : `: ${e.result.error?.message ?? 'failed'}`}`;
        lastTrace.append(el('pre', { textContent: JSON.stringify(e.result, null, 1) }));
        refreshCart();
      } else if (e.type === 'preview') preview = true;
      else if (e.type === 'error') add(el('div', { className: 'msg error', textContent: e.message }));
    });
    if (preview) add(el('div', { className: 'actions' },
      el('button', { className: 'primary', textContent: 'Yes, place order', onclick: () => send('yes') }),
      el('button', { textContent: 'No', onclick: () => send('no') })));
  } catch (err) {
    add(el('div', { className: 'msg error', textContent: err.message }));
  }
  $('#send').disabled = false;
  refreshCart();
  refreshOrders();
  if ($('#speak').checked && window.speechSynthesis) speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(spoken), { lang: 'en-IN' }));
}

$('#composer').onsubmit = (e) => {
  e.preventDefault();
  if ($('#send').disabled) return;
  const text = $('#input').value;
  $('#input').value = '';
  send(text);
};

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!Recognition) $('#mic').hidden = true;
$('#mic').onclick = () => {
  const rec = new Recognition();
  rec.lang = 'en-IN';
  rec.onresult = (e) => { $('#speak').checked = true; send(e.results[0][0].transcript); };
  rec.onend = () => { $('#mic').textContent = '🎤'; };
  $('#mic').textContent = '🔴';
  rec.start();
};

$('#new-chat').onclick = async () => { await api('/api/chat', 'DELETE'); $('#messages').replaceChildren(); refreshCart(); };
$('#edit-profile').onclick = () => showAuth('profile');
$('#logout').onclick = () => { token = null; store.set(null); events?.abort(); $('#messages').replaceChildren(); $('#mcp-out').textContent = ''; showAuth('login'); };
$('#mcp-url').textContent = `${location.origin}/mcp`;
$('#mcp-token').onclick = async () => { $('#mcp-out').textContent = (await api('/api/mcp-token', 'POST')).token; };


let activeFilter = 'all';
const foodImages = [
  'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=720&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?w=720&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=720&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1563379091339-03246963d96c?w=720&auto=format&fit=crop&q=80',
];
function imageFor(item, index) {
  const name = item.name.toLowerCase();
  if (name.includes('biryani') || name.includes('rice') || name.includes('pulao')) return foodImages[3];
  if (name.includes('pizza') || name.includes('noodle')) return foodImages[1];
  if (name.includes('burger') || name.includes('pav')) return foodImages[2];
  return foodImages[index % foodImages.length];
}
async function loadDiscover() {
  const grid = $('#food-grid');
  grid.replaceChildren(el('div', { className: 'loading', textContent: 'Finding tasty options…' }));
  const q = $('#food-search').value.trim();
  const params = new URLSearchParams({ limit: '60' });
  if (q) params.set('q', q);
  if (activeFilter === 'veg') params.set('vegOnly', 'true');
  if (activeFilter === 'under200') params.set('maxPrice', '200');
  try {
    const data = await api(`/api/discover?${params}`);
    const items = data.results || [];
    $('#discover-note').textContent = `${data.total_matches ?? items.length} matching dishes · filtered using your saved dietary and allergen preferences.`;
    if (!items.length) {
      grid.replaceChildren(el('div', { className: 'empty-state', textContent: 'No matching dishes found. Try another search or update your filters.' }));
      return;
    }
    grid.replaceChildren(...items.map((item, index) => {
      const photo = el('div', { className: 'food-photo' });
      const img = el('img', { src: imageFor(item, index), alt: 'Food inspiration', loading: 'lazy' });
      img.onerror = () => { img.remove(); photo.append(el('span', { className: 'food-emoji', textContent: item.type === 'veg' ? '🥗' : '🍽️' })); };
      photo.append(img);
      const body = el('div', { className: 'food-card-body' });
      body.append(
        el('span', { className: 'tag', textContent: item.type === 'veg' ? '● Vegetarian' : item.type === 'egg' ? '● Contains egg' : '● Non-veg' }),
        el('div', { className: 'food-title', textContent: item.name }),
        el('div', { className: 'food-meta', textContent: `${item.restaurant.name} · ${item.restaurant.area} · ${item.eta_minutes} min${item.rating ? ` · ★ ${item.rating}` : ''}` }),
      );
      const addBtn = el('button', { className: 'primary add-food', textContent: '+ Add', onclick: async () => {
        addBtn.disabled = true; addBtn.textContent = 'Adding…';
        try {
          await api(`/api/cart/${encodeURIComponent(item.dish_id)}`, 'POST', { quantity: 1 });
          addBtn.textContent = 'Added ✓'; await refreshCart();
          setTimeout(() => { addBtn.disabled = false; addBtn.textContent = '+ Add'; }, 900);
        } catch (err) {
          if (err.message.includes('another restaurant') && confirm('Your cart has items from another restaurant. Replace the cart?')) {
            try { await api(`/api/cart/${encodeURIComponent(item.dish_id)}`, 'POST', { quantity: 1, replaceCart: true }); await refreshCart(); addBtn.textContent = 'Added ✓'; }
            catch (e) { alert(e.message); addBtn.textContent = '+ Add'; }
          } else { alert(err.message); addBtn.textContent = '+ Add'; }
          addBtn.disabled = false;
        }
      } });
      body.append(el('div', { className: 'food-bottom' }, el('span', { className: 'food-price', textContent: `₹${item.price}` }), addBtn));
      return el('article', { className: 'food-card' }, photo, body);
    }));
  } catch (err) {
    grid.replaceChildren(el('div', { className: 'empty-state', textContent: err.message }));
  }
}
$('#food-search-btn').onclick = loadDiscover;
$('#food-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadDiscover(); });
$('#refresh-discover').onclick = loadDiscover;
document.querySelectorAll('.filter').forEach((button) => button.onclick = () => {
  activeFilter = button.dataset.filter;
  document.querySelectorAll('.filter').forEach((b) => b.classList.toggle('active', b === button));
  loadDiscover();
});

async function start() {
  if (!token) return showAuth('login');
  try { await api('/api/me'); } catch { token = null; store.set(null); return showAuth('login'); }
  $('#auth').hidden = true;
  $('#app').hidden = false;
  $('#nav').hidden = false;
  refreshCart();
  refreshOrders();
  loadDiscover();
  try { const status = await api('/api/status'); $('#ai-status').hidden = status.aiConfigured; $('#ai-status').textContent = 'AI chat needs setup: add your Gemini API key to LLM_API_KEY in .env, then restart the server. Food discovery and cart demo still work.'; } catch {}
  if (!$('#messages').children.length) add(el('div', { className: 'msg', textContent: 'Hi! I’m Twiggy Genie ✨ Tell me what you’re craving, or add a dish from Popular near you. I’ll respect your saved diet and allergy preferences.' }));
  watchOrders();
}
start();
