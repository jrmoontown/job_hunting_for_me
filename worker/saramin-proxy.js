/**
 * 사람인 채용공고 검색 프록시 — Cloudflare Worker.
 *
 * 왜 필요한가
 * - 사이트는 GitHub Pages(정적)라서 사람인 API 키를 코드에 넣으면 누구나 볼 수 있다.
 * - 사람인 API는 브라우저에서 바로 부르면 CORS로 막힌다.
 * → 키는 Worker 비밀값(SARAMIN_KEY)에만 두고, 앱은 이 Worker를 거쳐 검색한다.
 *
 * 환경 변수
 * - SARAMIN_KEY      (비밀) 사람인 오픈API access-key
 * - ALLOWED_ORIGINS  쉼표로 구분한 허용 출처. 예) https://jrmoontown.github.io,http://localhost:8000
 *
 * 요청: GET /search?keywords=데이터&loc_cd=101000&sort=pd&start=0&count=20
 * 응답: 사람인 job-search 응답(JSON) 그대로
 */
const API = 'https://oapi.saramin.co.kr/job-search';

// 앱이 넘길 수 있는 검색 조건만 통과시킨다 (access-key 등은 Worker가 채움)
const PASS = [
  'keywords', 'loc_cd', 'loc_mcd', 'job_mid_cd', 'job_cd', 'ind_cd', 'job_type', 'edu_lv',
  'sr', 'stock', 'bbs_gb', 'published', 'published_min', 'deadline', 'sort', 'start', 'count',
];

const CACHE_SECONDS = 600; // 같은 검색은 10분 동안 캐시 — 하루 호출 한도 절약

function corsHeaders(origin, env) {
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : allowed[0] || 'null',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const json = (body, status, headers) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
});

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const cors = corsHeaders(origin, env);
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return json({ code: 405, message: 'GET만 지원해요' }, 405, cors);
    if (url.pathname === '/health') return json({ ok: true, hasKey: Boolean(env.SARAMIN_KEY) }, 200, cors);
    if (url.pathname !== '/search') return json({ code: 404, message: '/search 로 요청해 주세요' }, 404, cors);
    if (!env.SARAMIN_KEY) return json({ code: 1, message: 'Worker에 SARAMIN_KEY가 설정되지 않았어요' }, 500, cors);

    // 허용 목록에 없는 사이트(또는 Origin 없는 직접 호출)는 거절 — 남이 내 키로 호출하는 것을 줄인다
    const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (allowed.length && !allowed.includes(origin)) {
      return json({ code: 403, message: '허용되지 않은 출처예요' }, 403, cors);
    }

    const target = new URL(API);
    for (const k of PASS) {
      const v = url.searchParams.get(k);
      if (v !== null && v !== '') target.searchParams.set(k, v.slice(0, 200));
    }
    const count = Math.min(110, Math.max(1, Number(target.searchParams.get('count')) || 20));
    target.searchParams.set('count', String(count));
    target.searchParams.set('fields', 'posting-date,expiration-date');

    // 캐시 키에는 키를 넣지 않는다
    const cacheKey = new Request(target.toString(), { method: 'GET' });
    const cache = caches.default;
    let res = await cache.match(cacheKey);
    if (!res) {
      target.searchParams.set('access-key', env.SARAMIN_KEY);
      const upstream = await fetch(target.toString(), { headers: { Accept: 'application/json' } });
      const text = await upstream.text();
      res = new Response(text, {
        status: upstream.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${CACHE_SECONDS}` },
      });
      // 정상 응답만 캐시 (에러 응답 {code, message}는 저장하지 않음)
      if (upstream.ok && !/^\s*\{\s*"code"/.test(text)) ctx.waitUntil(cache.put(cacheKey, res.clone()));
    }
    const out = new Response(res.body, res);
    Object.entries(cors).forEach(([k, v]) => out.headers.set(k, v));
    return out;
  },
};
