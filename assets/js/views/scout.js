/**
 * 채용공고 — 사람인 검색 / 저장함 두 화면.
 * 저장한 공고는 "지원 예정으로 보내기"로 취준 › 공고에 넘긴다.
 */
import {
  getPostings, getPosting, findPostingBySource, addPosting, updatePosting, deletePosting,
  getSearches, addSearch, deleteSearch, getJob, getJobs, addJob,
  getSettings, persistSettings, ddayOf, ddayLabel, fmtDate,
} from '../store.js';
import { esc, icons, openSheet, closeSheet, confirmSheet, toast } from '../ui.js';
import { scheduleSync } from '../sync.js';
import {
  LOCATIONS, JOB_TYPES, SORTS, EXPERIENCES, POSTING_STATUSES, POSTING_STATUS_ORDER,
  isScoutReady, searchSaramin, matchExperience, checkProxy,
} from '../scout.js';

export const SCOUT_SUBS = ['search', 'saved'];
const SUB_LABEL = { search: '검색', saved: '저장함' };
let sub = 'search';

/** 검색 화면 상태 — 탭을 오가도 결과가 남아 있도록 모듈에 둔다 */
const form = { keywords: '', loc: '', jobType: '', sort: 'pd', exp: '' };
const result = { jobs: [], total: 0, page: 0, loading: false, error: '', searched: false };
let controller = null;
const PAGE_SIZE = 30;

/** 저장함 상태 */
let savedFilter = 'active'; // active | interest | review | sent | pass | all
let savedQuery = '';

export const scoutSub = () => sub;

export function scoutStats() {
  const list = getPostings();
  const active = list.filter((x) => x.status === 'interest' || x.status === 'review');
  const soon = active.filter((x) => { const d = ddayOf(x.deadline); return d !== null && d >= 0 && d <= 3; });
  return { total: list.length, active: active.length, soon: soon.length };
}

export function renderScout(root, ctx = {}) {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  if (q.get('v') && SCOUT_SUBS.includes(q.get('v'))) { sub = q.get('v'); history.replaceState(null, '', '#/scout'); }
  const st = scoutStats();
  root.innerHTML = `
    <div class="segmented" role="tablist" aria-label="채용공고 메뉴">
      ${SCOUT_SUBS.map((k) => `<button class="segmented__item" role="tab" aria-selected="${k === sub}" data-sub="${k}">${SUB_LABEL[k]}${k === 'saved' && st.active ? `<span class="segmented__badge">${st.active}</span>` : ''}</button>`).join('')}
    </div>
    <div id="scoutBody"></div>`;
  root.querySelectorAll('[data-sub]').forEach((b) => b.addEventListener('click', () => { sub = b.dataset.sub; renderScout(root, ctx); }));
  const body = root.querySelector('#scoutBody');
  if (sub === 'search') renderSearch(body, root, ctx);
  else renderSaved(body, ctx);
}

/* ------------------------------------------------------------------ */
/* 공통 — 공고 카드                                                     */
/* ------------------------------------------------------------------ */
function deadlineHTML(x) {
  if (!x.deadline) return x.closeType ? `<span class="job-card__date">${esc(x.closeType)}</span>` : '';
  const d = ddayOf(x.deadline);
  let cls = 'job-card__dday--far';
  if (d !== null && d <= 2) cls = 'job-card__dday--soon';
  else if (d !== null && d <= 5) cls = 'job-card__dday--near';
  return `${d !== null && d >= 0 ? `<span class="job-card__dday ${cls}">${ddayLabel(x.deadline)}</span>` : '<span class="badge badge--amber">마감 지남</span>'}
    <span class="job-card__date">${fmtDate(x.deadline)} 마감</span>`;
}

