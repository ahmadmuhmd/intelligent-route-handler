# Changelog

## 1.0.0 — 2026-12-03
- Single webhook entry point with instant 202 acknowledgement
- Sender detection for Stripe, GitHub, GitLab, Shopify, PayPal, Slack, Typeform, Calendly, HubSpot, Twilio, Jira, inbound email and forms
- Rules engine (equals / in / contains / startsWith / matches / exists, AND within a group, OR across groups)
- AI routing with strict JSON schema, confidence gate and prompt-injection guard; fallback route for anything uncertain
- AI enrichment: summary and extracted name, email, company, phone, topic, urgency
- HTTP, Slack and drop destinations; envelope or raw forwarding; x-route, x-request-id and x-event-id headers
- Delivery retries, dead-letter queue, Slack failure alerts, per-route stats
- Event de-duplication that releases failed events so provider retries succeed
- Optional shared-secret auth, Slack URL-verification handshake, redaction of sensitive values for the AI
