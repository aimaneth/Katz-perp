/**
 * Bitmae Transactional Email Service (Cloudflare workerd-compatible, zero Node built-ins)
 *
 * Provider priority:
 *   1. Cloudflare Workers Email Service binding (`env.EMAIL.send(...)`)
 *   2. Resend HTTP API (`env.RESEND_API_KEY` -> POST https://api.resend.com/emails)
 *
 * Failures are captured gracefully so waitlist joins and admin approvals never fail
 * solely because an outbound email provider is unconfigured or temporarily unavailable.
 */

const RESEND_API_URL = 'https://api.resend.com/emails';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveSiteUrl(env = {}) {
  const raw = String(env?.BITMAE_SITE_URL || 'https://bitmae.xyz').trim();
  return (raw || 'https://bitmae.xyz').replace(/\/+$/, '');
}

function renderMonochromeLayout({ eyebrow, headline, leadHtml, detailRows = [], ctaLabel, ctaHref, footerNote }) {
  const rowsHtml = detailRows
    .map(
      ({ label, value, mono = false }) => `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid #1b1e28;color:#71717a;font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;text-transform:uppercase;letter-spacing:0.12em;">${escapeHtml(label)}</td>
          <td align="right" style="padding:10px 0;border-bottom:1px solid #1b1e28;color:#f4f4f5;font-size:13px;font-weight:700;${mono ? 'font-family:ui-monospace,SFMono-Regular,Menlo,monospace;' : 'font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;'}">${escapeHtml(value)}</td>
        </tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background-color:#07080b;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#07080b;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#0f1117;border-radius:18px;padding:32px;">
            <tr>
              <td style="padding-bottom:20px;">
                <span style="display:inline-block;font-size:11px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:0.18em;text-transform:uppercase;color:#a1a1aa;">${escapeHtml(eyebrow)}</span>
                <h1 style="margin:10px 0 12px;font-size:26px;line-height:1.15;font-weight:800;letter-spacing:-0.025em;color:#ffffff;">${escapeHtml(headline)}</h1>
                <p style="margin:0;font-size:14px;line-height:1.6;color:#a1a1aa;">${leadHtml}</p>
              </td>
            </tr>
            ${
              rowsHtml
                ? `<tr>
                    <td style="padding:14px 18px;background-color:#090b10;border-radius:12px;">
                      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rowsHtml}</table>
                    </td>
                  </tr>`
                : ''
            }
            <tr>
              <td style="padding-top:24px;">
                <a href="${escapeHtml(ctaHref)}" style="display:inline-block;background-color:#f4f4f5;color:#09090b;text-decoration:none;font-size:12px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;padding:13px 22px;border-radius:10px;">${escapeHtml(ctaLabel)}</a>
              </td>
            </tr>
            <tr>
              <td style="padding-top:24px;font-size:11px;line-height:1.5;color:#71717a;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">
                ${escapeHtml(footerNote)}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export async function sendTransactionalEmail(env = {}, { to, subject, html, text } = {}) {
  const cleanTo = String(to || '').trim().toLowerCase();
  const cleanSubject = String(subject || '').trim();
  const cleanHtml = String(html || '');
  const cleanText = String(text || '').trim();

  if (!cleanTo || !cleanSubject) {
    return {
      ok: false,
      sent: false,
      skipped: true,
      provider: 'none',
      error: 'Missing recipient or email subject.'
    };
  }

  const fromEmail = String(env?.BITMAE_EMAIL_FROM || 'access@bitmae.xyz').trim();
  const fromName = String(env?.BITMAE_EMAIL_FROM_NAME || 'Bitmae').trim();
  const replyTo = String(env?.BITMAE_EMAIL_REPLY_TO || '').trim();

  if (typeof env?.EMAIL?.send === 'function') {
    try {
      const res = await env.EMAIL.send({
        from: fromName ? { email: fromEmail, name: fromName } : fromEmail,
        to: cleanTo,
        subject: cleanSubject,
        html: cleanHtml,
        text: cleanText,
        ...(replyTo ? { replyTo } : {})
      });
      return {
        ok: true,
        sent: true,
        skipped: false,
        provider: 'cloudflare-email',
        messageId: String(res?.messageId || '')
      };
    } catch (err) {
      return {
        ok: false,
        sent: false,
        skipped: false,
        provider: 'cloudflare-email',
        error: String(err?.message || err || 'Cloudflare Email send failed')
      };
    }
  }

  const resendKey = String(env?.RESEND_API_KEY || '').trim();
  if (resendKey) {
    try {
      const fromHeader = fromName ? `${fromName} <${fromEmail}>` : fromEmail;
      const res = await fetch(RESEND_API_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${resendKey}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          from: fromHeader,
          to: [cleanTo],
          subject: cleanSubject,
          html: cleanHtml,
          text: cleanText,
          ...(replyTo ? { reply_to: replyTo } : {})
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          sent: false,
          skipped: false,
          provider: 'resend',
          error: String(json?.message || json?.error || `Resend HTTP ${res.status}`)
        };
      }
      return {
        ok: true,
        sent: true,
        skipped: false,
        provider: 'resend',
        messageId: String(json?.id || '')
      };
    } catch (err) {
      return {
        ok: false,
        sent: false,
        skipped: false,
        provider: 'resend',
        error: String(err?.message || err || 'Resend API request failed')
      };
    }
  }

  return {
    ok: false,
    sent: false,
    skipped: true,
    provider: 'none',
    error: 'Email delivery not configured (set RESEND_API_KEY or bind Cloudflare send_email EMAIL).'
  };
}

export async function sendWaitlistConfirmationEmail(
  env = {},
  { to, position = 0, priorityScore = 0, referralCode = '', role = 'Trader', monthlyVolumeBand = '$100K' } = {}
) {
  const siteUrl = resolveSiteUrl(env);
  const shareUrl = `${siteUrl}/?wref=${encodeURIComponent(String(referralCode || ''))}`;
  const subject = `Bitmae Waitlist Confirmed — Queue #${Number(position || 0)}`;
  const html = renderMonochromeLayout({
    eyebrow: 'BITMAE // WAITLIST RECEIPT',
    headline: `Queue Position #${Number(position || 0)}`,
    leadHtml:
      'Your Bitmae genesis waitlist profile is recorded. Share your priority link below (+50 priority pts per referred trader) to advance ahead of upcoming cohort waves.',
    detailRows: [
      { label: 'Queue Position', value: `#${Number(position || 0)}`, mono: true },
      { label: 'Priority Score', value: `${Number(priorityScore || 0)} pts`, mono: true },
      { label: 'Profile', value: `${role || 'Trader'} · ${monthlyVolumeBand || '$100K'}` },
      { label: 'Referral Code', value: referralCode || '—', mono: true }
    ],
    ctaLabel: 'Copy / Open Priority Link',
    ctaHref: shareUrl,
    footerNote: `Direct priority link: ${shareUrl}`
  });
  const text = [
    `Bitmae Waitlist Confirmed — Queue #${Number(position || 0)}`,
    '',
    `Priority Score: ${Number(priorityScore || 0)} pts`,
    `Profile: ${role || 'Trader'} · ${monthlyVolumeBand || '$100K'}`,
    `Referral Code: ${referralCode || '—'}`,
    '',
    `Share your priority link (+50 pts per peer): ${shareUrl}`
  ].join('\n');

  return sendTransactionalEmail(env, { to, subject, html, text });
}

