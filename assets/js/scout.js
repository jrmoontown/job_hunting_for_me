/**
 * 채용공고 검색 — 사람인 오픈API(프록시 경유) 호출과 코드표.
 * 화면은 views/scout.js. 키는 Cloudflare Worker(worker/saramin-proxy.js)에만 있다.
 */
import { getSettings } from './store.js';

/** 사람인 1차 지역 코드 (국내만) */
export const LOCATIONS = [
  ['', '전국'], ['101000', '서울'], ['102000', '경기'], ['108000', '인천'], ['106000', '부산'],
  ['104000', '대구'], ['103000', '광주'], ['105000', '대전'], ['107000', '울산'], ['118000', '세종'],
  ['109000', '강원'], ['114000', '충북'], ['115000', '충남'], ['113000', '전북'], ['112000', '전남'],
  ['111000', '경북'], ['110000', '경남'], ['116000', '제주'],
];

/** 근무형태 — 자주 쓰는 것만 */
export const JOB_TYPES = [
  ['', '전체'], ['1', '정규직'], ['2,10', '계약직'], ['4,11', '인턴'],
];

/** 정렬 */
export const SORTS = [
  ['pd', '최신순'], ['da', '마감 임박순'], ['rc', '조회 많은순'], ['ac', '지원 많은순'],
];

/** 경력 — API에 경력 조건이 없어 받아온 결과에서 거른다 */
export const EXPERIENCES = [
  ['', '전체'], ['new', '신입 가능'], ['career', '경력'],
];

/** 저장함 상태 */
export const POSTING_STATUSES = {
  interest: { label: '관심', tone: 'blue' },
  review: { label: '검토 중', tone: 'amber' },
  sent: { label: '지원 예정', tone: 'green' },
  pass: { label: '패스', tone: '' },
};
export const POSTING_STATUS_ORDER = ['interest', 'review', 'sent', 'pass'];

export const proxyUrl = () => (getSettings().scoutProxyUrl || '').trim().replace(/\/+$/, '');
export const isScoutReady = () => Boolean(proxyUrl());

const ERR = {
  1: '사람인 키가 없어요. Worker에 SARAMIN_KEY를 넣어 주세요.',
  2: '사람인 키가 올바르지 않아요.',
  3: '검색 조건이 올바르지 않아요.',
  4: '오늘 검색 한도를 다 썼어요. 내일 다시 시도해 주세요.',
  403: '이 사이트 주소가 Worker의 ALLOWED_ORIGINS에 없어요.',
};

const ymd = (ts) => {
  if (!ts) return '';
  const d = new Date(Number(ts) * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** 사람인 응답의 공고 하나를 앱에서 쓰는 모양으로 */
export function normalizeJob(j) {
  const pos = j.position || {};
  const exp = pos['experience-level'] || {};
  const closeCode = String(j['close-type']?.code ?? '1');
  // 상시·채용시 마감은 만료일이 아주 먼 날짜로 오므로 마감일로 쓰지 않는다
  const deadline = closeCode === '1' ? ymd(j['expiration-timestamp']) : '';
  const tidy = (s) => String(s || '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&').trim();
  return {
    source: 'saramin',
    sourceId: `saramin:${j.id}`,
    url: j.url || '',
    company: tidy(j.company?.detail?.name),
    title: tidy(pos.title),
    location: tidy(pos.location?.name).replace(/\s*>\s*/g, ' ').split(',').slice(0, 2).join(', '),
    jobType: tidy(pos['job-type']?.name),
    experience: tidy(exp.name),
    expCode: String(exp.code ?? ''),
    education: tidy(pos['required-education-level']?.name),
    salary: tidy(j.salary?.name),
    keyword: tidy(j.keyword),
    deadline,
    closeType: tidy(j['close-type']?.name),
    postedAt: ymd(j['posting-timestamp']),
    active: String(j.active) !== '0',
  };
}

/** 경력 필터 — 1 신입, 2 경력, 3 신입·경력, 0 경력무관 */
export function matchExperience(job, exp) {
  if (!exp) return true;
  if (exp === 'new') return ['1', '3', '0'].includes(job.expCode);
  if (exp === 'career') return ['2', '3', '0'].includes(job.expCode);
  return true;
}

/**
 * 검색. params: { keywords, loc, jobType, sort, start(0부터 시작하는 페이지 번호) }
 * 반환: { jobs: [...], total, start, count }
 */
export async function searchSaramin(params, { signal } = {}) {
  const base = proxyUrl();
  if (!base) throw new Error('검색 서버 주소가 설정되지 않았어요.');
  const q = new URLSearchParams();
  if (params.keywords) q.set('keywords', params.keywords.trim());
  if (params.loc) q.set('loc_cd', params.loc);
  if (params.jobType) q.set('job_type', params.jobType);
  q.set('sort', params.sort || 'pd');
  q.set('start', String(params.start || 0));
  q.set('count', String(params.count || 30));
  let res;
  try {
    res = await fetch(`${base}/search?${q}`, { signal });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error('검색 서버에 연결하지 못했어요. 주소를 확인해 주세요.');
  }
  let data;
  try { data = await res.json(); } catch { throw new Error(`검색 서버 응답을 읽지 못했어요 (${res.status})`); }
  if (data && data.code !== undefined && !data.jobs) {
    throw new Error(ERR[data.code] || data.message || '검색 중 오류가 났어요.');
  }
  const jobs = data?.jobs || {};
  const list = Array.isArray(jobs.job) ? jobs.job : jobs.job ? [jobs.job] : [];
  return {
    jobs: list.map(normalizeJob).filter((x) => x.active),
    total: Number(jobs.total) || 0,
    start: Number(jobs.start) || 0,
    count: Number(jobs.count) || list.length,
  };
}

/** 프록시 연결 확인 */
export async function checkProxy(url) {
  const base = String(url || '').trim().replace(/\/+$/, '');
  const res = await fetch(`${base}/health`);
  const data = await res.json();
  if (!data.ok) throw new Error('응답이 올바르지 않아요.');
  if (!data.hasKey) throw new Error('Worker에 SARAMIN_KEY가 아직 없어요.');
  return true;
}
