#!/usr/bin/env node
// Assembles workflow/intelligent-route-handler.json from the sources in src/.
// Run: npm run build
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').trim();
const id = (n) => `7a0e2b00-0000-4000-8000-${String(n).padStart(12, '0')}`;

const code = (n, name, file, position, notes) => ({
  parameters: { jsCode: read(file) }, id: id(n), name, type: 'n8n-nodes-base.code', typeVersion: 2, position, ...(notes ? { notes } : {}),
});
const ifNode = (n, name, expr, position) => ({
  parameters: {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions: [{ id: `${id(n)}-c`, leftValue: `={{ ${expr} }}`, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      combinator: 'and',
    },
    looseTypeValidation: true,
    options: {},
  },
  id: id(n), name, type: 'n8n-nodes-base.if', typeVersion: 2.2, position,
});
const sticky = (n, content, position, width, height, color) => ({
  parameters: { content, width, height, color }, id: id(900 + n), name: `Sticky Note ${n}`, type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position,
});

const nodes = [
  sticky(1, '## 🔀 Intelligent Route Handler\nOne URL for everything. Each request is identified, checked against your rules, classified by AI only if needed, and forwarded to the right place. Failed deliveries are caught.\n\n**Setup**\n1. Add an **OpenAI** credential on **AI Classify**.\n2. In **Config**, set each route\'s destination URL.\n3. **Test workflow** (5 sample requests), then **Activate**.\n4. Point forms, webhooks and apps at the Webhook node\'s **Production URL**.', [-80, -60], 540, 340, 5),
  sticky(2, '### Decide\nAuth → sender fingerprint → duplicate check → rules (free and instant). Only requests no rule can place go to the AI.', [700, 140], 760, 400, 7),
  sticky(3, '### Deliver\nThe caller gets an instant 202 ack. The request is forwarded with retries. Failures go to the dead-letter queue and alert Slack, and the sender\'s retry is allowed through.', [1500, 140], 1120, 400, 4),

  { parameters: { httpMethod: 'POST', path: 'route', responseMode: 'responseNode', options: {} },
    id: id(1), name: 'Incoming Request', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 320], webhookId: '7a0e2b00-1111-4000-8000-000000000001' },
  { parameters: {}, id: id(2), name: 'Run Manually', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 520] },
  code(3, 'Sample Requests', 'src/sample-requests.js', [220, 520]),
  code(4, 'Config', 'src/config.js', [480, 420], 'Routes, destinations, rules and alerts are all defined here.'),
  code(5, 'Analyze Request', 'src/analyze-request.js', [760, 420]),
  ifNode(6, 'Needs AI?', '$json.needsAI', [980, 420]),
  {
    parameters: {
      method: 'POST',
      url: '={{ $json.config.ai.baseUrl }}/chat/completions',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'openAiApi',
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ JSON.stringify($json.aiRequest) }}',
      options: { timeout: 60000 },
    },
    id: id(7), name: 'AI Classify', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [1200, 340],
    retryOnFail: true, maxTries: 2, waitBetweenTries: 1500, onError: 'continueRegularOutput',
    notes: 'Only runs when no rule matched. On failure the request goes to the fallback route.',
  },
  code(8, 'Finalize Route', 'src/finalize-route.js', [1560, 420]),
  { parameters: { respondWith: 'json', responseBody: '={{ JSON.stringify($json.ack) }}', options: { responseCode: '={{ $json.httpStatus }}' } },
    id: id(9), name: 'Acknowledge Caller', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: [1800, 280], onError: 'continueRegularOutput' },
  ifNode(10, 'Should Deliver?', '$json.shouldDispatch', [1800, 460]),
  {
    parameters: {
      method: '={{ $json.dispatch.method }}',
      url: '={{ $json.dispatch.url }}',
      sendHeaders: true,
      specifyHeaders: 'json',
      jsonHeaders: '={{ JSON.stringify($json.dispatch.headers) }}',
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ JSON.stringify($json.dispatch.body) }}',
      options: { timeout: 15000, response: { response: { fullResponse: true, responseFormat: 'text', outputPropertyName: 'data' } } },
    },
    id: id(11), name: 'Deliver', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [2020, 440],
    retryOnFail: true, maxTries: 3, waitBetweenTries: 2000, onError: 'continueRegularOutput',
  },
  code(12, 'Record Outcome', 'src/record-outcome.js', [2240, 440]),
  {
    parameters: { method: 'POST', url: '={{ $json.slackUrl }}', sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json.slack) }}', options: {} },
    id: id(13), name: 'Slack Notify', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [2460, 440], onError: 'continueRegularOutput',
  },
];

const link = (to) => ({ node: to, type: 'main', index: 0 });
const connections = {
  'Incoming Request': { main: [[link('Config')]] },
  'Run Manually': { main: [[link('Sample Requests')]] },
  'Sample Requests': { main: [[link('Config')]] },
  Config: { main: [[link('Analyze Request')]] },
  'Analyze Request': { main: [[link('Needs AI?')]] },
  'Needs AI?': { main: [[link('AI Classify')], [link('Finalize Route')]] },
  'AI Classify': { main: [[link('Finalize Route')]] },
  'Finalize Route': { main: [[link('Acknowledge Caller'), link('Should Deliver?')]] },
  'Should Deliver?': { main: [[link('Deliver')], []] },
  Deliver: { main: [[link('Record Outcome')]] },
  'Record Outcome': { main: [[link('Slack Notify')]] },
};

const workflow = {
  name: 'Intelligent Route Handler',
  nodes, connections, pinData: {},
  settings: { executionOrder: 'v1', saveManualExecutions: true },
  meta: { templateCredsSetupCompleted: false },
  tags: [],
};
const outFile = path.join(root, 'workflow', 'intelligent-route-handler.json');
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(workflow, null, 2) + '\n');
console.log(`Wrote ${path.relative(root, outFile)} (${nodes.length} nodes)`);
