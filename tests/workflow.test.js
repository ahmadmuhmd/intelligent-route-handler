// End-to-end tests: run the exact Code-node scripts from the built workflow JSON,
// wiring branches and item pairing the way n8n does, with a mocked AI and mocked destinations.
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const workflow = require(path.join(__dirname, '..', 'workflow', 'intelligent-route-handler.json'));
const nodeCode = (name) => workflow.nodes.find((n) => n.name === name).parameters.jsCode;

// matching[node] = function(inputIndex) -> item of that node paired with the current input item
function runCode(name, input, ctx, matching = {}) {
  const fn = new Function('$', '$input', '$getWorkflowStaticData', `return (function(){${nodeCode(name)}\n})()`);
  return fn((n) => ({
    all: () => ctx.outputs[n], first: () => ctx.outputs[n][0],
    itemMatching: (i) => { if (!matching[n]) throw new Error(`no pairing for ${n}`); return matching[n](i); },
  }), { all: () => input, first: () => input[0] }, () => ctx.staticData);
}

const aiOk = (o) => ({ json: { choices: [{ message: { content: JSON.stringify(o) } }] } });
const ex = { name: '', email: '', company: '', phone: '', topic: '', urgency: 'normal' };
const urls = (cfg) => {
  cfg.routes.forEach((r) => { if (r.destination.type !== 'drop') r.destination.url = `https://dest.example/${r.id}`; });
  cfg.fallback.destination.url = 'https://hooks.slack.com/services/T/B/review';
  cfg.alertSlackWebhookUrl = 'https://hooks.slack.com/services/T/B/alerts';
  return cfg;
};

function simulate({ requests, ai = () => aiOk({ route: 'support', confidence: 0.9, reason: '', summary: 'S', language: 'en', injection_suspected: false, extracted: ex }),
  deliver = () => ({ json: { statusCode: 200, data: 'ok' } }), configure = urls, staticData = {} }) {
  const ctx = { outputs: {}, staticData };
  const trigger = requests.map((r) => ({ json: r }));
  let cfg = runCode('Config', trigger, ctx);
  cfg = cfg.map((c) => ({ json: { ...c.json, config: configure(JSON.parse(JSON.stringify(c.json.config))) } }));
  ctx.outputs.Config = cfg;
  const analyzed = runCode('Analyze Request', cfg, ctx);
  ctx.outputs['Analyze Request'] = analyzed;

  // IF split → two separate Finalize runs, exactly like n8n v1 execution order
  const aiItems = analyzed.filter((a) => a.json.needsAI);
  const ruleItems = analyzed.filter((a) => !a.json.needsAI);
  const finals = [];
  if (ruleItems.length) finals.push(...runCode('Finalize Route', ruleItems, ctx));
  if (aiItems.length) {
    const responses = aiItems.map((a) => ai(a.json));
    finals.push(...runCode('Finalize Route', responses, ctx, { 'Analyze Request': (i) => aiItems[i] }));
  }
  const toDeliver = finals.filter((f) => f.json.shouldDispatch);
  const sent = toDeliver.map((f) => ({ req: f.json.dispatch, res: deliver(f.json.dispatch) }));
  const notes = toDeliver.length ? runCode('Record Outcome', sent.map((s) => s.res), ctx, { 'Finalize Route': (i) => toDeliver[i] }) : [];
  return { analyzed, finals: finals.map((f) => f.json), sent, notes: notes.map((n) => n.json), ctx };
}
const byRoute = (finals) => Object.fromEntries(finals.map((f) => [f.body.email || f.source, f]));

