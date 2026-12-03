// ---- Finalize Route: take the rule or AI decision, apply the confidence gate, build the outgoing request ----
const inputs = $input.all();
const out = [];

function slackCard(r, routeId, title) {
  const se = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const d = r.decision || {};
  const ex = Object.entries(d.extracted || {}).filter(([k, v]) => v && k !== 'urgency').map(([k, v]) => `*${k}:* ${se(v)}`).join('   ');
  const preview = JSON.stringify(r.body, null, 1).slice(0, 1400);
  return {
    text: `${title}: ${d.summary || r.source}`,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: title.slice(0, 150), emoji: true } },
      { type: 'section', text: { type: 'mrkdwn', text: `*${se(d.summary || `Request from ${r.source}`)}*${ex ? `\n${ex}` : ''}` } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: `route \`${routeId}\` · ${d.method}${d.confidence !== undefined ? ` · ${Math.round(d.confidence * 100)}% sure` : ''} · source ${se(r.source)} · ${r.requestId}${d.reason ? `\n${se(d.reason).slice(0, 500)}` : ''}` }] },
      { type: 'section', text: { type: 'mrkdwn', text: '```' + se(preview).replace(/```/g, "'''") + '```' } },
    ],
  };
}

inputs.forEach((item, i) => {
  let r;
  let aiError = '';
  if (item.json.requestId) {
    r = { ...item.json };                       // came straight from Analyze Request (rule hit / rejected / duplicate)
  } else {
    r = { ...$('Analyze Request').itemMatching(i).json };  // came back from the AI
    const j = item.json || {};
    let ai = null;
    if (j.error) aiError = String((j.error && (j.error.message || (j.error.error && j.error.error.message))) || j.error);
    else {
      const msg = j.choices && j.choices[0] && j.choices[0].message;
      if (!msg) aiError = 'Unexpected AI response';
      else if (msg.refusal) aiError = `Model refused: ${msg.refusal}`;
      else { try { ai = typeof msg.content === 'string' ? JSON.parse(msg.content) : msg.content; } catch (e) { aiError = 'AI returned invalid JSON'; } }
    }
    const ids = (r.config.routes || []).map((x) => x.id);
    if (ai) {
      const conf = Math.max(0, Math.min(1, Number(ai.confidence) || 0));
      let route = ids.includes(ai.route) ? ai.route : null;
      let reason = ai.reason || '';
      if (!route) reason = `AI found no matching route. ${reason}`;
      else if (conf < r.config.minConfidence) { reason = `Low confidence (${Math.round(conf * 100)}%) for ${route}. ${reason}`; route = null; }
      else if (ai.injection_suspected) { reason = `Request tried to instruct the router. ${reason}`; route = null; }
      r.decision = { route, method: route ? 'ai' : 'fallback', confidence: conf, reason, summary: ai.summary || '', extracted: ai.extracted || {}, language: ai.language || '', suggested: ai.route };
    } else {
      r.decision = { route: null, method: 'fallback', confidence: 0, reason: `AI unavailable: ${aiError}`, summary: '', extracted: {}, language: '' };
    }
  }

  const config = r.config;
  delete r.aiRequest;
  r.shouldDispatch = false;

  if (r.status === 'pending') {
    const d = r.decision;
    const routeCfg = d.route ? config.routes.find((x) => x.id === d.route) : null;
    const target = routeCfg || config.fallback;
    const routeId = target.id;
    const dest = target.destination || { type: 'drop' };
    d.route = routeId;
    r.route = routeId;

    const routing = {
      requestId: r.requestId, eventId: r.eventId, route: routeId, method: d.method, confidence: d.confidence,
      source: r.source, receivedAt: r.receivedAt, summary: d.summary, extracted: d.extracted, reason: d.reason,
    };

    if (dest.type === 'drop') {
      r.status = 'dropped';
    } else if (!dest.url) {
      r.status = 'not_configured';
      const st = $getWorkflowStaticData('global');
      if (st.dedupe) delete st.dedupe[r.eventId]; // accept the retry once the URL is set
    } else if (dest.type === 'slack') {
      const isReview = routeId === config.fallback.id;
      r.dispatch = { url: dest.url, method: 'POST', headers: { 'content-type': 'application/json' },
        body: slackCard(r, routeId, isReview ? '🔀 Needs a human: unrouted request' : `📨 New request → ${routeId}`) };
      r.status = 'dispatching';
      r.shouldDispatch = true;
    } else {
      const method = ['POST', 'PUT', 'PATCH'].includes(String(dest.method || 'POST').toUpperCase()) ? String(dest.method || 'POST').toUpperCase() : 'POST';
      r.dispatch = {
        url: dest.url, method,
        headers: { 'content-type': 'application/json', 'x-routed-by': 'intelligent-route-handler', 'x-route': routeId, 'x-request-id': r.requestId, 'x-event-id': r.eventId, ...(dest.headers || {}) },
        body: config.forwardMode === 'raw' ? r.body : { routing, payload: r.body },
      };
      r.status = 'dispatching';
      r.shouldDispatch = true;
    }
    r.routing = routing;
    r.notifySlackUrl = (routeCfg && routeCfg.notifySlackUrl) || '';
    r.httpStatus = 202;
    r.ack = { ok: true, requestId: r.requestId, route: routeId, method: d.method, confidence: Math.round(d.confidence * 100) / 100, status: r.status === 'dispatching' ? 'accepted' : r.status };
  }
  out.push({ json: r });
});

return out;
