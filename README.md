<div align="center">

# 🔀 Intelligent Route Handler

**One webhook URL for everything. Every incoming request is identified, checked against your rules, classified by AI only when the rules can't decide, and delivered to the right place, with retries and a dead-letter queue.**

![n8n](https://img.shields.io/badge/n8n-1.x%20%7C%202.x-EA4B71?logo=n8n&logoColor=white)
![AI](https://img.shields.io/badge/LLM-any%20OpenAI--compatible-412991)
![License](https://img.shields.io/badge/license-MIT-blue)
![Tests](https://img.shields.io/badge/tests-passing-brightgreen)

</div>

---

Most teams end up with a dozen webhook URLs, a shared inbox and a contact form that all lead to different places. Each new source needs its own workflow, and anything unexpected gets lost. This workflow gives you **one front door**:

```
                      ┌─ Stripe event ─────── rule ─► payments     (instant, no AI)
                      ├─ GitHub push ──────── rule ─► engineering  (instant, no AI)
POST /webhook/route ──┼─ "Can we book a demo?" ─ AI ─► sales_lead   (94% sure)
                      ├─ "Internship 2027" ──── AI ─► careers
                      ├─ "500 backlinks!!!" ─── AI ─► spam  → dropped
                      └─ "hmm" ─────────────── AI ─► review       (41% sure → human)
```

## Features

| | |
|---|---|
| **Rules first, AI second** | Known senders and your own field rules are routed instantly and at no cost. The AI is only asked about requests no rule can place, so most webhook traffic never touches it. |
| **Recognises senders** | Detects Stripe, GitHub, GitLab, Shopify, PayPal, Slack, Typeform, Calendly, HubSpot, Twilio, Jira, inbound email (Mailgun / SendGrid / Postmark) and plain form posts. |
| **Answers instantly** | The caller gets a `202` straight after the routing decision, before delivery. Slack's 3-second limit and Stripe's timeouts are no problem. |
| **Delivers reliably** | Retries up to 3 times. A failure lands in the **dead-letter queue** (last 50), fires a Slack alert, and is removed from duplicate memory so the sender's own retry gets through. |
| **De-duplicates** | Repeat deliveries of the same event are recognised by Stripe event ID, GitHub/GitLab delivery ID, Shopify webhook ID, `Idempotency-Key`, or a content hash. They're acknowledged but not re-sent. |
| **Hands over to people** | Low confidence, "none of these", AI failure or a suspected prompt injection all go to a **fallback** route, usually a Slack review channel with a readable card. |
| **Enriches requests** | AI-routed requests are forwarded with a summary and extracted fields (name, email, company, phone, topic, urgency). |
| **Safe** | Optional shared-secret auth. Handles Slack's URL-verification handshake. Card numbers, ID numbers, API keys and passwords are redacted from what the AI sees, while destinations get the original payload untouched. |
| **No extra installs** | Built-in n8n nodes only, with no community nodes. |

## Quick start (about 5 minutes)

### 1. Import
Copy all of [`workflow/intelligent-route-handler.json`](workflow/intelligent-route-handler.json) and paste it onto an empty n8n canvas (`Ctrl/Cmd + V`).

### 2. Connect the AI
Open **AI Classify** → **Credential** → *Create new* → **OpenAI**. For another provider, set `ai.baseUrl` and `ai.model` in **Config**.

### 3. Define your routes
Open **Config**. Eight example routes are ready to use. Set a destination URL for each one you want:

```js
{
  id: 'sales_lead',
  description: 'New prospects: demo requests, pricing questions, buying interest from non-customers',
  destination: { type: 'http', url: 'https://your-crm.example.com/hooks/leads', method: 'POST', headers: { authorization: 'Bearer …' } },
  notifySlackUrl: 'https://hooks.slack.com/services/…',   // optional ping to #sales
},
```

Set `fallback.destination.url` (a Slack webhook for your review channel) and `alertSlackWebhookUrl` (for delivery failures).

> A destination can be **anything that accepts HTTP**: another n8n workflow's webhook, Zapier or Make hooks, a CRM, a helpdesk API, an internal service, or a Slack channel.

### 4. Test
Click **Test workflow**. It runs five sample requests: a Stripe event, a GitHub PR, a demo request, a job application and SEO spam.

### 5. Go live
**Activate**, copy the **Production URL** from the **Incoming Request** node (it ends in `/webhook/route`), and point your sources at it: website forms, Stripe/GitHub webhooks, inbound-email parsers, your own apps.

```bash
curl -X POST https://YOUR-N8N/webhook/route \
  -H 'Content-Type: application/json' \
  -d '{"name":"Laura","email":"laura@northwind.com","message":"Can we book a demo?"}'

# → 202 {"ok":true,"requestId":"req_…","route":"sales_lead","method":"ai","confidence":0.94,"status":"accepted"}
```

## Routes, rules and destinations

### Rules
Rules are checked **before** the AI. A route matches if **any** rule group matches, and a group matches if **all** of its conditions match.

```js
rules: [
  [{ path: 'source', in: ['stripe', 'paypal'] }],                       // group 1
  [{ path: 'body.form', equals: 'enterprise-contact' },                 // group 2 (AND)
   { path: 'body.email', matches: '@(bigcorp|megacorp)\\.com$' }],
]
```

| Operator | Example |
|---|---|
| `equals` | `{ path: 'headers.x-github-event', equals: 'push' }` |
| `in` | `{ path: 'source', in: ['stripe', 'paypal'] }` |
| `contains` | `{ path: 'body.subject', contains: 'invoice' }` |
| `startsWith` | `{ path: 'body.type', startsWith: 'customer.subscription.' }` |
| `matches` | `{ path: 'body.email', matches: '@bigcorp\\.com$' }` (regex, case-insensitive) |
| `exists` | `{ path: 'body.order_id', exists: true }` |

Available paths: `source`, `headers.<name>` (lowercase), `query.<name>`, `body.<a.b.c>`, `text` (the whole payload flattened).

Routes are checked top to bottom, and the first match wins.

### Destinations

| Type | What happens |
|---|---|
| `http` | Forwards with `POST`, `PUT` or `PATCH` and your headers. Adds `x-route`, `x-request-id` and `x-event-id`. |
| `slack` | Posts a readable card (summary, extracted fields, payload preview) to a Slack Incoming Webhook. |
| `drop` | Acknowledged and discarded. Good for spam. |

### What destinations receive (`forwardMode: 'envelope'`)

```json
{
  "routing": {
    "requestId": "req_mx7o84ygzh4jl",
    "eventId": "hash:1n3k9x",
    "route": "sales_lead",
    "method": "ai",
    "confidence": 0.94,
    "source": "form",
    "receivedAt": "2026-12-03T14:33:00.000Z",
    "summary": "Northwind (200 employees) requests a demo and Enterprise pricing.",
    "extracted": { "name": "Laura Chen", "email": "laura@northwind.com", "company": "Northwind", "phone": "", "topic": "demo and Enterprise pricing", "urgency": "normal" },
    "reason": "Prospect asking for a demo and Enterprise pricing"
  },
  "payload": { "...": "the original request body, unchanged" }
}
```

Set `forwardMode: 'raw'` to forward the original body exactly as it arrived, for example when the destination expects Stripe's own format.

## Configuration

| Setting | Default | Meaning |
|---|---|---|
| `authToken` | `''` | If set, callers must send `x-router-token: <token>` or `?token=<token>` |
| `ai.baseUrl`, `ai.model` | OpenAI, `gpt-6.1-terra` | Any OpenAI-compatible endpoint that supports structured outputs |
| `ai.reasoningEffort` | `'none'` | Set `''` for models without this parameter |
| `ai.maxInputChars` | `4000` | How much of the payload the AI sees |
| `minConfidence` | `0.65` | Below this, the request goes to the fallback route |
| `routes` | 8 examples | `{ id, description, rules?, destination, notifySlackUrl? }` |
| `fallback` | `review` → Slack | Where unsure or unroutable requests go |
| `alertSlackWebhookUrl` | `''` | Slack webhook for delivery failures |
| `forwardMode` | `'envelope'` | `'envelope'` or `'raw'` |
| `dedupeWindowMinutes` | `60` | How long event IDs are remembered |
| `redactForAI` | `true` | Redact sensitive values from the AI's view |

## Caller responses

| Situation | HTTP | Body |
|---|---|---|
| Accepted | `202` | `{ ok, requestId, route, method: rule\|ai\|fallback, confidence, status }` |
| Duplicate | `200` | `{ ok: true, duplicate: true, eventId }` |
| Bad or missing token | `401` | `{ ok: false, error: "unauthorized" }` |
| Slack URL verification | `200` | `{ challenge }` |
| Route has no URL yet | `202` | `status: "not_configured"` (the retry is accepted once you set the URL) |

## How it works

```
Incoming Request ─┐
Run Manually → Samples ┴► Config ► Analyze Request ► Needs AI? ─yes─► AI Classify ─┐
                                   auth · fingerprint     └──no (rule hit)─────────┴► Finalize Route ─┬► Acknowledge Caller (202)
                                   dedupe · rules                                     confidence gate └► Should Deliver? ► Deliver ► Record Outcome ► Slack Notify
                                                                                      build request                    retry ×3  dead letters · stats
```

Details in [`docs/routing-logic.md`](docs/routing-logic.md).

## Monitoring

Workflow static data keeps:
- `stats`: requests per route, plus delivered and failed counts
- `deadLetters`: the last 50 failed deliveries, with the full original body for replay

View them from a Code node with `return [{ json: $getWorkflowStaticData('global') }]` in a small helper workflow, or extend **Record Outcome** to write to a sheet or database.

## Limitations

- **Signatures:** Stripe, GitHub and Shopify signatures are not cryptographically verified, because n8n's Code node can't load `crypto` by default. Use `authToken`, a secret webhook path, or verify at the destination. If your n8n allows `NODE_FUNCTION_ALLOW_BUILTIN=crypto`, verification can be added in **Analyze Request**.
- **Near-simultaneous duplicates:** n8n saves workflow memory when a run finishes. Two copies of the same event arriving within the same second or two can both be forwarded. Provider retries come later and are caught. Destinations can use the `x-event-id` header for exact idempotency.
- **Retries** apply per request (one request per webhook call). In manual batch tests, a failure is only retried if the first item in the batch failed.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Everything goes to `review` with *AI unavailable* | Check the OpenAI credential, `ai.baseUrl` and `ai.model` |
| *Unsupported parameter: reasoning_effort* | Set `ai.reasoningEffort: ''` |
| `status: "not_configured"` | That route, or the fallback, has no destination URL |
| Webhook returns 404 | Use the **Production URL** and activate the workflow |
| A known sender goes to the AI | Add a rule for it, which is faster and free |

## Development

```bash
npm test     # rebuilds workflow/intelligent-route-handler.json, then runs the tests
```

The tests run the exact code from the built workflow. They wire the IF branches and item pairing the way n8n does, with a mocked AI and mocked destinations. They cover rule routing, AI routing, the confidence gate, prompt injection, AI outage, duplicates, failed delivery with retry acceptance, auth, the Slack handshake, custom rules, raw forwarding and redaction.

```
├── workflow/intelligent-route-handler.json   ← paste this into n8n
├── src/
│   ├── config.js
│   ├── sample-requests.js
│   ├── analyze-request.js
│   ├── finalize-route.js
│   └── record-outcome.js
├── scripts/build-workflow.js
├── tests/workflow.test.js
├── docs/routing-logic.md
└── examples/
```

## Roadmap

- [ ] HMAC signature verification (Stripe, GitHub, Shopify, Slack)
- [ ] Dead-letter replay workflow
- [ ] Fan-out: deliver one request to several routes
- [ ] Per-route rate limiting

## License

[MIT](LICENSE)
