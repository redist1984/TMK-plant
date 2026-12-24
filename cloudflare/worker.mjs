// Закрытый сайт завода (docs/cloudflare.md). Вход — Cloudflare Access; Worker сам проверяет подписанный токен Access
// и без него не отдаёт ни одного файла: пока Access не включён или его выключили, сайт закрыт, а не открыт всем.
let keys = null, keysAt = 0;
const b64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const json = s => JSON.parse(new TextDecoder().decode(b64u(s)));

export async function signedIn(req, env, now = Date.now()) {
  const team = (env.ACCESS_TEAM || '').trim(), jwt = req.headers.get('Cf-Access-Jwt-Assertion');
  if (!team || !jwt) return false;
  const [h, p, sig] = jwt.split('.');
  if (!sig) return false;
  try {
    const head = json(h), body = json(p), iss = `https://${team}.cloudflareaccess.com`;
    if (head.alg !== 'RS256' || body.iss !== iss || !(body.exp * 1000 > now)) return false;
    if (env.ACCESS_AUD && ![].concat(body.aud).includes(env.ACCESS_AUD)) return false;
    // ключи команды меняются раз в несколько недель: перечитываются раз в час
    if (!keys || now - keysAt > 3600e3) {
      const r = await fetch(iss + '/cdn-cgi/access/certs');
      if (!r.ok) return false;
      keys = (await r.json()).keys || []; keysAt = now;
    }
    const jwk = keys.find(k => k.kid === head.kid);
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(sig), new TextEncoder().encode(h + '.' + p));
  } catch { return false; }
}
export function _reset() { keys = null; }

// Номер таблицы из ссылки или сам номер (как idOf в montage-parse.js)
const sheetId = s => (String(s || '').match(/\/d\/([\w-]{20,})/) || String(s || '').trim().match(/^([\w-]{20,})$/) || [])[1] || '';

export default {
  async fetch(req, env) {
    if (!await signedIn(req, env)) {
      return new Response('Доступ закрыт: вход через Cloudflare Access не выполнен или не настроен (docs/cloudflare.md).',
        { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
    }
    const u = new URL(req.url), id = sheetId(env.MONTAGE_SHEET);
    // Номер таблицы монтажа не лежит в репозитории: его получают только вошедшие, дальше вкладка «Монтаж»
    // сама читает таблицу раз в 10 минут (docs/montazh.md)
    if (u.pathname === '/montage-source.js' && id) {
      return new Response(`(function(S){if(typeof module!=='undefined'&&module.exports)module.exports=S;else self.MONTAGE_SOURCE=S})({id:'${id}'});\n`,
        { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' } });
    }
    if (u.pathname === '/') { u.pathname = '/index.html'; return env.ASSETS.fetch(new Request(u, req)); }
    return env.ASSETS.fetch(req);
  },
};