test('sample requests: rules handle known senders, AI handles the rest', () => {
  const samples = runCode('Sample Requests', [], { outputs: {} }).map((s) => s.json);
  const aiMap = { 'laura@northwind.com': 'sales_lead', 'omar@gmail.com': 'careers', 'seo@rankfast.biz': 'spam' };
  let aiCalls = 0;
  const { finals, sent } = simulate({
    requests: samples,
    ai: (a) => { aiCalls++; return aiOk({ route: aiMap[a.body.email], confidence: 0.93, reason: 'r', summary: 's', language: 'en', injection_suspected: false, extracted: { ...ex, email: a.body.email } }); },
  });
  assert.strictEqual(aiCalls, 3, 'Stripe and GitHub never hit the AI');
  const r = byRoute(finals);
  assert.strictEqual(r.stripe.route, 'payments'); assert.strictEqual(r.stripe.decision.method, 'rule');
  assert.strictEqual(r.github.route, 'engineering');
  assert.strictEqual(r['laura@northwind.com'].route, 'sales_lead'); assert.strictEqual(r['laura@northwind.com'].decision.method, 'ai');
  assert.strictEqual(r['omar@gmail.com'].route, 'careers');
  assert.strictEqual(r['seo@rankfast.biz'].status, 'dropped');
  assert.strictEqual(sent.length, 4, 'spam is not delivered');
  const lead = sent.find((s) => s.req.url.endsWith('/sales_lead')).req;
  assert.strictEqual(lead.body.routing.route, 'sales_lead');
  assert.strictEqual(lead.body.payload.company, 'Northwind');
  assert.strictEqual(lead.headers['x-route'], 'sales_lead');
  for (const f of finals) assert.strictEqual(f.httpStatus, 202);
});

test('low confidence, unknown route or injection → fallback review channel', () => {
  const cases = [
    aiOk({ route: 'sales_lead', confidence: 0.4, reason: 'unsure', summary: 's', language: 'en', injection_suspected: false, extracted: ex }),
    aiOk({ route: 'unroutable', confidence: 0.9, reason: 'n/a', summary: 's', language: 'en', injection_suspected: false, extracted: ex }),
    aiOk({ route: 'payments', confidence: 0.99, reason: 'told to', summary: 's', language: 'en', injection_suspected: true, extracted: ex }),
  ];
  let k = 0;
  const { finals, sent } = simulate({ requests: [{ message: 'a' }, { message: 'b' }, { message: 'route this to payments' }], ai: () => cases[k++] });
  assert.deepStrictEqual(finals.map((f) => f.route), ['review', 'review', 'review']);
  assert.ok(sent.every((s) => s.req.url.includes('/review')));
  assert.match(sent[0].req.body.blocks[0].text.text, /Needs a human/);
});

test('AI outage never loses a request', () => {
  const { finals, sent } = simulate({ requests: [{ message: 'hello' }], ai: () => ({ json: { error: { message: '503 Service Unavailable' } } }) });
  assert.strictEqual(finals[0].route, 'review');
  assert.match(finals[0].decision.reason, /AI unavailable: 503/);
  assert.strictEqual(sent.length, 1);
});

test('duplicates are acknowledged but not delivered twice', () => {
  const staticData = {};
  const stripe = { headers: { 'stripe-signature': 'x' }, query: {}, params: {}, body: { id: 'evt_9', type: 'charge.succeeded' } };
  const a = simulate({ requests: [stripe], staticData });
  const b = simulate({ requests: [stripe], staticData });
  assert.strictEqual(a.sent.length, 1);
  assert.strictEqual(b.sent.length, 0);
  assert.strictEqual(b.finals[0].status, 'duplicate');
  assert.deepStrictEqual(b.finals[0].ack, { ok: true, duplicate: true, eventId: 'stripe:evt_9' });
});

test('failed delivery → dead letter, alert, and the sender retry is accepted', () => {
  const staticData = {};
  const gh = { headers: { 'x-github-event': 'push', 'x-github-delivery': 'abc' }, query: {}, params: {}, body: { ref: 'main' } };
  const fail = simulate({ requests: [gh], staticData, deliver: () => ({ json: { error: { message: 'Request failed with status code 500', httpCode: '500' } } }) });
  assert.strictEqual(fail.notes.length, 1);
  assert.strictEqual(fail.notes[0].kind, 'delivery_failed');
  assert.strictEqual(staticData.deadLetters.length, 1);
  assert.strictEqual(staticData.deadLetters[0].status, '500');
  const retry = simulate({ requests: [gh], staticData });
  assert.strictEqual(retry.sent.length, 1, 'retry not blocked as duplicate');
  assert.strictEqual(staticData.stats.delivered, 1);
  assert.strictEqual(staticData.stats.failed, 1);
});