export async function sendInviteApprovalEmail(
  env = {},
  { to, code = '', tierLabel = 'PRIME', position = 0 } = {}
) {
  const cleanCode = String(code || '').trim().toUpperCase();
  const cleanTo = String(to || '').trim().toLowerCase();
  const siteUrl = resolveSiteUrl(env);
  const redeemUrl = `${siteUrl}/waitlist?code=${encodeURIComponent(cleanCode)}&email=${encodeURIComponent(cleanTo)}`;
  const subject = `Your Bitmae Mainnet Invite Code: ${cleanCode}`;
  const html = renderMonochromeLayout({
    eyebrow: 'BITMAE // GENESIS ACCESS APPROVED',
    headline: 'Your Private Pass Is Ready.',
    leadHtml:
      'Your Bitmae waitlist application has been approved. Use the button below to auto-fill and unlock the Mainnet trading terminal across 63 perps, Spot swaps, Limit/DCA orders, and xStocks.',
    detailRows: [
      { label: 'Invite Code', value: cleanCode, mono: true },
      { label: 'Cohort Tier', value: String(tierLabel || 'PRIME').toUpperCase(), mono: true },
      ...(Number(position) > 0 ? [{ label: 'Queue Rank', value: `#${Number(position)}`, mono: true }] : [])
    ],
    ctaLabel: 'Unlock Bitmae Terminal',
    ctaHref: redeemUrl,
    footerNote: `Redeem directly at ${redeemUrl}`
  });
  const text = [
    'Your Bitmae Private Pass Is Ready.',
    '',
    `Invite Code: ${cleanCode}`,
    `Cohort Tier: ${String(tierLabel || 'PRIME').toUpperCase()}`,
    ...(Number(position) > 0 ? [`Queue Rank: #${Number(position)}`] : []),
    '',
    `Unlock directly in one click: ${redeemUrl}`
  ].join('\n');

  return sendTransactionalEmail(env, { to: cleanTo, subject, html, text });
}
