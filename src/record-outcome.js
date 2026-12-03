// ---- Record Outcome: check delivery, keep stats, dead-letter failures, emit Slack notifications ----
const state = $getWorkflowStaticData('global');
const stats = state.stats || { since: new Date().toISOString(), byRoute: {}, delivered: 0, failed: 0 };
const deadLetters = state.deadLetters || [];
const out = [];
const se = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

$input.all().forEach((item, i) => {
  const r = $('Finalize Route').itemMatching(i).json;
  const res = item.json || {};
  const status = res.error ? (res.error.httpCode || res.error.status || 'error') : (res.statusCode || 200);
  const ok = !res.error && Number(status) >= 200 && Number(status) < 300;
  const errorMsg = res.error ? String(res.error.message || res.error.description || res.error) : '';

  stats.byRoute[r.route] = (stats.byRoute[r.route] || 0) + 1;
  if (ok) stats.delivered++; else stats.failed++;

  if (!ok) {
    // Let the sender's own retry get through instead of being treated as a duplicate.
    if (state.dedupe) delete state.dedupe[r.eventId];
    deadLetters.unshift({ at: new Date().toISOString(), requestId: r.requestId, eventId: r.eventId, route: r.route, url: r.dispatch.url, status, error: errorMsg.slice(0, 300), body: r.body });
    deadLetters.length = Math.min(deadLetters.length, 50);
    if (r.config.alertSlackWebhookUrl) {
      out.push({ json: { requestId: r.requestId, kind: 'delivery_failed', slackUrl: r.config.alertSlackWebhookUrl, slack: {
        text: `⚠️ Delivery failed for route ${r.route}`,
        blocks: [
          { type: 'section', text: { type: 'mrkdwn', text: `⚠️ *Delivery failed* → \`${r.route}\`\n${se(r.dispatch.url)} returned *${se(status)}*${errorMsg ? `: ${se(errorMsg).slice(0, 400)}` : ''}` } },
          { type: 'context', elements: [{ type: 'mrkdwn', text: `${r.requestId} · source ${se(r.source)} · stored in dead-letter queue (${deadLetters.length}) · the sender's retry will be accepted` }] },
        ],
      } } });
    }
  } else if (r.notifySlackUrl) {
    const d = r.decision || {};
    out.push({ json: { requestId: r.requestId, kind: 'route_notification', slackUrl: r.notifySlackUrl, slack: {
      text: `📨 ${r.route}: ${d.summary || r.source}`,
      blocks: [
        { type: 'section', text: { type: 'mrkdwn', text: `📨 *${se(r.route)}* · ${se(d.summary || `request from ${r.source}`)}` } },
        { type: 'context', elements: [{ type: 'mrkdwn', text: `${Object.entries(d.extracted || {}).filter(([, v]) => v).map(([k, v]) => `${k}: ${se(v)}`).join(' · ') || r.source} · ${r.requestId}` }] },
      ],
    } } });
  }
});

state.stats = stats;
state.deadLetters = deadLetters;
return out;