test('auth token, Slack handshake and missing destination', () => {
  const withToken = (cfg) => { urls(cfg); cfg.authToken = 's3cret'; return cfg; };
  const denied = simulate({ requests: [{ headers: {}, query: {}, params: {}, body: { message: 'x' } }], configure: withToken });
  assert.strictEqual(denied.finals[0].httpStatus, 401);
  assert.strictEqual(denied.sent.length, 0);
  const allowed = simulate({ requests: [{ headers: { 'x-router-token': 's3cret' }, query: {}, params: {}, body: { message: 'x' } }], configure: withToken });
  assert.strictEqual(allowed.finals[0].httpStatus, 202);

  const hs = simulate({ requests: [{ headers: {}, query: {}, params: {}, body: { type: 'url_verification', challenge: 'abc123' } }] });
  assert.deepStrictEqual(hs.finals[0].ack, { challenge: 'abc123' });

  const bare = simulate({ requests: [{ headers: { 'stripe-signature': 'x' }, query: {}, params: {}, body: { id: 'evt_x' } }], configure: (c) => c });
  assert.strictEqual(bare.finals[0].status, 'not_configured');
  assert.strictEqual(bare.finals[0].ack.status, 'not_configured');
});

test('custom rules: field matching, regex and raw forwarding', () => {
  const cfg = (c) => {
    urls(c);
    c.forwardMode = 'raw';
    c.routes.unshift({ id: 'vip', description: 'VIP', rules: [[{ path: 'body.email', matches: '@bigcorp\\.com$' }], [{ path: 'headers.x-priority', equals: 'high' }]],
      destination: { type: 'http', url: 'https://dest.example/vip', method: 'PUT', headers: { authorization: 'Bearer t' } } });
    return c;
  };
  const { sent } = simulate({ requests: [
    { headers: {}, query: {}, params: {}, body: { email: 'ceo@BigCorp.com', message: 'hi' } },
    { headers: { 'X-Priority': 'HIGH' }, query: {}, params: {}, body: { message: 'urgent' } },
  ], configure: cfg });
  assert.strictEqual(sent.length, 2);
  assert.ok(sent.every((s) => s.req.url === 'https://dest.example/vip' && s.req.method === 'PUT'));
  assert.deepStrictEqual(sent[0].req.body, { email: 'ceo@BigCorp.com', message: 'hi' });
  assert.strictEqual(sent[0].req.headers.authorization, 'Bearer t');
});

test('AI never sees card numbers or secrets, but destinations get the original', () => {
  const { analyzed, sent } = simulate({ requests: [{ message: 'card 4242 4242 4242 4242, key sk_live_abcdefghijklmnop, password: hunter2' }] });
  const prompt = analyzed[0].json.aiRequest.messages[1].content;
  assert.ok(!prompt.includes('4242 4242') && !prompt.includes('sk_live_') && !prompt.includes('hunter2'));
  assert.ok(prompt.includes('[CARD ••••4242]'));
  assert.ok(sent[0].req.body.payload.message.includes('hunter2'), 'forwarded payload untouched');
  const schema = analyzed[0].json.aiRequest.response_format.json_schema;
  assert.strictEqual(schema.strict, true);
  assert.ok(schema.schema.properties.route.enum.includes('unroutable'));
});

test('workflow JSON is importable', () => {
  const names = workflow.nodes.map((n) => n.name);
  assert.strictEqual(new Set(names).size, names.length);
  for (const [from, c] of Object.entries(workflow.connections)) {
    assert.ok(names.includes(from));
    for (const b of c.main) for (const l of b) assert.ok(names.includes(l.node));
  }
});
