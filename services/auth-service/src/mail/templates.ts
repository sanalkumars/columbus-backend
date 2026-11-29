export interface MailContent {
  subject: string;
  html: string;
  text: string;
}

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function layout(title: string, body: string): string {
  return `<!doctype html>
<html><body style="font-family:Arial,sans-serif;background:#f6f7f9;padding:24px">
  <div style="max-width:480px;margin:auto;background:#ffffff;border-radius:8px;padding:24px">
    <h2 style="margin-top:0">${title}</h2>
    ${body}
    <p style="color:#888;font-size:12px;margin-top:24px">Columbus</p>
  </div>
</body></html>`;
}

function button(link: string, label: string): string {
  return `<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none">${label}</a></p>
    <p style="color:#666;font-size:13px">Or copy this link into your browser:<br>${escapeHtml(link)}</p>`;
}

export function otpEmail(name: string, code: string, ttlMinutes: number): MailContent {
  return {
    subject: `Your Columbus verification code: ${code}`,
    html: layout(
      'Verify your email',
      `<p>Hi ${escapeHtml(name)},</p>
       <p>Your verification code is:</p>
       <p style="font-size:32px;letter-spacing:6px;font-weight:bold">${code}</p>
       <p>It expires in ${ttlMinutes} minutes. If you did not sign up, ignore this email.</p>`,
    ),
    text: `Hi ${name},\n\nYour Columbus verification code is ${code}. It expires in ${ttlMinutes} minutes.\nIf you did not sign up, ignore this email.`,
  };
}

export function inviteEmail(
  name: string,
  orgName: string,
  link: string,
  ttlHours: number,
): MailContent {
  return {
    subject: `You have been invited to ${orgName} on Columbus`,
    html: layout(
      `Join ${escapeHtml(orgName)}`,
      `<p>Hi ${escapeHtml(name)},</p>
       <p>You have been invited to join <b>${escapeHtml(orgName)}</b> on Columbus. Set your password to get started.</p>
       ${button(link, 'Set your password')}
       <p>This link works once and expires in ${ttlHours} hours.</p>`,
    ),
    text: `Hi ${name},\n\nYou have been invited to join ${orgName} on Columbus.\nSet your password here (works once, expires in ${ttlHours} hours):\n${link}`,
  };
}

export function passwordResetEmail(name: string, link: string, ttlHours: number): MailContent {
  return {
    subject: 'Reset your Columbus password',
    html: layout(
      'Reset your password',
      `<p>Hi ${escapeHtml(name)},</p>
       <p>We received a request to reset your password.</p>
       ${button(link, 'Choose a new password')}
       <p>This link works once and expires in ${ttlHours} hours. If you did not ask for this, ignore this email.</p>`,
    ),
    text: `Hi ${name},\n\nReset your Columbus password here (works once, expires in ${ttlHours} hours):\n${link}\nIf you did not ask for this, ignore this email.`,
  };
}