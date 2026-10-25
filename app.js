// 고척교회 찬양 아카이브 — 메인
(function () {
  "use strict";
  const { CATEGORIES } = window.CONFIG;
  const $ = (s, el = document) => el.querySelector(s);

  // ---------- 상태 ----------
  let ALL = [];        // 정규화된 전체 곡
  let BYID = {};       // id → 곡
  let VIEW = [];       // 현재 화면 목록
  const state = {
    q: "",
    cat: "찬양대",     // 기본 구분 = 찬양대
    choir: "전체",
    from: "",          // "YYYY-MM-DD" (기본은 최근 달로 init에서 설정)
    to: "",            // "YYYY-MM-DD"
    sort: "recent",    // recent | popular | name
    favOnly: false,
  };
  const FAV_KEY = "praise_favs";
  const favs = new Set(JSON.parse(localStorage.getItem(FAV_KEY) || "[]"));
  const saveFavs = () => localStorage.setItem(FAV_KEY, JSON.stringify([...favs]));

  // 마지막 화면 상태(앱 전환 후 재로딩돼도 그대로 복원)
  const STATE_KEY = "praise_state";
  function saveState() {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify({
        q: state.q, cat: state.cat, choir: state.choir,
        from: state.from, to: state.to, sort: state.sort, favOnly: state.favOnly,
        scroll: window.scrollY || window.pageYOffset || 0,
      }));
    } catch (e) {}
  }

  // 선택(여러 곡 담아 듣기) — 기본은 전체 선택, 해제한 곡만 deselected에 보관
  const deselected = new Set();
  const selectedList = () => VIEW.filter((s) => !deselected.has(s.id));

  // ---------- 초성 검색 ----------
  const CHO = ["ㄱ","ㄲ","ㄴ","ㄷ","ㄸ","ㄹ","ㅁ","ㅂ","ㅃ","ㅅ","ㅆ","ㅇ","ㅈ","ㅉ","ㅊ","ㅋ","ㅌ","ㅍ","ㅎ"];
  function toCho(str) {
    let out = "";
    for (const ch of String(str)) {
      const c = ch.charCodeAt(0);
      if (c >= 0xAC00 && c <= 0xD7A3) out += CHO[Math.floor((c - 0xAC00) / 588)];
      else out += ch;
    }
    return out;
  }
  const isChoOnly = (s) => /^[ㄱ-ㅎ\s]+$/.test(s);

  // ---------- 정규화 ----------
  function norm(r) {
    const sec = r.duration_sec ?? r.durationSec ?? 0;
    return {
      id: r.id,
      // 한글은 완성형(NFC)으로 통일 — 맥에서 온 자모분리(NFD) 이름이 섞이면
      // 같은 「시온찬양대」가 콤보에 두 번 뜨고 필터·검색에서 갈린다(2026-09-20)
      song: (r.song || "").normalize("NFC"),
      // 공백도 통일 — 「실로암 찬양대」「실로암  찬양대」「가브리엘찬양대 」가 「실로암찬양대」와 따로 뜬다(2026-10-25)
      choir: (r.choir || "").normalize("NFC").trim().replace(/\s+/g, " ").replace(/^([가-힣]+) 찬양대$/, "$1찬양대"),
      category: r.category || "기타",
      date: r.svc_date || r.date || "",
      duration: r.duration || fmtDur(sec),
      sec,
      views: r.views || 0,
      thumb: r.thumbnail || `https://i.ytimg.com/vi/${r.id}/hqdefault.jpg`,
      isFull: r.is_full ?? (sec >= 1800),
      catOrder: r.category_ordering ?? 9999,
      choirOrder: r.choir_ordering ?? 9999,
    };
  }
  function fmtDur(s) {
    s = +s || 0;
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    const p = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${p(m)}:${p(ss)}` : `${m}:${p(ss)}`;
  }
  function fmtViews(v) {
    v = +v || 0;
    if (v >= 10000) return (v / 10000).toFixed(1).replace(/\.0$/, "") + "만";
    if (v >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, "") + "천";
    return String(v);
  }
  function fmtDate(d) { return d ? d.replace(/-/g, ".").slice(2) : ""; }

  // ---------- 데이터 로드 (캐시 우선 · stale-while-revalidate) ----------
  const CACHE_KEY = "praise_songs_cache_v1";
  let pendingRefresh = null;   // 캐시로 그린 뒤 도는 백그라운드 갱신 — 딥링크가 못 찾았을 때만 기다린다

  function setSongs(songs) {
    ALL = songs.map(norm);
    BYID = {};
    ALL.forEach((s) => { BYID[s.id] = s; });
  }

  async function load() {
    // 1) 캐시가 있으면 즉시 사용 → 초기 렌더를 네트워크가 막지 않음
    let usedCache = false;
    try {
      const arr = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      if (Array.isArray(arr) && arr.length) { setSongs(arr); usedCache = true; }
    } catch (e) {}

    if (usedCache) {
      pendingRefresh = refreshSongs(false);      // 백그라운드 갱신(await 안 함)
    } else {
      await refreshSongs(true); // 첫 방문/캐시 없음 → 네트워크 대기
    }
  }

  // 네트워크에서 최신 곡을 받아 캐시 갱신. 데이터가 바뀌었으면 조용히 재렌더
  async function refreshSongs(initial) {
    let songs = null;
    try {
      songs = await API.getSongs();
      if (!songs || !songs.length) throw new Error("empty");
    } catch (e) {
      if (!initial) return;     // 백그라운드 갱신 실패는 무시(캐시 유지)
      try {                     // 최초인데 네트워크 실패 → 번들 폴백
        const r = await fetch("public/praise.json?v=" + Date.now());
        const j = await r.json();
        songs = Array.isArray(j) ? j : (j.songs || []);
      } catch (e2) { songs = []; }
    }

    const rawNew = JSON.stringify(songs);
    let rawOld = null;
    try { rawOld = localStorage.getItem(CACHE_KEY); } catch (e) {}
    const changed = rawNew !== rawOld;
    if (changed && songs.length) { try { localStorage.setItem(CACHE_KEY, rawNew); } catch (e) {} }

    if (initial) {
      setSongs(songs);
    } else if (changed && songs.length) {
      // 캐시로 이미 그린 뒤 데이터가 실제로 바뀐 경우에만 → 현재 상태 유지한 채 갱신
      setSongs(songs);
      try { renderHome(); renderControls(); apply(); } catch (e) {}
    }
  }

  // ---------- 찬양대 목록(구분·탭에 연동) ----------
  // 구분: category_ordering 순
  function categoryOptions() {
    const m = new Map();
    ALL.forEach((s) => { if (s.category && !m.has(s.category)) m.set(s.category, s.catOrder); });
    return [...m.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0], "ko")).map((e) => e[0]);
  }
  // 찬양대: choir_ordering 순(현재 선택 구분 내)
  function choirOptions() {
    const m = new Map();
    ALL.forEach((s) => {
      if (state.cat !== "전체" && s.category !== state.cat) return;
      if (s.choir && (!m.has(s.choir) || s.choirOrder < m.get(s.choir))) m.set(s.choir, s.choirOrder);
    });
    return [...m.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0], "ko")).map((e) => e[0]);
  }
  function dataDateRange() {
    let mn = "", mx = "";
    ALL.forEach((s) => { const d = s.date || ""; if (!d) return; if (!mn || d < mn) mn = d; if (d > mx) mx = d; });
    return [mn, mx];
  }

  // ---------- 필터/정렬 ----------
  function apply() {
    const q = state.q.trim();
    const cho = isChoOnly(q);
    VIEW = ALL.filter((s) => {
      const d = s.date || "";
      const dm = d.slice(0, 7);   // YYYY-MM
      if ((state.from || state.to) && !d) return false;  // 날짜 없는 곡은 기간필터 시 제외
      if (state.from && dm < state.from) return false;
      if (state.to && dm > state.to) return false;
      if (state.cat !== "전체" && s.category !== state.cat) return false;
      if (state.choir !== "전체" && s.choir !== state.choir) return false;
      if (state.favOnly && !favs.has(s.id)) return false;
      if (q) {
        const ok = cho ? toCho(s.song).includes(q.replace(/\s/g, ""))
                       : s.song.toLowerCase().includes(q.toLowerCase());
        if (!ok) return false;
      }
      return true;
    });
    VIEW.sort((a, b) => {
      if (state.sort === "oldest") return (a.date || "").localeCompare(b.date || "");  // 오래된순
      if (state.sort === "popular") return b.views - a.views;
      if (state.sort === "name") return a.song.localeCompare(b.song, "ko");
      return (b.date || "").localeCompare(a.date || "");   // recent(기본)
    });
    renderGrid();
    saveState();
  }

  // ---------- 렌더: 컨트롤 ----------
  function renderControls() {
    const choirs = choirOptions();
    if (state.choir !== "전체" && !choirs.includes(state.choir)) state.choir = "전체";

    $("#controls").innerHTML = `
      <div class="search-row">
        <input id="q" type="search" placeholder="곡명 검색 (초성 가능: ㅈㅇㄴ)" value="${esc(state.q)}" />
      </div>
      <div class="period-row">
        <button class="filter-btn period-btn" id="f-period"><span>📅 ${esc(periodLabel())}</span></button>
        <button class="period-all ${(!state.from && !state.to) ? "on" : ""}" id="f-allperiod">전체</button>
      </div>
      <div class="filter-row">
        <button class="filter-btn" id="f-cat"><span>${state.cat === "전체" ? "구분 전체" : esc(state.cat)}</span></button>
        <button class="filter-btn" id="f-choir"><span>${state.choir === "전체" ? "전체" : esc(state.choir)}</span></button>
      </div>`;

    const qEl = $("#q");
    let t;
    qEl.addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value; apply(); }, 200); });
    $("#f-period").onclick = openPeriodSheet;
    $("#f-allperiod").onclick = () => { state.from = ""; state.to = ""; renderControls(); apply(); };
    $("#f-cat").onclick = () => openSheet("구분 선택", [{ v: "전체", l: "구분 전체" }, ...categoryOptions().map((c) => ({ v: c, l: c }))], state.cat, (v) => {
      state.cat = v; state.choir = "전체"; renderControls(); apply();
    });
    $("#f-choir").onclick = () => openSheet("찬양대 선택", [{ v: "전체", l: "전체" }, ...choirOptions().map((c) => ({ v: c, l: c }))], state.choir, (v) => {
      state.choir = v; renderControls(); apply();
    });
  }

  // ---------- 바텀시트 ----------
  function showSheet(innerHTML, setup) {
    document.querySelectorAll("#sheet").forEach((n) => n.remove()); // 잔여 시트 모두 제거(중복 방지)
    const el = document.createElement("div"); el.id = "sheet";
    el.className = "show"; // CSS 트랜지션 대신 JS 애니메이션 사용(항상 열림상태 스타일)
    el.innerHTML = `<div class="sheet-bg"></div><div class="sheet-panel">${innerHTML}</div>`;
    document.body.appendChild(el);

    const bg = el.querySelector(".sheet-bg");
    const panel = el.querySelector(".sheet-panel");
    const EASE = "cubic-bezier(.2,.8,.2,1)";
    // WAAPI: 리플로우 타이밍에 의존하지 않아 재열기에도 항상 올라옴
    if (panel.animate) {
      bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, fill: "both" });
      panel.animate([{ transform: "translateY(100%)" }, { transform: "translateY(0)" }], { duration: 320, easing: EASE, fill: "both" });
    }

    let closed = false;
    const close = () => {
      if (closed) return; closed = true;
      const done = () => { if (el.parentNode) el.remove(); };
      if (panel.animate) {
        bg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "both" });
        const a = panel.animate([{ transform: "translateY(0)" }, { transform: "translateY(100%)" }], { duration: 260, easing: EASE, fill: "both" });
        a.onfinish = done; setTimeout(done, 400); // 안전망
      } else { done(); }
    };
    bg.onclick = close;
    setup(el, close);
  }
  // 목록 선택 시트(구분·찬양대·정렬)
  function openSheet(title, items, current, onPick) {
    const inner = `
      <div class="sheet-grip"></div>
      <div class="sheet-title">${esc(title)}</div>
      <div class="sheet-list">
        ${items.map((it) => `<button class="sheet-item ${String(it.v) === String(current) ? "on" : ""}" data-v="${esc(String(it.v))}">
          <span>${esc(it.l)}</span>${String(it.v) === String(current) ? '<span class="chk">✓</span>' : ""}
        </button>`).join("")}
      </div>`;
    showSheet(inner, (el, close) => {
      el.querySelectorAll(".sheet-item").forEach((b) => b.onclick = () => { close(); onPick(b.dataset.v); });
      const cur = el.querySelector(".sheet-item.on"); if (cur) cur.scrollIntoView({ block: "center" });
    });
  }
  // 기간 시트(시작/종료 · 년·월)
  function openPeriodSheet() {
    const [dmin, dmax] = dataDateRange();
    if (!dmin) return;
    const years = []; for (let y = +dmax.slice(0, 4); y >= +dmin.slice(0, 4); y--) years.push(y);
    let fy = +(state.from || dmin).slice(0, 4), fm = +(state.from || dmin).slice(5, 7);
    let ty = +(state.to || dmax).slice(0, 4), tm = +(state.to || dmax).slice(5, 7);
    const minY = +dmin.slice(0, 4), maxY = +dmax.slice(0, 4);
    const yrStepper = (key, sel) => `
      <div class="ystep" data-key="${key}">
        <button class="ybtn" data-d="-1" aria-label="이전 년도">−</button>
        <select class="psel" data-key="${key}">${years.map((y) => `<option value="${y}" ${y === sel ? "selected" : ""}>${y}년</option>`).join("")}</select>
        <button class="ybtn" data-d="1" aria-label="다음 년도">＋</button>
      </div>`;
    const moGrid = () => Array.from({ length: 12 }, (_, i) => i + 1).map((m) => `<button class="pchip mo" data-m="${m}">${m}월</button>`).join("");
    const section = (key) => `
      <div class="psec" data-key="${key}">
        <div class="psec-head">
          <span class="psec-label">${key === "from" ? "시작" : "종료"}</span>
          ${yrStepper(key, key === "from" ? fy : ty)}
        </div>
        <div class="pchip-grid">${moGrid()}</div>
      </div>`;
    const inner = `
      <div class="sheet-grip"></div>
      <div class="sheet-title">조회 기간</div>
      <div class="sheet-body period-sheet">
        ${section("from")}<div class="psep"></div>${section("to")}
      </div>
      <div class="sheet-foot">
        <button class="sf-all" id="p-all">전체 기간</button>
        <button class="sf-apply" id="p-apply">적용</button>
      </div>`;
    showSheet(inner, (el, close) => {
      const q = (s) => el.querySelectorAll(s);
      const paint = () => {
        q('.psec[data-key="from"] .mo').forEach((b) => b.classList.toggle("on", +b.dataset.m === fm));
        q('.psec[data-key="to"] .mo').forEach((b) => b.classList.toggle("on", +b.dataset.m === tm));
      };
      const clampY = (y) => Math.max(minY, Math.min(maxY, y));
      const setY = (key, y) => { y = clampY(y); if (key === "from") fy = y; else ty = y; el.querySelector(`.psel[data-key="${key}"]`).value = y; };
      el.querySelector('.psel[data-key="from"]').onchange = (e) => { fy = +e.target.value; };
      el.querySelector('.psel[data-key="to"]').onchange = (e) => { ty = +e.target.value; };
      q(".ystep .ybtn").forEach((b) => b.onclick = () => {
        const key = b.closest(".ystep").dataset.key;
        setY(key, (key === "from" ? fy : ty) + (+b.dataset.d));
      });
      q('.psec[data-key="from"] .mo').forEach((b) => b.onclick = () => { fm = +b.dataset.m; paint(); });
      q('.psec[data-key="to"] .mo').forEach((b) => b.onclick = () => { tm = +b.dataset.m; paint(); });
      paint();
      el.querySelector("#p-all").onclick = () => { state.from = ""; state.to = ""; close(); renderControls(); apply(); };
      el.querySelector("#p-apply").onclick = () => {
        let f = `${fy}-${String(fm).padStart(2, "0")}`, t = `${ty}-${String(tm).padStart(2, "0")}`;
        if (f > t) { const tmp = f; f = t; t = tmp; }
        state.from = f; state.to = t; close(); renderControls(); apply();
      };
    });
  }
  function periodLabel() {
    if (!state.from && !state.to) return "전체 기간";
    const s = (v) => (v ? v.replace("-", ".") : "");
    return `${s(state.from)} ~ ${s(state.to)}`;
  }
  function sortLabel(v) { return { recent: "최신순", oldest: "오래된순", popular: "인기순", name: "가나다순" }[v] || "최신순"; }

  // ---------- 렌더: 그리드 ----------
  function renderGrid() {
    $("#count").innerHTML = `<span class="cnt-num">${VIEW.length.toLocaleString()}곡</span>` +
      `<div class="cnt-right">
         <button class="fav-toggle ${state.favOnly ? "on" : ""}" data-favonly>★ 즐겨찾기</button>
         <button class="filter-btn sort-btn" id="sort"><span>${sortLabel(state.sort)}</span></button>
       </div>`;
    const so = $("#sort");
    if (so) so.onclick = () => openSheet("정렬", [
      { v: "recent", l: "최신순" }, { v: "oldest", l: "오래된순" }, { v: "popular", l: "인기순" }, { v: "name", l: "가나다순" },
    ], state.sort, (v) => { state.sort = v; apply(); });
    const fav = $("[data-favonly]");
    if (fav) fav.addEventListener("click", () => { state.favOnly = !state.favOnly; apply(); });
    if (!VIEW.length) {
      $("#grid").innerHTML = `<p class="empty">${state.favOnly ? "즐겨찾기한 찬양이 없어요 ★" : "검색 결과가 없어요"}</p>`;
      renderSelBar();
      return;
    }
    $("#grid").innerHTML = VIEW.map((s, i) => `
      <article class="card ${deselected.has(s.id) ? "unsel" : ""}" data-i="${i}" data-id="${s.id}">
        <div class="thumb">
          <img loading="lazy" src="${s.thumb}" alt="" onerror="this.src='https://i.ytimg.com/vi/${s.id}/hqdefault.jpg'" />
          <span class="play-ov">▶</span>
        </div>
        <div class="c-body">
          <h4 class="c-title">${esc(s.song)}</h4>
          <p class="c-sub">${[s.choir && esc(s.choir), fmtDate(s.date)].filter(Boolean).join(" · ")}</p>
          <p class="c-meta"><span class="c-cat">${esc(s.category)}</span> · 조회 ${fmtViews(s.views)} · ⏱ ${s.duration}</p>
        </div>
        <div class="c-actions">
          <input class="pick-cb" type="checkbox" data-pick="${s.id}" ${deselected.has(s.id) ? "" : "checked"} title="담기(기본 선택)" />
          <button class="star ${favs.has(s.id) ? "on" : ""}" data-fav="${s.id}" aria-label="즐겨찾기">${favs.has(s.id) ? "★" : "☆"}</button>
        </div>
      </article>`).join("");

    $("#grid").querySelectorAll(".card").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("[data-fav]") || e.target.closest("[data-pick]")) return;
        openPlayer(+el.dataset.i, VIEW);
      });
    });
    $("#grid").querySelectorAll("[data-fav]").forEach((b) =>
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = b.dataset.fav;
        if (favs.has(id)) favs.delete(id); else favs.add(id);
        saveFavs();
        b.classList.toggle("on"); b.textContent = favs.has(id) ? "★" : "☆";
        if (state.favOnly) apply();
      }));
    $("#grid").querySelectorAll("[data-pick]").forEach((cb) =>
      cb.addEventListener("change", () => {
        const id = cb.dataset.pick;
        if (cb.checked) deselected.delete(id); else deselected.add(id);
        cb.closest(".card").classList.toggle("unsel", !cb.checked);
        renderSelBar();
      }));
    renderSelBar();
  }

  // ---------- 선택 바 (전체선택/전체취소 토글 + 선택 듣기) ----------
  function renderSelBar() {
    let bar = $("#selbar");
    if (!VIEW.length) { if (bar) bar.remove(); return; }
    if (!bar) { bar = document.createElement("div"); bar.id = "selbar"; document.body.appendChild(bar); }
    const sel = selectedList();
    const allSelected = sel.length === VIEW.length;
    bar.innerHTML = `
      <button class="sb-toggle" id="sb-toggle">${allSelected ? "☑ 전체취소" : "☐ 전체선택"}</button>
      <span class="sb-count">${sel.length}곡</span>
      <button class="sb-play" id="sb-play" ${sel.length ? "" : "disabled"}>▶ 선택 듣기</button>
      <button class="sb-play sb-yt" id="sb-yt" ${sel.length ? "" : "disabled"} title="유튜브 앱에서 이어듣기(프리미엄이면 백그라운드 재생)">▶ 유튜브</button>`;
    $("#sb-toggle").onclick = () => {
      if (allSelected) VIEW.forEach((s) => deselected.add(s.id));   // 전체취소
      else VIEW.forEach((s) => deselected.delete(s.id));           // 전체선택
      renderGrid();
    };
    $("#sb-play").onclick = () => { const l = selectedList(); if (l.length) openPlayer(0, l); };
    $("#sb-yt").onclick = () => openYT(selectedList());
  }

  // ---------- 플레이어 (YouTube IFrame API) ----------
  let ytPlayer = null, ytReady = false, wakeLock = null;
  let activeQueue = [];   // 재생 곡 배열(VIEW 또는 선택 목록)
  let playOrder = [];     // activeQueue 인덱스의 재생 순서
  let orderPos = -1;      // playOrder 내 현재 위치
  let curIdx = -1;        // activeQueue 내 현재 인덱스
  let playing = false;    // 현재 재생 중 여부

  const isOn = (sel) => $(sel).getAttribute("aria-pressed") === "true";
  function shuffleArr(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  window.onYouTubeIframeAPIReady = function () { ytReady = true; };
  (function loadYT() {
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(tag);
  })();

  async function reqWake() {
    try { if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen"); } catch (e) {}
  }
  function relWake() { try { wakeLock && wakeLock.release(); } catch (e) {} wakeLock = null; }

  // 재생 순서 생성(셔플 여부 반영, startIdx를 현재로)
  function buildOrder(startIdx) {
    const n = activeQueue.length;
    let ord = [...Array(n).keys()];
    if (isOn("#pl-shuffle")) {
      shuffleArr(ord);
      const p = ord.indexOf(startIdx);
      if (p > 0) { ord.splice(p, 1); ord.unshift(startIdx); }
    }
    playOrder = ord;
    orderPos = Math.max(0, playOrder.indexOf(startIdx));
    curIdx = playOrder[orderPos];
  }

  function setMeta() {
    const s = activeQueue[curIdx]; if (!s) return;
    $("#pl-title").textContent = s.song;
    $("#pl-sub").textContent = [s.choir, fmtDate(s.date)].filter(Boolean).join(" · ")
      + (activeQueue.length > 1 ? `  ·  ${orderPos + 1}/${activeQueue.length}곡` : "");
    setMediaSession(s);
  }
  // 잠금화면 미디어 정보 + 컨트롤(재생/일시정지/다음/이전)
  function setMediaSession(s) {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: s.song || "찬양", artist: s.choir || "고척교회",
        album: "고척교회 찬양 아카이브",
        artwork: [{ src: s.thumb, sizes: "480x360", type: "image/jpeg" }],
      });
      navigator.mediaSession.setActionHandler("play", () => { try { ytPlayer && ytPlayer.playVideo(); } catch (e) {} });
      navigator.mediaSession.setActionHandler("pause", () => { try { ytPlayer && ytPlayer.pauseVideo(); } catch (e) {} });
      navigator.mediaSession.setActionHandler("nexttrack", goNext);
      navigator.mediaSession.setActionHandler("previoustrack", goPrev);
    } catch (e) {}
  }
  function goNext() {
    if (orderPos + 1 < playOrder.length) gotoPos(orderPos + 1);
    else if (isOn("#pl-repeat")) gotoPos(0);
  }
  function goPrev() {
    if (orderPos - 1 >= 0) gotoPos(orderPos - 1);
    else if (isOn("#pl-repeat")) gotoPos(playOrder.length - 1);
  }
  // 화면이 꺼질 때 재생을 이어가도록 시도(백그라운드 오디오 지원 기기용, 베스트-에포트)
  function keepPlaying() {
    let tries = 0;
    const t = setInterval(() => {
      try { if (ytPlayer && ytPlayer.getPlayerState && ytPlayer.getPlayerState() !== YT.PlayerState.PLAYING) ytPlayer.playVideo(); } catch (e) {}
      if (++tries >= 8 || !document.hidden) clearInterval(t);
    }, 350);
  }
  function loadCur() {
    const s = activeQueue[curIdx]; if (!s) return;
    setMeta();
    if (ytPlayer) ytPlayer.loadVideoById(s.id);
  }
  function gotoPos(pos) {
    if (pos < 0 || pos >= playOrder.length) return;
    orderPos = pos; curIdx = playOrder[pos]; loadCur(); updateNav();
  }
  // 이전/다음 버튼 활성/비활성 (반복이면 순환 가능하므로 항상 활성)
  function updateNav() {
    const rep = isOn("#pl-repeat");
    const single = playOrder.length <= 1;
    const prev = $("#pl-prev"), next = $("#pl-next");
    if (prev) prev.disabled = single || (!rep && orderPos <= 0);
    if (next) next.disabled = single || (!rep && orderPos >= playOrder.length - 1);
  }

  function openPlayer(i, queueArr) {
    activeQueue = queueArr && queueArr.length ? queueArr : VIEW;
    if (i < 0 || i >= activeQueue.length) return;
    try { if (window.API && API.logPlay) API.logPlay(activeQueue[i].id, visitorId()); } catch (e) {}
    buildOrder(i);
    // 스크롤바 폭 보정(모바일 오버레이 스크롤바는 0이라 무영향) — 팝업 가운데 유지
    const sbw = window.innerWidth - document.documentElement.clientWidth;
    $("#player-modal").hidden = false;
    document.body.style.overflow = "hidden";
    if (sbw > 0) { document.body.style.paddingRight = sbw + "px"; $("#player-modal").style.paddingRight = sbw + "px"; }
    setMeta();
    updateNav();
    reqWake();

    const startIt = () => {
      const vid = activeQueue[curIdx].id;
      if (ytPlayer) { ytPlayer.loadVideoById(vid); return; }
      ytPlayer = new YT.Player("yt-player", {
        videoId: vid,
        playerVars: { playsinline: 1, rel: 0, modestbranding: 1, autoplay: 1 },
        events: {
          onStateChange: (e) => {
            if (e.data === YT.PlayerState.PLAYING) playing = true;
            else if (e.data === YT.PlayerState.PAUSED) playing = false;
            if ("mediaSession" in navigator) { try { navigator.mediaSession.playbackState = playing ? "playing" : "paused"; } catch (er) {} }
            if (e.data === YT.PlayerState.ENDED) onEnded();
          },
          onError: () => { onEnded(); },
        },
      });
    };
    if (ytReady) startIt();
    else { const w = setInterval(() => { if (ytReady) { clearInterval(w); startIt(); } }, 100); }
  }

  function onEnded() {
    // 곡 끝나면 자동으로 다음곡(연속재생 기본). 마지막이면 반복일 때만 처음으로
    if (orderPos + 1 < playOrder.length) { gotoPos(orderPos + 1); return; }
    if (isOn("#pl-repeat")) {
      if (isOn("#pl-shuffle")) buildOrder(playOrder[Math.floor(Math.random() * playOrder.length)]);
      else { orderPos = 0; curIdx = playOrder[0]; }
      loadCur(); updateNav();
    }
  }
  function closePlayer() {
    $("#player-modal").hidden = true;
    document.body.style.overflow = "";
    document.body.style.paddingRight = "";
    $("#player-modal").style.paddingRight = "";
    try { ytPlayer && ytPlayer.stopVideo(); } catch (e) {}
    relWake();
  }
  function toggleBtn(sel) {
    const b = $(sel); const on = !isOn(sel);
    b.setAttribute("aria-pressed", String(on)); b.classList.toggle("on", on);
    return on;
  }

  $("#player-modal").querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", closePlayer));
  $("#pl-prev").addEventListener("click", goPrev);
  $("#pl-next").addEventListener("click", goNext);
  $("#pl-repeat").addEventListener("click", () => { toggleBtn("#pl-repeat"); updateNav(); });
  $("#pl-shuffle").addEventListener("click", () => {
    toggleBtn("#pl-shuffle");
    if (activeQueue.length) buildOrder(curIdx);   // 현재 곡 유지하며 이후 순서 재구성
    updateNav();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#player-modal").hidden) closePlayer(); });
  document.addEventListener("visibilitychange", () => {
    const open = !$("#player-modal").hidden;
    if (document.hidden) {
      if (open && playing && ytPlayer) keepPlaying();   // 화면 꺼질 때 재생 유지 시도
    } else {
      if (open && wakeLock === null) reqWake();
    }
  });

  // ---------- util ----------
  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  // 익명 방문자 id(브라우저별) — 사용량 집계용
  function visitorId() {
    try {
      let v = localStorage.getItem("praise_vid");
      if (!v) { v = Date.now().toString(36) + Math.random().toString(36).slice(2, 8); localStorage.setItem("praise_vid", v); }
      return v;
    } catch (e) { return "anon"; }
  }
  function logVisitOnce() {
    try {
      if (sessionStorage.getItem("praise_visited")) return;
      sessionStorage.setItem("praise_visited", "1");
      if (window.API && API.logVisit) API.logVisit(visitorId(), navigator.userAgent || "");
    } catch (e) {}
  }

  // 유튜브 임시 재생목록(watch_videos)으로 열기 — 프리미엄 사용자는 유튜브 앱에서 백그라운드로 이어듣기.
  // 유튜브가 한 번에 최대 50곡까지 받으므로 초과분은 잘라서 연다.
  function openYT(list) {
    if (!list.length) return;
    if (list.length > 50) alert(`유튜브 이어듣기는 한 번에 50곡까지예요. 앞의 50곡만 열게요. (선택 ${list.length}곡)`);
    const ids = list.slice(0, 50).map((s) => s.id).join(",");
    window.open(`https://www.youtube.com/watch_videos?video_ids=${ids}`, "_blank", "noopener");
  }

  // ---------- 매거진 홈(이번 주/최근 예배 찬양) ----------
  function fmtDateFull(d) {
    if (!d) return "";
    const wd = ["일", "월", "화", "수", "목", "금", "토"][new Date(d + "T00:00:00").getDay()];
    const [y, m, dd] = d.split("-");
    return `${y}.${m}.${dd} (${wd})`;
  }
  function homeCardImg(s) {
    return `<span class="hp-thumb"><img loading="lazy" src="${s.thumb}" alt="" onerror="this.src='https://i.ytimg.com/vi/${s.id}/hqdefault.jpg'"><span class="hp-play">▶</span></span>`;
  }
  function renderHome() {
    const homeEl = $("#home");
    if (!homeEl) return;
    const dated = ALL.filter((s) => s.date);
    if (!dated.length) { homeEl.innerHTML = ""; return; }

    // 이번 주 = 가장 최근 예배일의 '찬양대'만
    const choirs = dated.filter((s) => s.category === "찬양대").slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const latestDate = choirs.length ? choirs[0].date : "";
    // 이번 주 찬양대 표시 순서: 할렐루야 → 임마누엘 → 시온 → 가브리엘 → (그 외)
    const WEEK_ORDER = ["할렐루야", "임마누엘", "시온", "가브리엘"];
    const weekIdx = (s) => { const i = WEEK_ORDER.findIndex((k) => (s.choir || "").includes(k)); return i === -1 ? 99 : i; };
    const thisWeek = choirs.filter((s) => s.date === latestDate)
      .sort((a, b) => weekIdx(a) - weekIdx(b) || (a.choirOrder - b.choirOrder) || a.song.localeCompare(b.song, "ko"));
    // 그 밖의 찬양(찬양대 제외) 최근
    const others = dated.filter((s) => s.category !== "찬양대").slice().sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, 12);

    const picked = (s) => homeSel.some((x) => x.id === s.id);
    const pickBtn = (s, q, i) =>
      `<span class="hpick ${picked(s) ? "on" : ""}" data-pq="${q}" data-pi="${i}" title="담기(선택해서 이어듣기)">${picked(s) ? "✓" : "＋"}</span>`;
    const weekRow = (s, i) => `
      <button class="week-row" data-q="week" data-i="${i}">
        ${homeCardImg(s)}
        <span class="wr-body"><span class="wr-title">${esc(s.song)}</span><span class="wr-sub">${esc(s.choir)} · ${fmtDate(s.date)}</span></span>
        ${pickBtn(s, "week", i)}
      </button>`;
    const miniCard = (s, i) => `
      <button class="mini-card" data-q="other" data-i="${i}">
        ${homeCardImg(s)}
        <span class="mc-title">${esc(s.song)}</span>
        <span class="mc-sub">${esc(s.category)} · ${fmtDate(s.date)}</span>
        ${pickBtn(s, "other", i)}
      </button>`;

    homeEl.innerHTML = `
      <div class="home-hello">이번 주도 은혜로 찬양해요 🙌</div>
      ${thisWeek.length ? `
        <div class="sec-head week"><span class="week-badge">NEW</span> 이번 주 찬양 <span class="sec-date">${fmtDateFull(latestDate)}</span></div>
        <div class="week-list">${thisWeek.map(weekRow).join("")}</div>` : ""}
      ${others.length ? `
        <div class="sec-head">🎵 특별·중창·찬양팀</div>
        <div class="hscroll">${others.map(miniCard).join("")}</div>` : ""}
    `;

    homeEl.querySelectorAll("[data-q]").forEach((el) => {
      el.addEventListener("click", () => {
        const q = el.dataset.q === "other" ? others : thisWeek;
        openPlayer(+el.dataset.i, q);
      });
    });
    // '담기' 토글 — 카드 클릭(즉시 재생)과 분리되어 선택만 담는다
    homeEl.querySelectorAll(".hpick").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        const q = el.dataset.pq === "other" ? others : thisWeek;
        const s = q[+el.dataset.pi];
        const k = homeSel.findIndex((x) => x.id === s.id);
        if (k >= 0) homeSel.splice(k, 1); else homeSel.push(s);
        renderHome();
      });
    });
    updateHomeBar();
  }

  // ---------- 홈 선택바: 담은 곡이 있으면 하단에 듣기/유튜브 버튼 ----------
  const homeSel = []; // 담은 순서 유지
  function updateHomeBar() {
    let bar = $("#homebar");
    if (!homeSel.length) { if (bar) bar.remove(); return; }
    if (!bar) { bar = document.createElement("div"); bar.id = "homebar"; document.body.appendChild(bar); }
    bar.innerHTML = `
      <button class="sb-toggle" id="hb-clear">✕ 비우기</button>
      <span class="sb-count">${homeSel.length}곡</span>
      <button class="sb-play" id="hb-play">▶ 선택 듣기</button>
      <button class="sb-play sb-yt" id="hb-yt" title="유튜브 앱에서 이어듣기(프리미엄이면 백그라운드 재생)">▶ 유튜브</button>`;
    $("#hb-clear").onclick = () => { homeSel.length = 0; renderHome(); };
    $("#hb-play").onclick = () => { if (homeSel.length) openPlayer(0, homeSel.slice()); };
    $("#hb-yt").onclick = () => openYT(homeSel);
  }

  // ---------- 시작 ----------
  (async function init() {
    await load();

    // 저장된 마지막 상태 복원(있으면) — 없으면 기본 기간 = 가장 최근 달
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STATE_KEY) || "null"); } catch (e) {}
    if (saved && typeof saved === "object") {
      state.q = saved.q || "";
      state.cat = saved.cat || "찬양대";
      state.choir = saved.choir || "전체";
      state.from = saved.from || "";
      state.to = saved.to || "";
      state.sort = saved.sort || "recent";
      state.favOnly = !!saved.favOnly;
    } else {
      let latest = "";
      ALL.forEach((s) => { if ((s.date || "") > latest) latest = s.date; });
      if (latest) { state.from = latest.slice(0, 7); state.to = latest.slice(0, 7); }
    }

    renderHome();
    renderControls();
    apply();

    // ── 딥링크 ?song=<유튜브 id> — 성경암송 앱의 「오늘의 찬양」이 이리로 보낸다 ──
    //   ⚠️ 전체(ALL)에서 찾는다. VIEW 는 화면 필터가 걸린 목록이라 거기서 찾으면
    //      필터 밖의 곡을 영영 못 연다.
    //   ⚠️ 큐에 **그 한 곡만** 넣는다 — updateNav 가 이전·다음을 잠그고 onEnded 도
    //      아무것도 안 해서, 끝나면 조용히 멈춘다. 더 듣고 싶으신 분은 플레이어를 닫으면
    //      바로 목록이 있다.
    //   ⚠️ 캐시가 낡아 여기서 못 찾을 수 있다(오늘의 찬양은 「한 번도 안 나온 곡」을 고르므로
    //      갓 올라온 곡이 오늘 곡일 수 있다) — 백그라운드 갱신(pendingRefresh)이 돌고 있으면
    //      그걸 한 번만 기다렸다가 다시 찾는다. 그래도 못 찾으면 아무것도 안 한다(그냥 홈이
    //      보인다) — 담당자가 숨겼거나 지운 곡이다.
    try {
      const wantSong = new URLSearchParams(location.search).get("song");
      if (wantSong) {
        let si = ALL.findIndex((s) => s.id === wantSong);
        if (si < 0 && pendingRefresh) {
          await pendingRefresh;
          si = ALL.findIndex((s) => s.id === wantSong);
        }
        // openPlayer 의 첫 인자는 큐(두 번째 인자) 안에서의 인덱스다 — 큐가 [ALL[si]] 한 곡뿐이라
        // 언제나 0 이다(si 를 그대로 넘기면 대부분 범위를 벗어나 조용히 안 열린다).
        if (si >= 0) openPlayer(0, [ALL[si]]);
      }
    } catch (e) {}

    { // 스플래시 최소 2초 노출(데이터가 빨리 와도 로고가 잠깐 보이게)
      const elapsed = Date.now() - (window.__splashStart || Date.now());
      setTimeout(() => { if (window.hideSplash) window.hideSplash(); }, Math.max(0, 2000 - elapsed));
    }
    logVisitOnce();

    // '전체 찬양 둘러보기' 접이식
    const bt = $("#browse-toggle"), bw = $("#browse");
    document.body.classList.remove("browse-open"); // 시작은 홈 모드(선택바 숨김)
    if (bt && bw) bt.addEventListener("click", () => {
      const willOpen = bw.hidden;
      bw.hidden = !willOpen;
      document.body.classList.toggle("browse-open", willOpen);
      bt.innerHTML = willOpen ? "🔼 둘러보기 접기" : "🔍 전체 찬양 둘러보기 ▾";
      if (willOpen) requestAnimationFrame(() => bw.scrollIntoView({ behavior: "smooth", block: "start" }));
    });

    // 스크롤 위치 복원(그리드 렌더 후)
    if (saved && saved.scroll) {
      requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, saved.scroll)));
      setTimeout(() => window.scrollTo(0, saved.scroll), 300);
    }

    // 스크롤/백그라운드 전환 시 위치 저장
    let st;
    window.addEventListener("scroll", () => { clearTimeout(st); st = setTimeout(saveState, 250); }, { passive: true });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveState(); });
    window.addEventListener("pagehide", saveState);
  })();
})();
