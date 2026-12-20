// Test af api/garmin.js med en falsk Garmin (global fetch udskiftes). Kør: node test/garmin.test.js
const assert = require('assert');
const handler = require('../api/garmin.js');
const ORIGIN = 'https://thomaswolfsberg.github.io';

function mkRes() {
  const r = { code: 0, headers: {}, body: undefined, ended: false };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.status = c => { r.code = c; return r; };
  r.json = o => { r.body = o; r.ended = true; return r; };
  r.end = b => { r.body = b; r.ended = true; return r; };
  return r;
}
async function kald(body, { origin = ORIGIN, method = 'POST' } = {}) {
  const res = mkRes();
  await handler({ method, headers: origin ? { origin } : {}, body }, res);
  return res;
}
let kaldte = [];
function falskGarmin(svar) {
  kaldte = [];
  global.fetch = async (url, opt) => {
    kaldte.push({ url, opt });
    const u = new URL(url);
    for (const [m, f] of svar) if (u.pathname.includes(m)) return f(u, opt);
    throw new Error('uventet adresse ' + url);
  };
}
const tokenOk = ['/personalapitoken-service', () => new Response(JSON.stringify({ access_token: 'TOK' }), { status: 200 })];
const tests = [];
const t = (navn, f) => tests.push([navn, f]);

t('afviser anden origin og andre metoder', async () => {
  falskGarmin([]);
  assert.strictEqual((await kald({ key: 'k', handling: 'liste', fra: '2026-12-01', til: '2026-12-14' }, { origin: 'https://evil.example' })).code, 403);
  assert.strictEqual((await kald({}, { method: 'GET' })).code, 405);
  assert.strictEqual(kaldte.length, 0);
});
t('OPTIONS fra rigtig origin', async () => {
  const r = await kald(null, { method: 'OPTIONS' });
  assert.strictEqual(r.code, 204);
  assert.strictEqual(r.headers['access-control-allow-origin'], ORIGIN);
});
t('validerer input', async () => {
  falskGarmin([]);
  assert.deepStrictEqual((await kald({ handling: 'liste' })).body, { fejl: 'nøgle mangler' });
  assert.deepStrictEqual((await kald({ key: 'k', handling: 'andet' })).body, { fejl: 'handling' });
  assert.deepStrictEqual((await kald({ key: 'k', handling: 'liste', fra: '2026-12-01', til: '2026-12-15' })).body, { fejl: 'periode for lang' });
  assert.deepStrictEqual((await kald({ key: 'k', handling: 'liste', fra: '2026-12-10', til: '2026-12-01' })).body, { fejl: 'periode' });
  assert.deepStrictEqual((await kald({ key: 'k', handling: 'aktivitet', id: '12a' })).body, { fejl: 'id' });
  assert.deepStrictEqual((await kald({ key: 'k', handling: 'fil', id: '../x' })).body, { fejl: 'id' });
  assert.deepStrictEqual((await kald({ key: 'k', handling: 'fil', id: 123 })).body, { fejl: 'id' });
  assert.strictEqual(kaldte.length, 0);
});
t('nøgle afvist', async () => {
  falskGarmin([['/personalapitoken-service', () => new Response('nej', { status: 401 })]]);
  const r = await kald({ key: 'k', handling: 'aktivitet', id: '5' });
  assert.strictEqual(r.code, 401);
  assert.strictEqual(r.body.fejl, 'nøgle afvist');
  assert.strictEqual(kaldte[0].opt.headers.Authorization, 'ApiKey k');
});
t('liste: 14 dage, sider', async () => {
  const side1 = Array.from({ length: 50 }, (_, i) => ({ activityId: i }));
  falskGarmin([tokenOk, ['/activitylist-service', u => new Response(JSON.stringify(u.searchParams.get('start') === '0' ? side1 : [{ activityId: 99 }]), { status: 200 })]]);
  const r = await kald({ key: 'k', handling: 'liste', fra: '2026-12-07', til: '2026-12-20' });
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.body.sider.length, 2);
  assert.strictEqual(JSON.parse(r.body.sider[1].svar)[0].activityId, 99);
  assert.ok(kaldte[1].url.endsWith('/activitylist-service/activities/search/activities?start=0&limit=50&startDate=2026-12-07&endDate=2026-12-20'));
  assert.strictEqual(kaldte[1].opt.headers.Authorization, 'Bearer TOK');
  assert.strictEqual(r.body.ufaerdig, false);
});
t('aktivitet: svar uændret som tekst', async () => {
  const txt = '{"activityId":7,"summaryDTO":{"averageHR":141.0}}';
  falskGarmin([tokenOk, ['/activity-service/activity/7', () => new Response(txt, { status: 200 })]]);
  const r = await kald({ key: 'k', handling: 'aktivitet', id: '7' });
  assert.strictEqual(r.body.status, 200);
  assert.strictEqual(r.body.svar, txt);
});
t('fil: sendes byte for byte', async () => {
  const bytes = new Uint8Array(256); for (let i = 0; i < 256; i++) bytes[i] = i;
  falskGarmin([tokenOk, ['/download-service/files/activity/8', (u, opt) => {
    assert.ok(opt.headers.Accept.includes('application/zip'));
    return new Response(bytes, { status: 200, headers: { 'content-type': 'application/x-zip-compressed' } });
  }]]);
  const r = await kald({ key: 'k', handling: 'fil', id: '8' });
  assert.strictEqual(r.code, 200);
  assert.ok(Buffer.isBuffer(r.body));
  assert.deepStrictEqual([...r.body], [...bytes]);
  assert.strictEqual(r.headers['content-type'], 'application/x-zip-compressed');
});
t('fil: fejl hos Garmin', async () => {
  falskGarmin([tokenOk, ['/download-service', () => new Response('ikke fundet', { status: 404 })]]);
  const r = await kald({ key: 'k', handling: 'fil', id: '9' });
  assert.strictEqual(r.code, 502);
  assert.strictEqual(r.body.garminStatus, 404);
});

(async () => {
  let ok = 0;
  for (const [navn, f] of tests) {
    try { await f(); ok++; console.log('OK   ' + navn); } catch (e) { console.log('FEJL ' + navn + ': ' + e.message); }
  }
  console.log(`${ok} af ${tests.length} test bestået`);
  process.exit(ok === tests.length ? 0 : 1);
})();