function postingCardHTML(x, { saved = null, showStatus = false } = {}) {
  const isSaved = Boolean(saved);
  const st = showStatus ? POSTING_STATUSES[x.status] : null;
  const tags = [x.experience, x.jobType].filter(Boolean);
  const meta2 = [x.location, x.education, x.salary && !/회사내규/.test(x.salary) ? x.salary : ''].filter(Boolean);
  return `
  <article class="job-card scout-card ${x.status === 'pass' ? 'job-card--done' : ''}" data-key="${esc(x.id || x.sourceId)}">
    <button class="job-card__main" data-act="open" aria-label="${esc(x.company)} 공고 보기">
      <div class="job-card__top">
        <span class="job-card__company">${esc(x.company || '회사 이름 없음')}</span>
        ${st ? `<span class="badge ${st.tone ? `badge--${st.tone}` : ''}">${st.label}</span>` : ''}
        ${tags.map((t) => `<span class="badge">${esc(t)}</span>`).join('')}
      </div>
      ${x.title ? `<p class="job-card__position scout-card__title">${esc(x.title)}</p>` : ''}
      ${meta2.length ? `<p class="scout-card__sub">${esc(meta2.join(' · '))}</p>` : ''}
      <div class="job-card__meta">${deadlineHTML(x)}${showStatus && x.memo ? `<span class="job-card__date">· ${esc(x.memo.slice(0, 30))}</span>` : ''}</div>
    </button>
    <div class="job-card__side">
      <button class="star-btn scout-save" data-act="save" aria-pressed="${isSaved}" aria-label="${isSaved ? '저장 취소' : '저장'}">
        ${isSaved ? icons.bookmarkFill : icons.bookmark}
      </button>
      ${x.url ? `<a class="link-btn" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" aria-label="공고 원문 열기">${icons.external}</a>` : ''}
    </div>
  </article>`;
}

/* ------------------------------------------------------------------ */
/* 검색                                                                */
/* ------------------------------------------------------------------ */
const opt = (list, val) => list.map(([v, l]) => `<option value="${v}" ${v === val ? 'selected' : ''}>${l}</option>`).join('');

function renderSearch(el, root, ctx) {
  if (!isScoutReady()) {
    el.innerHTML = `
      <div class="card"><div class="empty">
        <span class="empty__icon">${icons.search}</span>
        <p class="empty__title">사람인 검색을 연결해 주세요</p>
        <p class="empty__desc">사람인 API 키를 숨겨 주는 검색 서버(Cloudflare Worker) 주소를 한 번만 넣으면 여기서 바로 공고를 찾을 수 있어요. 방법은 README의 "채용공고 검색 연결"에 있어요.</p>
        <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;justify-content:center">
          <button class="btn btn--primary btn--sm" data-act="setup">${icons.key}검색 서버 연결</button>
          <button class="btn btn--neutral btn--sm" data-act="manual">${icons.plus}직접 저장</button>
        </div>
      </div></div>`;
    el.querySelector('[data-act="setup"]').addEventListener('click', () => openScoutSetup(() => renderScout(root, ctx)));
    el.querySelector('[data-act="manual"]').addEventListener('click', () => openPostingForm());
    return;
  }

  const searches = getSearches();
  const shown = result.jobs.filter((j) => matchExperience(j, form.exp));
  const hidden = result.jobs.length - shown.length;
  const more = result.searched && (result.page + 1) * PAGE_SIZE < result.total;

  el.innerHTML = `
    <form class="quick-add" id="scoutForm" style="margin-bottom:10px" role="search">
      <input class="input" id="scoutKw" name="keywords" placeholder="직무 · 기업 · 키워드 (예: 데이터 분석)" value="${esc(form.keywords)}" autocomplete="off" aria-label="검색어" enterkeyhint="search" />
      <button class="quick-add__btn" type="submit" aria-label="검색">${icons.search}</button>
    </form>
    <div class="scout-filters">
      <select class="select" id="scoutLoc" aria-label="지역">${opt(LOCATIONS, form.loc)}</select>
      <select class="select" id="scoutType" aria-label="근무형태">${opt(JOB_TYPES, form.jobType)}</select>
      <select class="select" id="scoutSort" aria-label="정렬">${opt(SORTS, form.sort)}</select>
    </div>
    <div class="chips" style="margin:10px -4px 4px">
      ${EXPERIENCES.map(([v, l]) => `<button class="chip" type="button" aria-pressed="${form.exp === v}" data-exp="${v}">${l}</button>`).join('')}
    </div>

    ${searches.length || form.keywords ? `
    <div class="scout-saved-searches">
      ${searches.map((s) => `<span class="chip scout-search-chip"><button type="button" data-run="${s.id}">${icons.repeat}${esc(s.name)}</button><button type="button" class="scout-search-chip__x" data-del-search="${s.id}" aria-label="${esc(s.name)} 조건 지우기">${icons.x}</button></span>`).join('')}
      ${form.keywords ? `<button class="chip chip--ghost" type="button" data-act="save-search">${icons.plus}이 조건 저장</button>` : ''}
    </div>` : ''}

    <div id="scoutResults">
      ${result.error ? `<div class="callout callout--warn" style="margin-top:12px">${icons.alert}<div>${esc(result.error)}</div></div>` : ''}
      ${result.searched && !result.error ? `<p class="money-list-sum">사람인 공고 ${result.total.toLocaleString('ko-KR')}건${hidden ? ` · 경력 조건으로 ${hidden}건 숨김` : ''}</p>` : ''}
      ${result.loading && !result.jobs.length ? '<div class="scout-loading">검색하는 중…</div>' : ''}
      ${shown.length ? `<div class="job-list">${shown.map((j) => postingCardHTML(j, { saved: findPostingBySource(j.sourceId) })).join('')}</div>` : ''}
      ${result.searched && !result.loading && !shown.length && !result.error ? `
        <div class="card"><div class="empty">
          <span class="empty__icon">${icons.search}</span>
          <p class="empty__title">조건에 맞는 공고가 없어요</p>
          <p class="empty__desc">검색어를 줄이거나 지역·근무형태를 넓혀 보세요</p>
        </div></div>` : ''}
      ${!result.searched && !result.loading ? `
        <div class="card"><div class="empty">
          <span class="empty__icon">${icons.search}</span>
          <p class="empty__title">찾고 싶은 공고를 검색해 보세요</p>
          <p class="empty__desc">마음에 드는 공고는 책갈피를 눌러 저장함에 모아 두고, 지원하기로 정하면 취준 공고로 보낼 수 있어요</p>
        </div></div>` : ''}
      ${more ? `<button class="btn btn--neutral btn--block" style="margin-top:14px" data-act="more" ${result.loading ? 'disabled' : ''}>${result.loading ? '불러오는 중…' : '더 보기'}</button>` : ''}
    </div>`;

  const rerender = () => renderSearch(el, root, ctx);
  const f = el.querySelector('#scoutForm');
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    form.keywords = f.keywords.value.trim();
    runSearch(rerender, { reset: true });
  });
  f.keywords.addEventListener('input', () => { form.keywords = f.keywords.value; });
  const bindSel = (id, key) => el.querySelector(id).addEventListener('change', (e) => {
    form[key] = e.target.value;
    if (result.searched) runSearch(rerender, { reset: true });
  });
  bindSel('#scoutLoc', 'loc'); bindSel('#scoutType', 'jobType'); bindSel('#scoutSort', 'sort');
  el.querySelectorAll('[data-exp]').forEach((b) => b.addEventListener('click', () => { form.exp = b.dataset.exp; rerender(); }));
  el.querySelector('[data-act="more"]')?.addEventListener('click', () => runSearch(rerender, { reset: false }));
  el.querySelector('[data-act="save-search"]')?.addEventListener('click', () => saveCurrentSearch(rerender));
  el.querySelectorAll('[data-run]').forEach((b) => b.addEventListener('click', () => {
    const s = getSearches().find((x) => x.id === b.dataset.run);
    if (!s) return;
    Object.assign(form, { keywords: '', loc: '', jobType: '', sort: 'pd', exp: '' }, s.params);
    runSearch(rerender, { reset: true });
  }));
  el.querySelectorAll('[data-del-search]').forEach((b) => b.addEventListener('click', async () => {
    const s = getSearches().find((x) => x.id === b.dataset.delSearch);
    if (s && await confirmSheet({ title: '저장한 조건을 지울까요?', desc: s.name, confirmText: '지우기' })) { deleteSearch(s.id); scheduleSync(); }
  }));
  bindResultCards(el, rerender);
}

function bindResultCards(el, rerender) {
  el.querySelectorAll('.scout-card').forEach((card) => {
    const job = result.jobs.find((j) => j.sourceId === card.dataset.key);
    if (!job) return;
    card.querySelector('[data-act="save"]').addEventListener('click', () => {
      const saved = findPostingBySource(job.sourceId);
      if (saved) {
        deletePosting(saved.id); scheduleSync();
        toast('저장을 취소했어요');
      } else {
        savePosting(job);
        toast(`${job.company} 공고를 저장했어요`, { type: 'success' });
      }
      rerender();
    });
    card.querySelector('[data-act="open"]').addEventListener('click', () => {
      const saved = findPostingBySource(job.sourceId);
      if (saved) openPostingSheet(saved.id);
      else openPreviewSheet(job, rerender);
    });
  });
}

function savePosting(job) {
  const { expCode, active, postedAt, ...data } = job;
  const x = addPosting({ ...data, status: 'interest' });
  scheduleSync();
  return x;
}

async function runSearch(rerender, { reset }) {
  controller?.abort();
  controller = new AbortController();
  if (reset) { result.jobs = []; result.page = 0; result.total = 0; } else result.page += 1;
  result.loading = true; result.error = ''; result.searched = true;
  rerender();
  try {
    const r = await searchSaramin({ ...form, start: result.page, count: PAGE_SIZE }, { signal: controller.signal });
    const have = new Set(result.jobs.map((j) => j.sourceId));
    result.jobs.push(...r.jobs.filter((j) => !have.has(j.sourceId)));
    result.total = r.total;
  } catch (e) {
    if (e.name === 'AbortError') return;
    result.error = e.message;
    if (!reset) result.page -= 1;
  }
  result.loading = false;
  // 시트가 열려 있으면 닫힐 때 다시 그려진다
  if (document.getElementById('sheetRoot').hidden) rerender();
}

function saveCurrentSearch(rerender) {
  const loc = LOCATIONS.find(([v]) => v === form.loc)?.[1];
  const type = JOB_TYPES.find(([v]) => v === form.jobType)?.[1];
  const exp = EXPERIENCES.find(([v]) => v === form.exp)?.[1];
  const name = [form.keywords, form.loc && loc, form.jobType && type, form.exp && exp].filter(Boolean).join(' · ');
  if (getSearches().some((s) => s.name === name)) { toast('이미 저장한 조건이에요'); return; }
  addSearch({ name, params: { ...form } });
  scheduleSync();
  toast('검색 조건을 저장했어요', { type: 'success' });
  rerender();
}

/* ------------------------------------------------------------------ */
/* 저장함                                                              */
/* ------------------------------------------------------------------ */
const SAVED_FILTERS = [
  ['active', '모아보기', (x) => x.status === 'interest' || x.status === 'review'],
  ['interest', '관심', (x) => x.status === 'interest'],
  ['review', '검토 중', (x) => x.status === 'review'],
  ['sent', '지원 예정', (x) => x.status === 'sent'],
  ['pass', '패스', (x) => x.status === 'pass'],
  ['all', '전체', () => true],
];

function renderSaved(el, ctx) {
  const all = getPostings();
  const fn = SAVED_FILTERS.find(([k]) => k === savedFilter)?.[2] || (() => true);
  let list = all.filter(fn);
  const q = savedQuery.trim().toLowerCase();
  if (q) list = list.filter((x) => [x.company, x.title, x.memo, x.keyword, x.location].some((v) => (v || '').toLowerCase().includes(q)));
  // 마감 가까운 순, 마감일 없는 것(상시)은 뒤로
  list.sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999') || (b.createdAt || '').localeCompare(a.createdAt || ''));

  el.innerHTML = `
    <div class="quick-add" style="margin-bottom:12px">
      <input class="input" id="savedSearch" placeholder="기업 · 직무 · 메모 검색" value="${esc(savedQuery)}" autocomplete="off" aria-label="저장한 공고 검색" />
      <button class="quick-add__btn" type="button" data-act="manual" aria-label="공고 직접 추가">${icons.plus}</button>
    </div>
    <div class="chips" style="margin-bottom:12px">
      ${SAVED_FILTERS.map(([k, l, f]) => `<button class="chip" aria-pressed="${savedFilter === k}" data-filter="${k}">${l} ${all.filter(f).length}</button>`).join('')}
    </div>
    ${list.length ? `<div class="job-list">${list.map((x) => postingCardHTML(x, { saved: x, showStatus: true })).join('')}</div>` : `
      <div class="card"><div class="empty">
        <span class="empty__icon">${icons.bookmark}</span>
        <p class="empty__title">${q || savedFilter !== 'active' ? '조건에 맞는 공고가 없어요' : '저장한 공고가 없어요'}</p>
        <p class="empty__desc">검색 결과에서 책갈피를 누르거나, 다른 사이트에서 본 공고를 + 로 직접 저장해 보세요</p>
      </div></div>`}`;

  el.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { savedFilter = b.dataset.filter; renderSaved(el, ctx); }));
  const s = el.querySelector('#savedSearch');
  s.addEventListener('input', () => {
    savedQuery = s.value; const pos = s.selectionStart;
    renderSaved(el, ctx);
    const s2 = el.querySelector('#savedSearch'); s2.focus(); s2.setSelectionRange(pos, pos);
  });
  el.querySelector('[data-act="manual"]').addEventListener('click', () => openPostingForm());
  el.querySelectorAll('.scout-card').forEach((card) => {
    const id = card.dataset.key;
    card.querySelector('[data-act="open"]').addEventListener('click', () => openPostingSheet(id));
    card.querySelector('[data-act="save"]').addEventListener('click', async () => {
      const x = getPosting(id);
      if (x && await confirmSheet({ title: '저장함에서 뺄까요?', desc: `${x.company} · ${x.title}`, confirmText: '빼기' })) {
        deletePosting(id); scheduleSync(); toast('저장함에서 뺐어요');
      }
    });
  });
}

/* ------------------------------------------------------------------ */
/* 시트 — 미리보기(저장 전) / 저장한 공고 상세 / 직접 추가                  */
/* ------------------------------------------------------------------ */
function infoRowsHTML(x) {
  const rows = [
    ['마감', x.deadline ? `${fmtDate(x.deadline, { withYear: true })} (${ddayLabel(x.deadline)})` : x.closeType],
    ['지역', x.location], ['경력', x.experience], ['학력', x.education], ['근무형태', x.jobType], ['급여', x.salary],
    ['키워드', x.keyword],
  ].filter(([, v]) => v);
  return rows.length ? `<dl class="scout-info">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : '';
}

