// ╔══════════════════════════════════════════════════════════════════╗
// ║  INTELLIGENT ROUTE HANDLER · CONFIGURATION                        ║
// ║  This is the only node you need to edit.                          ║
// ╚══════════════════════════════════════════════════════════════════╝
const CONFIG = {
  // Optional shared secret. If set, callers must send header  x-router-token: <secret>  (or ?token=<secret>).
  // Leave '' for services that can't add headers (Stripe, GitHub etc. are recognised by their own headers).
  authToken: '',

  // AI is only used when no rule matches. Any OpenAI-compatible Chat Completions API.
  ai: {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-6.1-terra',
    reasoningEffort: 'none',  // set '' for models that don't support it
    maxInputChars: 4000,
  },
  minConfidence: 0.65,         // below this the request goes to the fallback route

  // ── Routes ─────────────────────────────────────────────────────────
  // id:          short unique name
  // description: what belongs here (the AI reads this, so be specific)
  // rules:       optional deterministic matches, checked BEFORE the AI (free and instant)
  //              a route matches if ANY rule group matches; a group matches if ALL its conditions do
  //              condition: { path, equals | in | contains | startsWith | matches | exists }
  //              paths: source, method, headers.<name>, query.<name>, body.<a.b.c>, text
  // destination: { type: 'http', url, method, headers }  forward the request
  //              { type: 'slack', url }                    post a summary card to a Slack webhook
  //              { type: 'drop' }                          accept and discard
  // notifySlackUrl: optional extra Slack ping after successful delivery
  routes: [
    {
      id: 'payments',
      description: 'Payment, invoice, subscription and payout events from billing providers',
      rules: [[{ path: 'source', in: ['stripe', 'paypal'] }]],
      destination: { type: 'http', url: '', method: 'POST', headers: {} },
    },
    {
      id: 'engineering',
      description: 'Code, CI, deployment and issue-tracker events',
      rules: [[{ path: 'source', in: ['github', 'gitlab', 'jira'] }]],
      destination: { type: 'http', url: '', method: 'POST', headers: {} },
    },
    {
      id: 'orders',
      description: 'E-commerce orders, fulfilment, returns and inventory events',
      rules: [[{ path: 'source', equals: 'shopify' }]],
      destination: { type: 'http', url: '', method: 'POST', headers: {} },
    },
    {
      id: 'sales_lead',
      description: 'New prospects: demo requests, pricing or quote questions, "contact sales", buying interest from people who are not yet customers',
      destination: { type: 'http', url: '', method: 'POST', headers: {} },
      notifySlackUrl: '',
    },
    {
      id: 'support',
      description: 'Existing customers who need help: problems, bugs, account access, how-to questions, complaints',
      destination: { type: 'http', url: '', method: 'POST', headers: {} },
    },
    {
      id: 'careers',
      description: 'Job applications, CVs/resumes, internship requests, recruiter messages',
      destination: { type: 'http', url: '', method: 'POST', headers: {} },
    },
    {
      id: 'partnerships_press',
      description: 'Partnership or integration proposals, affiliate requests, journalists and media inquiries',
      destination: { type: 'slack', url: '' },
    },
    {
      id: 'spam',
      description: 'Cold marketing, SEO/link-building offers, phishing, bots, gibberish or test submissions',
      destination: { type: 'drop' },
    },
  ],

  // Where requests go when nothing matches or the AI is unsure. Usually a Slack review channel.
  fallback: { id: 'review', destination: { type: 'slack', url: '' } },

  // Alerts for failed deliveries (dead letters). Slack Incoming Webhook URL.
  alertSlackWebhookUrl: '',

  // 'envelope' = { routing: {...}, payload: <original> }   'raw' = forward the original body unchanged
  forwardMode: 'envelope',

  // Ignore repeated deliveries of the same event (by event ID, or by content hash) within this window.
  dedupeWindowMinutes: 60,

  // Remove card numbers, ID numbers, API keys and passwords from the text the AI sees (forwarded payload is untouched).
  redactForAI: true,
};

return $input.all().map((item) => ({ json: { raw: item.json, config: CONFIG } }));
