// Cloudflare Worker handler: POST /api/opportunity
// Protected by Cloudflare Turnstile, honeypot/timing traps, AI + heuristic solicitation filtering,
// 24-hour SECURITY_BANS KV IP/email/domain banning, and Cloudflare Email Sending (env.EMAIL).

import { evaluateEmailTrap } from '../honeypot/src/index.js';

export const CRAIG_OPPORTUNITY_EMAIL_TRAP_CONFIG = {
  siteName: 'Craig Brothers',
  siteDomain: 'craigbrothers.com',
  cookieName: '__cb_studio_override',
  tokenPrefix: 'cb_ovr',
  banOnTrap: true,
  logToKv: true,
  topicDescription:
    'Career, recruiting, hiring manager, consulting, contract, and networking inquiries for Craig Brothers (Senior Systems Engineer, Infrastructure Architect, and former Director of Systems Engineering in Stephentown, NY). Genuine messages from recruiters, hiring managers, engineering leaders, referrals, or peers about full-time roles, architecture/infrastructure positions, consulting, or professional connections are on_topic. Unsolicited commercial pitches, SEO, digital marketing, web design, lead generation, directory listings, vendor sales, and unrelated business services are solicitation or off_topic.',
  topicKeywords: [
    'role',
    'position',
    'opportunity',
    'opportunities',
    'hiring',
    'recruiter',
    'recruiting',
    'interview',
    'resume',
    'candidate',
    'systems engineer',
    'infrastructure',
    'architect',
    'director',
    'devops',
    'cloud',
    'linux',
    'windows',
    'vmware',
    'azure',
    'automation',
    'security',
    'powershell',
    'python',
    'kubernetes',
    'docker',
    'remote',
    'hybrid',
    'onsite',
    'salary',
    'compensation',
    'contract',
    'consulting',
    'team',
    'engineering',
    'kitware',
    'lockheed',
    'referral',
    'craig',
    'stephentown',
    'capital district'
  ]
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });

const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const clean = (s, max = 2000) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const LABELS = {
  name: 'Name',
  email: 'Email',
  company: 'Company / Organization',
  opportunity_type: 'Opportunity Type',
  message: 'Message'
};

function buildEmail(fields, subject) {
  const rows = Object.keys(LABELS).filter(k => fields[k]);
  const text = rows.map(k => `${LABELS[k]}: ${String(fields[k]).trim()}`).join('\n');
  const html = `<table cellpadding="6" style="font:15px/1.4 Arial,sans-serif">${rows
    .map(k => `<tr><td><b>${esc(LABELS[k])}</b></td><td>${esc(fields[k]).replace(/\n/g, '<br>')}</td></tr>`)
    .join('')}</table><p style="font:13px Arial;color:#666">Sent from the www.craigbrothers.com Opportunities form.</p>`;
  return { subject, text, html };
}

export async function onRequestPost({ request, env = {} }) {
  const data = await request.json().catch(() => null);
  if (!data || typeof data !== 'object') {
    return json({ ok: false, error: 'Invalid request.' }, 400);
  }

  const {
    ['cf-turnstile-response']: token,
    botcheck,
    _startedAt,
    name,
    email,
    company,
    opportunity_type,
    message
  } = data;

  const fields = {
    name: clean(name, 120),
    email: clean(email, 160),
    company: clean(company, 140),
    opportunity_type: clean(opportunity_type, 80),
    message: String(message ?? '').trim().slice(0, 4000)
  };

  const subject = `Opportunity Inquiry: ${fields.name || 'Visitor'}${fields.company ? ` (${fields.company})` : ''}`;

  if (botcheck) {
    await evaluateEmailTrap({
      request,
      env,
      submission: { ...fields, botcheck: true, subject },
      options: CRAIG_OPPORTUNITY_EMAIL_TRAP_CONFIG
    });
    return json({ ok: true });
  }

  if (env.TURNSTILE_SECRET) {
    const expectedHostnames = new Set(
      String(env.TURNSTILE_HOSTNAMES || 'www.craigbrothers.com,stage.craigbrothers.com')
        .split(',')
        .map(h => h.trim().toLowerCase())
        .filter(Boolean)
    );

    if (typeof token !== 'string' || token.length === 0 || token.length > 2048 || expectedHostnames.size === 0) {
      return json({ ok: false, error: 'Verification failed. Please complete the security check and try again.' }, 403);
    }

    const params = new URLSearchParams({
      secret: env.TURNSTILE_SECRET,
      response: token
    });
    const ip = request.headers.get('CF-Connecting-IP');
    if (ip) params.set('remoteip', ip);

    let result;
    try {
      const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(10_000),
        body: params
      });
      if (!r.ok) throw new Error(`siteverify ${r.status}`);
      result = await r.json();
    } catch {
      return json({ ok: false, error: 'Verification failed. Please try again.' }, 403);
    }

    const returnedHostname = String(result.hostname || '').toLowerCase();
    if (
      !result ||
      !result.success ||
      (result.action && result.action !== 'opportunity') ||
      (returnedHostname && !expectedHostnames.has(returnedHostname))
    ) {
      return json({ ok: false, error: 'Verification failed. Please try again.' }, 403);
    }
  }

  if (!fields.name || !fields.email || !fields.message) {
    return json({ ok: false, error: 'Name, email, and message are required.' }, 400);
  }
  if (!EMAIL_RE.test(fields.email)) {
    return json({ ok: false, error: 'Please enter a valid email address.' }, 400);
  }

  const trap = await evaluateEmailTrap({
    request,
    env,
    submission: { ...fields, subject, startedAt: _startedAt },
    options: CRAIG_OPPORTUNITY_EMAIL_TRAP_CONFIG
  });
  if (trap.trapped) {
    console.warn(
      'email_trap_triggered',
      JSON.stringify({
        source: trap.source,
        score: trap.score,
        reasons: trap.reasons,
        banned: trap.banned,
        bannedEmail: trap.bannedEmail,
        bannedDomain: trap.bannedDomain
      })
    );
    return json({ ok: true });
  }

  if (env.EMAIL && env.MAIL_TO) {
    try {
      const msg = buildEmail(fields, subject);
      await env.EMAIL.send({
        to: [{ email: env.MAIL_TO, name: 'Craig Brothers' }],
        from: { email: env.MAIL_FROM || 'website@craigbrothers.com', name: 'craigbrothers.com Opportunities' },
        replyTo: { email: fields.email, name: fields.name },
        subject: msg.subject,
        text: msg.text,
        html: msg.html
      });
      return json({ ok: true });
    } catch (err) {
      console.error('send_email failed', err && err.code, err && err.message);
      return json({ ok: false, error: 'Delivery failed. Please email craig@craigbrothers.com directly.' }, 502);
    }
  }

  return json({ ok: false, error: 'Form delivery is not configured.' }, 500);
}
