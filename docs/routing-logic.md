# Routing logic

Every request passes these checks in order. The first one that decides wins.

## Analyze Request

1. **Unwrap.** The Webhook node's `{ headers, query, body }` is split apart. Headers are lowercased. A JSON string body is parsed.
2. **Fingerprint the source:**

| Source | Detected by |
|---|---|
| stripe | `stripe-signature` header |
| github | `x-github-event` |
| gitlab | `x-gitlab-event` |
| shopify | `x-shopify-topic` |
| paypal | `paypal-transmission-id` |
| slack | `x-slack-signature`, or `type: url_verification` |
| typeform | `typeform-signature`, or `form_response` |
| calendly | `calendly-webhook-signature` |
| hubspot | `x-hubspot-signature(-v3)` |
| twilio | `x-twilio-signature`, or `MessageSid` |
| jira | `webhookEvent: jira:*` |
| email | `body-plain` / `stripped-text`, or `from` + `subject` + `text`/`html` |
| form | has `message`, `email` or `name` |
| unknown | anything else |

3. **Authenticate.** If `authToken` is set and `x-router-token` / `?token=` doesn't match → `401`.
4. **Slack handshake.** `url_verification` is answered with `{ challenge }`.
5. **De-duplicate.** The event ID is the provider's ID (Stripe `id`, `x-github-delivery`, `x-gitlab-event-uuid`, `x-shopify-webhook-id`, `paypal-transmission-id`, `x-request-id`, `idempotency-key`, `event_id`) or a hash of the body. If it was seen within `dedupeWindowMinutes` → `200 { duplicate: true }`.
6. **Rules.** Routes are checked in order. A rule hit is final, with confidence 1 and no AI call.
7. **Otherwise** an AI request is built: the payload flattened into `key: value` lines, redacted and trimmed, plus a strict JSON schema whose `route` enum is your route IDs plus `unroutable`.

## AI Classify

One Chat Completions call. It retries twice. On failure the error is passed on, and Finalize sends the request to the fallback route.

## Finalize Route

The AI decision is accepted only if:
- the route is one of yours (not `unroutable`)
- confidence ≥ `minConfidence`
- `injection_suspected` is false

Otherwise the request goes to `fallback`, and the reason is recorded (shown on the Slack review card and sent in `routing.reason`).

Then the outgoing request is built:
- `drop` → nothing sent
- missing URL → `not_configured`, and the event ID is released so a later retry is accepted
- `slack` → summary card
- `http` → envelope or raw body, with `x-route`, `x-request-id` and `x-event-id` headers plus your own

**Acknowledge Caller** returns the `202` immediately. Delivery continues afterwards.

## Deliver and Record Outcome

- Up to 3 attempts, 2 s apart, 15 s timeout each.
- A `2xx` counts as delivered. Anything else, a timeout or a network error counts as failed.
- On failure: the request goes into `deadLetters` (last 50, with the full body), a Slack alert is sent, and the event ID is removed from duplicate memory so the provider's own retry is processed normally.
- On success: if the route has `notifySlackUrl`, a short notification is posted.
- `stats.byRoute`, `stats.delivered` and `stats.failed` are updated on every delivery.
