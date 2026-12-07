import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler, { validate } from '../api/contact.js';

function mockRes() {
  const r = { statusCode: 200, headers: {}, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  return r;
}
const req = (body, method = 'POST', ip = '1.1.1.1') => ({ method, body, headers: { 'x-forwarded-for': ip } });

test('validate: accepts a normal message', () => {
  const v = validate({ name: 'An', email: 'an@example.com', message: 'Hello' });
  assert.deepEqual(v.data, { name: 'An', email: 'an@example.com', message: 'Hello' });
});
test('validate: rejects missing fields, bad email, over-long input', () => {
  assert.ok(validate({ name: '', email: 'a@b.co', message: 'x' }).error);
  assert.ok(validate({ name: 'A', email: 'not-an-email', message: 'x' }).error);
  assert.ok(validate({ name: 'A', email: 'a@b.co', message: 'x'.repeat(5001) }).error);
});
test('validate: honeypot marks spam', () => {
  assert.equal(validate({ name: 'A', email: 'a@b.co', message: 'x', company: 'ACME' }).spam, true);
});
test('handler: GET is 405', async () => {
  const r = mockRes(); await handler(req({}, 'GET'), r); assert.equal(r.statusCode, 405);
});
test('handler: invalid body is 400', async () => {
  const r = mockRes(); await handler(req({ name: 'A' }, 'POST', '2.2.2.2'), r); assert.equal(r.statusCode, 400);
});
test('handler: spam gets a fake 200 and sends nothing', async () => {
  const r = mockRes(); await handler(req({ name: 'A', email: 'a@b.co', message: 'x', company: 'bot' }, 'POST', '3.3.3.3'), r);
  assert.equal(r.statusCode, 200); assert.equal(r.body.ok, true);
});
test('handler: missing env is a clear 500', async () => {
  delete process.env.GMAIL_USER; delete process.env.GMAIL_APP_PASSWORD;
  const r = mockRes(); await handler(req(JSON.stringify({ name: 'A', email: 'a@b.co', message: 'hi' }), 'POST', '4.4.4.4'), r);
  assert.equal(r.statusCode, 500); assert.match(r.body.error, /not configured/);
});
test('handler: rate limit kicks in after 5 messages from one IP', async () => {
  let last;
  for (let i = 0; i < 6; i++) { last = mockRes(); await handler(req({ name: '' }, 'POST', '9.9.9.9'), last); }
  assert.equal(last.statusCode, 429);
});