function openPreviewSheet(job, rerender) {
  const sheet = openSheet({
    title: job.company,
    desc: job.title,
    body: infoRowsHTML(job),
    foot: `
      ${job.url ? `<a class="btn btn--neutral" href="${esc(job.url)}" target="_blank" rel="noopener noreferrer">${icons.external}사람인에서 보기</a>` : ''}
      <button class="btn btn--primary" data-act="save">${icons.bookmark}저장</button>`,
  });
  sheet.querySelector('[data-act="save"]').addEventListener('click', () => {
    const x = savePosting(job);
    closeSheet();
    toast(`${job.company} 공고를 저장했어요`, { type: 'success', action: { label: '메모 쓰기', onClick: () => openPostingSheet(x.id) } });
    rerender?.();
  });
}

export function openPostingSheet(id) {
  const x = getPosting(id);
  if (!x) return;
  const linkedJob = x.jobId ? getJob(x.jobId) : null;
  let status = x.status === 'sent' && !linkedJob ? 'interest' : x.status;
  const sheet = openSheet({
    title: x.company || '저장한 공고',
    desc: x.title,
    body: `
      ${infoRowsHTML(x)}
      <div class="field" style="margin-top:16px">
        <span class="field__label">상태</span>
        <div class="seg" style="grid-template-columns:repeat(3,1fr)">
          ${['interest', 'review', 'pass'].map((k) => `<button type="button" class="seg__opt" data-status="${k}" aria-pressed="${status === k}">${POSTING_STATUSES[k].label}</button>`).join('')}
        </div>
        ${linkedJob ? '<p class="field__hint">취준 › 공고로 보낸 공고예요. 지원 진행 상황은 취준 탭에서 관리해요.</p>' : ''}
      </div>
      <div class="field">
        <label class="field__label" for="p-memo">메모</label>
        <textarea class="textarea" id="p-memo" rows="3" placeholder="예) 자소서 문항 3개, 우대사항에 SQL">${esc(x.memo || '')}</textarea>
      </div>
      <div class="field">
        <label class="field__label" for="p-deadline">마감일</label>
        <input class="input" id="p-deadline" type="date" value="${esc(x.deadline || '')}" />
      </div>
      ${linkedJob
        ? `<a class="btn btn--neutral btn--block" href="#/jobs" data-act="go-job">${icons.briefcase}취준 공고에서 보기</a>`
        : `<button class="btn btn--primary btn--block" type="button" data-act="send">${icons.send}지원 예정으로 보내기</button>
           <p class="field__hint" style="text-align:center">취준 › 공고에 지원 예정으로 추가돼요</p>`}`,
    foot: `
      <button class="btn btn--danger btn--icon-only" data-act="delete" aria-label="삭제">${icons.trash}</button>
      ${x.url ? `<a class="btn btn--neutral" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${icons.external}원문</a>` : ''}
      <button class="btn btn--primary" data-act="save">저장</button>`,
  });
  sheet.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', () => {
    status = b.dataset.status;
    sheet.querySelectorAll('[data-status]').forEach((o) => o.setAttribute('aria-pressed', o === b));
  }));
  const collect = () => ({
    memo: sheet.querySelector('#p-memo').value.trim(),
    deadline: sheet.querySelector('#p-deadline').value,
    status: linkedJob ? 'sent' : status,
  });
  if (linkedJob) sheet.querySelectorAll('[data-status]').forEach((b) => { b.disabled = true; });
  sheet.querySelector('[data-act="save"]').addEventListener('click', () => {
    updatePosting(id, collect()); scheduleSync(); closeSheet(); toast('저장했어요', { type: 'success' });
  });
  sheet.querySelector('[data-act="go-job"]')?.addEventListener('click', () => closeSheet());
  sheet.querySelector('[data-act="send"]')?.addEventListener('click', () => {
    const data = collect();
    // 같은 링크로 이미 등록된 취준 공고가 있으면 새로 만들지 않고 연결만
    const dup = x.url ? getJobs().find((j) => j.url && j.url === x.url) : null;
    const job = dup || addJob({
      company: x.company, position: x.title, deadline: data.deadline, realDeadline: data.deadline,
      url: x.url, memo: [data.memo, x.location, x.experience].filter(Boolean).join(' · '),
    });
    updatePosting(id, { ...data, status: 'sent', jobId: job.id });
    scheduleSync(); closeSheet();
    toast(dup ? '이미 취준 공고에 있어서 연결만 했어요' : `${x.company}를 지원 예정에 추가했어요`, {
      type: 'success', action: { label: '보기', onClick: () => { location.hash = '#/jobs'; } },
    });
  });
  sheet.querySelector('[data-act="delete"]').addEventListener('click', async () => {
    closeSheet();
    if (await confirmSheet({ title: '저장한 공고를 지울까요?', desc: linkedJob ? '취준 › 공고에 보낸 항목은 그대로 남아요.' : `${x.company} · ${x.title}` })) {
      deletePosting(id); scheduleSync(); toast('지웠어요');
    }
  });
}

