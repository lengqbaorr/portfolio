// Vercel serverless function: POST /api/contact
// Sends the "Start a conversation" form to my Gmail inbox via Gmail SMTP.
// Required env vars (Vercel → Project → Settings → Environment Variables):
//   GMAIL_USER          the Gmail address that sends the notification (e.g. lnqbao25@gmail.com)
//   GMAIL_APP_PASSWORD  a 16-character Google App Password for that account (not the normal password)
// Optional:
//   CONTACT_TO          where notifications go (defaults to GMAIL_USER)
import nodemailer from 'nodemailer';

const LIMITS = { name: 100, email: 200, message: 5000 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// shortcut: in-memory rate limit is per warm instance only; move to Upstash/KV if spam becomes a problem
const hits = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 5;

function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > MAX_PER_WINDOW;
}

const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function validate(body) {
  const b = body && typeof body === 'object' ? body : {};
  // honeypot: real visitors never see or fill this field
  if (typeof b.company === 'string' && b.company.trim() !== '') return { spam: true };
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  const email = typeof b.email === 'string' ? b.email.trim() : '';
  const message = typeof b.message === 'string' ? b.message.trim() : '';
  if (!name || !email || !message) return { error: 'Please fill in your name, email and message.' };
  if (name.length > LIMITS.name || email.length > LIMITS.email || message.length > LIMITS.message)
    return { error: 'That message is a bit too long.' };
  if (!EMAIL_RE.test(email)) return { error: 'Please enter a valid email address.' };
  return { data: { name, email, message } };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (rateLimited(ip)) return res.status(429).json({ ok: false, error: 'Too many messages, please try again later.' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const v = validate(body);
  if (v.spam) return res.status(200).json({ ok: true }); // pretend success to bots
  if (v.error) return res.status(400).json({ ok: false, error: v.error });

  const { GMAIL_USER, GMAIL_APP_PASSWORD, CONTACT_TO } = process.env;
  if (!GMAIL_USER || !GMAIL_APP_PASSWORD) {
    console.error('contact: GMAIL_USER / GMAIL_APP_PASSWORD are not set');
    return res.status(500).json({ ok: false, error: 'Email is not configured yet.' });
  }

  const { name, email, message } = v.data;
  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD },
  });

  try {
    await transporter.sendMail({
      from: `"Portfolio contact" <${GMAIL_USER}>`,
      to: CONTACT_TO || GMAIL_USER,
      replyTo: { name, address: email },
      subject: `New message from ${name} — portfolio`,
      text: `Name: ${name}\nEmail: ${email}\n\n${message}`,
      html:
        `<p><strong>Name:</strong> ${escapeHtml(name)}<br><strong>Email:</strong> ${escapeHtml(email)}</p>` +
        `<p style="white-space:pre-wrap">${escapeHtml(message)}</p>` +
        `<p style="color:#777;font-size:12px">Sent from the contact form on your portfolio. Reply to this email to answer ${escapeHtml(name)} directly.</p>`,
    });
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('contact: sendMail failed', err && err.message);
    return res.status(502).json({ ok: false, error: 'Could not send right now, please email me directly.' });
  }
}
