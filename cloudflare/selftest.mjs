// Проверка входа на закрытом сайте: без подписанного токена Access не отдаётся ничего. node cloudflare/selftest.mjs
import assert from 'node:assert/strict';
import worker, { _reset } from './worker.mjs';

const pair = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: 'k1' };
globalThis.fetch = async () => Response.json({ keys: [jwk] });

const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
async function token(over = {}) {
  const data = enc({ alg: 'RS256', kid: 'k1' }) + '.' +
    enc({ iss: 'https://team.cloudflareaccess.com', exp: Date.now() / 1000 + 600, email: 'a@b.c', ...over });
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(data));
  return data + '.' + Buffer.from(sig).toString('base64url');
}
const ID = 'A'.repeat(33);
const env = { ACCESS_TEAM: 'team', MONTAGE_SHEET: `https://docs.google.com/spreadsheets/d/${ID}/edit`,
  ASSETS: { fetch: async r => new Response('файл ' + new URL(r.url).pathname) } };
const get = (path, jwt, e = env) => worker.fetch(new Request('https://site' + path,
  jwt ? { headers: { 'Cf-Access-Jwt-Assertion': jwt } } : {}), e);

_reset();
const good = await token();
for (const path of ['/', '/scheme.html', '/montage-source.js', '/docs_pdf/a.pdf']) assert.equal((await get(path)).status, 403, path);
assert.equal((await get('/', good, { ...env, ACCESS_TEAM: '' })).status, 403, 'команда не задана');
assert.equal((await get('/', await token({ exp: 1 }))).status, 403, 'просрочен');
assert.equal((await get('/', await token({ iss: 'https://other.cloudflareaccess.com' }))).status, 403, 'чужая команда');
assert.equal((await get('/', good.slice(0, -4) + 'AAAA')).status, 403, 'подпись');
assert.equal((await get('/', 'a.b.c')).status, 403, 'мусор');
assert.equal(await (await get('/', good)).text(), 'файл /index.html');
assert.match(await (await get('/montage-source.js', good)).text(), new RegExp(`\\{id:'${ID}'\\}`));
assert.equal(await (await get('/montage-source.js', good, { ...env, MONTAGE_SHEET: '' })).text(), 'файл /montage-source.js');
console.log('cloudflare: вход и номер таблицы — ок');