/** 다른 사이트(잡코리아·원티드 등)에서 본 공고를 직접 저장 */
export function openPostingForm() {
  const sheet = openSheet({
    title: '공고 직접 저장',
    desc: '사람인 밖에서 본 공고도 저장함에 모아 둘 수 있어요',
    body: `
      <form id="postingForm" novalidate>
        <div class="field">
          <label class="field__label" for="m-company">기업 *</label>
          <input class="input" id="m-company" name="company" placeholder="예) 카카오뱅크" autocomplete="off" />
        </div>
        <div class="field">
          <label class="field__label" for="m-title">공고 제목 · 직무</label>
          <input class="input" id="m-title" name="title" placeholder="예) 2027 신입 데이터 분석가" autocomplete="off" />
        </div>
        <div class="field-row">
          <div class="field">
            <label class="field__label" for="m-deadline">마감일</label>
            <input class="input" id="m-deadline" name="deadline" type="date" />
          </div>
          <div class="field">
            <label class="field__label" for="m-location">지역</label>
            <input class="input" id="m-location" name="location" placeholder="예) 경기 성남시" autocomplete="off" />
          </div>
        </div>
        <div class="field">
          <label class="field__label" for="m-url">링크</label>
          <input class="input" id="m-url" name="url" type="url" inputmode="url" placeholder="https://" autocomplete="off" />
        </div>
        <div class="field">
          <label class="field__label" for="m-memo">메모</label>
          <input class="input" id="m-memo" name="memo" placeholder="예) 친구 추천, 우대사항에 Python" autocomplete="off" />
        </div>
      </form>`,
    foot: `
      <button class="btn btn--neutral" data-close>취소</button>
      <button class="btn btn--primary" type="submit" form="postingForm">저장</button>`,
  });
  const f = sheet.querySelector('#postingForm');
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const company = f.company.value.trim();
    if (!company) { toast('기업 이름을 입력해 주세요', { type: 'error' }); f.company.focus(); return; }
    let url = f.url.value.trim();
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    addPosting({
      source: 'manual', company, title: f.title.value.trim(), deadline: f.deadline.value,
      location: f.location.value.trim(), url, memo: f.memo.value.trim(), status: 'interest',
    });
    scheduleSync(); closeSheet();
    sub = 'saved';
    toast(`${company} 공고를 저장했어요`, { type: 'success' });
  });
}

/* ------------------------------------------------------------------ */
/* 검색 서버 연결                                                        */
/* ------------------------------------------------------------------ */
export function openScoutSetup(onDone) {
  const settings = getSettings();
  const sheet = openSheet({
    title: '사람인 검색 연결',
    desc: '이 기기에서 쓸 검색 서버 주소를 넣어 주세요',
    body: `
      <div class="callout" style="margin-bottom:16px">${icons.info}<div>
        사람인 API 키는 앱이 아니라 <strong>Cloudflare Worker</strong>에만 저장돼요. 저장소의 <strong>worker/</strong> 폴더를 배포한 뒤 나오는 주소를 넣으면 돼요.
      </div></div>
      <div class="field">
        <label class="field__label" for="sc-url">Worker 주소</label>
        <input class="input" id="sc-url" type="url" inputmode="url" placeholder="https://saramin-proxy.내계정.workers.dev" value="${esc(settings.scoutProxyUrl || '')}" autocomplete="off" />
        <p class="field__hint" id="sc-hint">폰에서도 한 번 넣어 주세요 (기기마다 저장돼요)</p>
      </div>`,
    foot: `
      ${settings.scoutProxyUrl ? '<button class="btn btn--danger" data-act="clear">연결 해제</button>' : '<button class="btn btn--neutral" data-close>취소</button>'}
      <button class="btn btn--primary" data-act="ok">연결 확인</button>`,
  });
  const input = sheet.querySelector('#sc-url');
  const hint = sheet.querySelector('#sc-hint');
  sheet.querySelector('[data-act="ok"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    let url = input.value.trim();
    if (!url) { toast('주소를 입력해 주세요', { type: 'error' }); return; }
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    btn.disabled = true; btn.textContent = '확인 중…';
    try {
      await checkProxy(url);
      settings.scoutProxyUrl = url.replace(/\/+$/, '');
      persistSettings();
      closeSheet();
      toast('사람인 검색이 연결됐어요', { type: 'success' });
      onDone?.();
    } catch (err) {
      hint.textContent = `연결하지 못했어요: ${err.message || '주소를 확인해 주세요'}`;
      hint.style.color = 'var(--danger)';
      btn.disabled = false; btn.textContent = '연결 확인';
    }
  });
  sheet.querySelector('[data-act="clear"]')?.addEventListener('click', () => {
    settings.scoutProxyUrl = '';
    persistSettings();
    closeSheet();
    toast('연결을 해제했어요');
    onDone?.();
  });
}
