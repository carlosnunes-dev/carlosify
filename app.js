/* Carlosify — interface, rede e leitor. Depende de core.js (window.CarlosifyCore). */
(function () {
  'use strict';
  const C = window.CarlosifyCore;

  /* =========================================================
   * Armazenamento (localStorage com proteção contra falhas)
   * ========================================================= */
  const storage = (function () {
    try {
      const s = window.localStorage;
      const k = '__carlosify_test__';
      s.setItem(k, '1'); s.removeItem(k);
      return s;
    } catch (e) {
      const mem = {};
      return { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
    }
  })();

  let state = C.loadState(storage);
  let saveTimer = null;
  let storageWarned = false;
  /* save(): guarda uma alteração (e agenda a cópia de segurança).
   * save(true, true): só garante que o que está em memória fica escrito, sem contar como alteração. */
  function save(now, flushOnly, lazy) {
    clearTimeout(saveTimer);
    if (!flushOnly) { state.savedAt = Date.now(); scheduleBackup(lazy); }
    const run = () => {
      try { C.saveState(storage, state); }
      catch (e) {
        if (!storageWarned) { storageWarned = true; toast('Não foi possível guardar no navegador: o espaço disponível está cheio.'); }
      }
    };
    if (now) run(); else saveTimer = setTimeout(run, 250);
    if (!flushOnly && typeof cleanupDownloads === 'function') cleanupDownloads();
  }
  window.addEventListener('pagehide', () => { save(true, true); flushBackup(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { save(true, true); flushBackup(); } });

  /* =========================================================
   * Utilitários
   * ========================================================= */
  const $ = (sel, el) => (el || document).querySelector(sel);
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function safeUrl(u) {
    return /^(https?:|data:image\/|blob:)/i.test(u || '') ? u : '';
  }
  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const mm = h ? String(m).padStart(2, '0') : String(m);
    return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
  }
  function fmtDuration(sec) {
    if (!sec) return '';
    const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    if (h && m === 60) return (h + 1) + ' h';
    if (h) return h + ' h ' + String(m).padStart(2, '0') + ' min';
    return Math.max(1, m) + ' min';
  }
  const MONTHS = ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'];
  function fmtDate(ms) {
    if (!ms) return 'sem data';
    const d = new Date(ms), now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const diffDays = Math.floor((startToday - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / C.DAY);
    if (diffDays <= 0) return 'hoje';
    if (diffDays === 1) return 'ontem';
    if (diffDays < 7) return 'há ' + diffDays + ' dias';
    const base = d.getDate() + ' ' + MONTHS[d.getMonth()];
    return d.getFullYear() === now.getFullYear() ? base : base + ' ' + d.getFullYear();
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  /* =========================================================
   * Atualização do ecrã: em vez de substituir tudo (innerHTML), compara o HTML novo com o que
   * está no ecrã e só altera o que mudou. Mantém a posição da lista, o foco e as capas já carregadas.
   * Os elementos com data-key (ou data-ep, ou id) são reconhecidos mesmo que mudem de lugar.
   * ========================================================= */
  function keyOf(n) {
    return n.nodeType === 1 ? (n.getAttribute('data-key') || n.getAttribute('data-ep') || n.id || null) : null;
  }
  function morph(el, html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    morphChildren(el, tpl.content);
  }
  function morphChildren(from, to) {
    const keyed = new Map();
    for (const c of Array.from(from.childNodes)) { const k = keyOf(c); if (k && !keyed.has(k)) keyed.set(k, c); }
    let cur = from.firstChild;
    for (const t of Array.from(to.childNodes)) {
      const k = keyOf(t);
      let match = null;
      if (k) { const m = keyed.get(k); if (m && m.nodeName === t.nodeName) { match = m; keyed.delete(k); } }
      else if (cur && !keyOf(cur) && cur.nodeType === t.nodeType && cur.nodeName === t.nodeName) match = cur;
      if (match) {
        if (match === cur) cur = cur.nextSibling; else from.insertBefore(match, cur);
        morphNode(match, t);
      } else {
        from.insertBefore(t, cur);
      }
    }
    while (cur) { const n = cur.nextSibling; from.removeChild(cur); cur = n; }
  }
  function morphNode(a, b) {
    if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
    for (const at of Array.from(a.attributes)) if (!b.hasAttribute(at.name)) a.removeAttribute(at.name);
    for (const at of Array.from(b.attributes)) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
    if (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') {
      const v = b.getAttribute('value') || '';
      if (document.activeElement !== a && a.value !== v && a.type !== 'file') a.value = v;
      return;
    }
    morphChildren(a, b);
  }

  /* Ícones (SVG em linha) */
  const I = {
    queue: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h11M4 12h11M4 18h7"/><path d="M17 15v6l4-3z" fill="currentColor"/></svg>',
    done: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.7 2.7L16.5 9.5"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    library: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>',
    back15: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 11a11 11 0 1 1-1 9"/><path d="M6 5v6h6"/><text x="16.5" y="20.5" text-anchor="middle" font-size="9.5" font-weight="700" fill="currentColor" stroke="none" font-family="Inter, system-ui, sans-serif">15</text></svg>',
    fwd30: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M25 11a11 11 0 1 0 1 9"/><path d="M26 5v6h-6"/><text x="15.5" y="20.5" text-anchor="middle" font-size="9.5" font-weight="700" fill="currentColor" stroke="none" font-family="Inter, system-ui, sans-serif">30</text></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    checkAll: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2.5 12.5 4.5 4.5 9.5-9.5"/><path d="m12 16.5.5.5 9.5-9.5"/></svg>',
    undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
    unsub: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 3v5h5"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 21v-5h-5"/></svg>',
    sortDesc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4v16M3.5 16.5 7 20l3.5-3.5"/><path d="M14 6h7M14 11h5M14 16h3"/></svg>',
    sortAsc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 20V4M3.5 7.5 7 4l3.5 3.5"/><path d="M14 6h3M14 11h5M14 16h7"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
    rss: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 11a8 8 0 0 1 8 8M5 5a14 14 0 0 1 14 14"/><circle cx="6" cy="18" r="1.5" fill="currentColor"/></svg>',
    auto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h11a4 4 0 0 1 0 8H9"/><path d="m12 18-3-3 3-3"/></svg>',
    chevronLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    loader: '<svg class="spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9" /></svg>',
    speed: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 17a8.5 8.5 0 1 1 15 0"/><path d="m12 13 4-4"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5"/><path d="M5 20h14"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
  };

  /* Capas: do episódio, senão da série, senão um ícone discreto */
  const failedImgs = new Set();
  function coverHtml(primary, fallback, cls) {
    let a = safeUrl(primary), b = safeUrl(fallback);
    if (failedImgs.has(a)) a = '';
    if (failedImgs.has(b)) b = '';
    const src = a || b;
    const klass = cls || 'cover';
    if (!src) return `<div class="cover-ph ${klass === 'cover' ? '' : esc(klass)}" aria-hidden="true">${I.mic}</div>`;
    const fb = a && b && a !== b ? ` data-fallback="${esc(b)}"` : '';
    return `<img class="${esc(klass)}" src="${esc(src)}"${fb} alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
  }
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains('cover') && !img.classList.contains('sheet-cover')) return;
    failedImgs.add(img.getAttribute('src'));
    const fb = img.getAttribute('data-fallback');
    if (fb) { img.removeAttribute('data-fallback'); img.src = fb; return; }
    const ph = document.createElement('div');
    ph.className = 'cover-ph' + (img.classList.contains('sheet-cover') ? ' big' : '');
    ph.setAttribute('aria-hidden', 'true');
    ph.innerHTML = I.mic;
    img.replaceWith(ph);
  }, true);

  /* =========================================================
   * Rede: servidor local -> direto -> proxies públicos
   * ========================================================= */
  const PUBLIC_PROXIES = [
    { name: 'allorigins', make: u => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u) },
    { name: 'codetabs', make: u => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u) }
  ];
  let localProxy = null; // Promise<string|null>: prefixo do proxy próprio
  let preferredRoute = null;

  /* Proxy próprio: server.js (api/proxy), proxy.php no mesmo alojamento, ou o do apensarem.net
   * (a app no GitHub Pages usa este último; só aceita pedidos vindos dos endereços da app). */
  const REMOTE_PROXY = window.__carlosifyRemoteProxy !== undefined ? window.__carlosifyRemoteProxy
    : (/(^|\.)apensarem\.net$/.test(location.hostname) ? null : 'https://apensarem.net/carlosify/proxy.php');
  function hasLocalProxy() {
    if (!localProxy) {
      const ping = (u) => timedFetch(u, 2500).then(r => r.ok ? r.json() : null).then(j => !!(j && j.carlosify)).catch(() => false);
      const remote = () => REMOTE_PROXY && location.protocol === 'https:'
        ? ping(REMOTE_PROXY + '?ping=1').then(ok => ok ? REMOTE_PROXY + '?url=' : null) : null;
      localProxy = /^https?:$/.test(location.protocol)
        ? ping('api/ping').then(ok => ok ? 'api/proxy?url=' : ping('proxy.php?ping=1').then(ok2 => ok2 ? 'proxy.php?url=' : remote()))
        : Promise.resolve(null);
    }
    return localProxy;
  }

  function timedFetch(url, ms, opts) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    return fetch(url, Object.assign({ signal: ctrl.signal, credentials: 'omit' }, opts || {}))
      .finally(() => clearTimeout(t));
  }

  async function getText(url, ms) {
    const res = await timedFetch(url, ms || 20000);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    if (!text) throw new Error('Resposta vazia');
    return text;
  }

  function jsonp(url) {
    return new Promise((resolve, reject) => {
      const cb = '__carlosify_cb' + Math.random().toString(36).slice(2);
      const s = document.createElement('script');
      const timer = setTimeout(() => done(new Error('Tempo esgotado')), 12000);
      function done(err, data) {
        clearTimeout(timer);
        try { delete window[cb]; } catch (e) { window[cb] = undefined; }
        s.remove();
        err ? reject(err) : resolve(data);
      }
      window[cb] = data => done(null, JSON.stringify(data));
      s.onerror = () => done(new Error('JSONP falhou'));
      s.src = url + (url.includes('?') ? '&' : '?') + 'callback=' + cb;
      document.head.appendChild(s);
    });
  }

  class NetError extends Error {}

  /**
   * Tenta cada via até uma devolver conteúdo que `parse` aceite.
   * Se alguma via devolveu conteúdo mas nenhum foi aceite, propaga o erro de leitura
   * (ex.: feed inválido); se todas falharam na rede, lança NetError.
   */
  async function fetchWithFallback(url, parse, opts) {
    opts = opts || {};
    const routes = [];
    const own = await hasLocalProxy();
    if (own) routes.push({ name: 'local', get: () => getText(own + encodeURIComponent(url)) });
    const mixedBlocked = location.protocol === 'https:' && /^http:/i.test(url);
    if (!mixedBlocked) routes.push({ name: 'direct', get: () => getText(url) });
    if (opts.jsonp) routes.push({ name: 'jsonp', get: () => jsonp(url) });
    for (const p of PUBLIC_PROXIES) routes.push({ name: p.name, get: () => getText(p.make(url), 10000) });
    if (preferredRoute) {
      const i = routes.findIndex(r => r.name === preferredRoute);
      if (i > 0) routes.unshift(routes.splice(i, 1)[0]);
    }
    let parseErr = null;
    for (const r of routes) {
      let text;
      try { text = await r.get(); } catch (e) { continue; }
      try {
        const value = parse(text);
        preferredRoute = r.name;
        return value;
      } catch (e) {
        parseErr = parseErr || e;
      }
    }
    if (parseErr) throw parseErr;
    throw new NetError('Sem ligação ao serviço. Verifica a internet e tenta de novo.');
  }

  function fetchFeed(url) {
    return fetchWithFallback(url, text => C.parseFeed(text, url));
  }

  async function searchPodcasts(term) {
    const url = 'https://itunes.apple.com/search?media=podcast&entity=podcast&country=PT&lang=pt_pt&limit=30&term=' + encodeURIComponent(term);
    return fetchWithFallback(url, parseItunes, { jsonp: true });
  }
  function parseItunes(text) {
    const data = JSON.parse(text);
    if (!data || !Array.isArray(data.results)) throw new Error('Resposta inesperada do Apple Podcasts');
    return data.results.map(r => ({
      id: r.collectionId,
      title: r.collectionName || r.trackName || 'Sem título',
      author: r.artistName || '',
      image: r.artworkUrl600 || r.artworkUrl100 || r.artworkUrl60 || '',
      feedUrl: r.feedUrl || ''
    }));
  }
  async function lookupApple(id) {
    const url = 'https://itunes.apple.com/lookup?entity=podcast&country=PT&id=' + encodeURIComponent(id);
    const list = await fetchWithFallback(url, parseItunes, { jsonp: true });
    return list[0] || null;
  }

  /* =========================================================
   * Conta: os dados de cada utilizador ficam guardados no servidor (api.php)
   * ========================================================= */
  const ACCOUNT_KEY = 'carlosify:conta';
  const API_URL = window.__carlosifyApi
    || (/(^|\.)apensarem\.net$/.test(location.hostname) ? 'api.php' : 'https://apensarem.net/carlosify/api.php');
  // a posição de reprodução só segue de 5 em 5 min (e ao sair); as outras alterações seguem logo
  const [PUSH_DELAY, PUSH_MIN_GAP, PUSH_LAZY] = window.__carlosifySyncDelays || [3000, 20000, 5 * 60000];

  let account = (function () {
    try { const a = JSON.parse(storage.getItem(ACCOUNT_KEY) || 'null'); return a && a.user ? a : null; } catch (e) { return null; }
  })();
  // account = { user, token (null quando a sessão terminou), rev (versão do servidor em que estes dados se baseiam) }
  const sync = { busy: false, dirty: false, timer: null, lastPush: 0, lastAt: 0, error: '', again: false };

  function saveAccount() {
    try { if (account) storage.setItem(ACCOUNT_KEY, JSON.stringify(account)); else storage.removeItem(ACCOUNT_KEY); } catch (e) {}
  }
  function loggedIn() { return !!(account && account.token); }

  async function api(body, opts) {
    const res = await timedFetch(API_URL, (opts && opts.timeout) || 20000, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(body), credentials: 'omit', keepalive: !!(opts && opts.keepalive)
    });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    return { status: res.status, data: data || {} };
  }

  function sessionExpired() {
    if (!account) return;
    account.token = null; saveAccount();
    sync.error = 'A sessão terminou. Entra de novo para continuar a guardar no servidor.';
    toast(sync.error);
    if (currentRoute() === 'subscricoes') render();
  }

  function scheduleBackup(lazy) {
    if (!loggedIn()) return;
    sync.dirty = true;
    const wait = Math.max(lazy ? PUSH_LAZY : PUSH_DELAY, PUSH_MIN_GAP - (Date.now() - sync.lastPush));
    const due = Date.now() + wait;
    if (sync.timer && sync.due <= due) return;
    clearTimeout(sync.timer);
    sync.due = due;
    sync.timer = setTimeout(() => { sync.timer = null; pushNow(); }, wait);
  }

  /* Junta os dados do servidor com os deste dispositivo (sem perder nada) */
  function applyMerged(remoteData) {
    const before = JSON.stringify(state);
    const merged = C.mergeStates(state, remoteData || C.emptyState());
    if (!audio.paused && state.current) { merged.current = state.current; if (state.progress[state.current] != null) merged.progress[state.current] = state.progress[state.current]; }
    delete merged.prefs.syncCode;
    if (JSON.stringify(merged) === before) return false;
    const curBefore = state.current;
    state = merged;
    try { C.saveState(storage, state); } catch (e) {}
    if (state.current !== curBefore && audio.paused) restorePlayer();
    if (!document.activeElement || !document.activeElement.matches('input')) { render(); renderPlayer(); }
    return true;
  }

  async function pushNow(opts) {
    opts = opts || {};
    if (!loggedIn()) return;
    if (sync.busy) { sync.again = true; return; }
    clearTimeout(sync.timer); sync.timer = null;
    sync.busy = true; sync.dirty = false; sync.lastPush = Date.now();
    updateBackupStatus();
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        // só deixa ficar sem subscrições se o utilizador cancelou a última desde a última gravação
        const lastRemoval = Math.max(0, ...Object.values(state.removed.subs));
        const allowEmpty = Object.keys(state.subs).length === 0 && lastRemoval > (account.syncedAt || 0);
        const dados = C.compactState(state);
        const r = await api({ acao: 'guardar', token: account.token, rev: account.rev || 0, dados, permitirVazio: allowEmpty }, { keepalive: opts.keepalive && JSON.stringify(dados).length < 60000 });
        if (r.status === 200) { account.rev = r.data.rev; account.syncedAt = sync.lastPush; saveAccount(); sync.lastAt = Date.now(); sync.error = ''; break; }
        if (r.status === 401) { sessionExpired(); break; }
        if (r.status === 409) { account.rev = r.data.rev; saveAccount(); applyMerged(r.data.dados); continue; }
        if (r.status === 422) { // o servidor recusou apagar tudo: junta com o que lá está
          const cur = await api({ acao: 'ler', token: account.token });
          if (cur.status !== 200) throw new Error('HTTP ' + cur.status);
          account.rev = cur.data.rev; saveAccount(); applyMerged(cur.data.dados); continue;
        }
        throw new Error('HTTP ' + r.status);
      }
    } catch (e) {
      sync.dirty = true;
      sync.error = 'Sem ligação ao servidor: as alterações ficam neste dispositivo e são enviadas mais tarde.';
    } finally {
      sync.busy = false;
      updateBackupStatus();
      if (sync.again) { sync.again = false; scheduleBackup(); }
    }
  }

  /* Ao sair da app, envia o que ficou por enviar */
  function flushBackup() {
    if (!loggedIn() || !sync.dirty) return;
    pushNow({ keepalive: true });
  }

  /* Ao abrir (e ao voltar à app): traz o que outros dispositivos guardaram */
  async function pullNow() {
    if (!loggedIn() || sync.busy) return;
    try {
      const r = await api({ acao: 'ler', token: account.token }, { timeout: 15000 });
      if (r.status === 401) { sessionExpired(); return; }
      if (r.status !== 200) throw new Error('HTTP ' + r.status);
      const remote = r.data.dados ? C.normalizeState(r.data.dados) : null;
      if (r.data.rev !== account.rev) {
        account.rev = r.data.rev; saveAccount();
        applyMerged(remote);
      }
      if (!remote || !C.sameContent(C.mergeStates(remote, C.emptyState()), C.mergeStates(C.compactState(state), C.emptyState())) || sync.dirty) pushNow();
      else { sync.lastAt = Date.now(); sync.error = ''; updateBackupStatus(); }
    } catch (e) {
      sync.error = 'Sem ligação ao servidor: as alterações ficam neste dispositivo e são enviadas mais tarde.';
      updateBackupStatus();
    }
  }

  async function login(user, pass, register) {
    user = (user || '').trim();
    if (!user || !pass) { toast('Escreve o nome de utilizador e a senha.'); return; }
    sync.loginBusy = true; sync.lastUser = user;
    document.querySelectorAll('[data-form="login"] button').forEach(b => { b.disabled = true; });
    try {
      const r = await api({ acao: register ? 'registar' : 'entrar', utilizador: user, senha: pass });
      if (r.status !== 200) { toast(r.data.erro || 'Não foi possível entrar (erro ' + r.status + ').'); return; }
      const name = r.data.utilizador;
      const prevUser = account && account.user;
      account = { user: name, token: r.data.token, rev: -1 };
      const d = await api({ acao: 'ler', token: account.token });
      if (d.status !== 200) { toast('Entraste, mas não foi possível ler os dados. Tenta de novo.'); account.rev = 0; saveAccount(); return; }
      // Os dados deste dispositivo eram de outra pessoa: começa só com os da conta
      if (prevUser && prevUser !== name) { userPause(); state = C.emptyState(); }
      account.rev = d.data.rev; saveAccount();
      const remote = d.data.dados ? C.normalizeState(d.data.dados) : null;
      const localCount = Object.keys(state.subs).length;
      applyMerged(remote);
      state.savedAt = Date.now();
      save(true);
      await pushNow();
      render(); renderPlayer();
      const n = Object.keys(state.subs).length;
      toast((register ? 'Conta criada. ' : 'Olá, ' + name + '. ') + plural(n, 'subscrição guardada', 'subscrições guardadas') + ' na tua conta.'
        + (localCount && remote && Object.keys(remote.subs).length ? ' Juntei as deste dispositivo.' : ''));
    } catch (e) {
      toast('Sem ligação ao servidor. Tenta de novo.');
    } finally {
      sync.loginBusy = false;
      if (loggedIn()) { if (currentRoute() === 'subscricoes') render(); }
      else document.querySelectorAll('[data-form="login"] button').forEach(b => { b.disabled = false; });
    }
  }

  function logout() {
    modal({
      title: 'Sair da conta?',
      text: 'As tuas subscrições e episódios ouvidos ficam guardados na conta. Este dispositivo fica sem dados até voltares a entrar.',
      confirm: 'Sair', cancel: 'Cancelar',
      onConfirm: async () => {
        if (sync.dirty || sync.timer) await pushNow();
        try { await api({ acao: 'sair', token: account.token }, { timeout: 8000 }); } catch (e) {}
        stopPlayer();
        account = null; saveAccount();
        state = C.emptyState();
        save(true, true);
        render(); renderPlayer();
        toast('Saíste da conta.');
      }
    });
  }

  /* Junta uma cópia (ficheiro) aos dados atuais, sem apagar nada */
  function mergeIn(data, label) {
    const before = Object.keys(state.subs).length;
    state = C.mergeStates(state, data);
    delete state.prefs.syncCode;
    save(true);
    if (state.current && audio.paused) restorePlayer();
    render(); renderPlayer();
    const added = Object.keys(state.subs).length - before;
    toast('Juntei a ' + label + ': ' + plural(added, 'subscrição nova', 'subscrições novas') + '.');
  }

  function exportFile() {
    const blob = new Blob([JSON.stringify(C.compactState(state))], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'carlosify-copia-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('Ficheiro de cópia criado.');
  }

  function backupSummary(st) {
    const n = Object.keys(st.subs).length;
    const when = st.savedAt ? new Date(st.savedAt).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) : 'data desconhecida';
    return plural(n, 'série', 'séries') + ', guardada a ' + when;
  }

  function importFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      let data = null;
      try { data = C.normalizeState(JSON.parse(String(reader.result))); } catch (e) {}
      if (!data) { toast('Este ficheiro não é uma cópia do Carlosify.'); return; }
      modal({
        title: 'Importar esta cópia?',
        text: 'Cópia: ' + backupSummary(data) + '. As subscrições e episódios ouvidos do ficheiro juntam-se aos que já tens.',
        confirm: 'Importar', cancel: 'Cancelar',
        onConfirm: () => mergeIn(data, 'cópia do ficheiro')
      });
    };
    reader.onerror = () => toast('Não foi possível ler o ficheiro.');
    reader.readAsText(file);
  }

  function backupStatusText() {
    if (sync.busy) return 'A guardar…';
    if (sync.error) return sync.error;
    if (sync.lastAt) return 'Guardado no servidor às ' + new Date(sync.lastAt).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) + '.';
    return 'Cada alteração é guardada no servidor.';
  }
  function updateBackupStatus() {
    const el = document.getElementById('backup-status');
    if (el) el.textContent = backupStatusText();
  }

  function accountHtml() {
    if (loggedIn()) {
      return `<section class="settings account" aria-label="Conta">
        <div class="setting-name">Conta: <strong>${esc(account.user)}</strong></div>
        <div class="setting-hint">As subscrições e os episódios ouvidos ficam guardados na tua conta. Entra com o mesmo utilizador noutro dispositivo para teres tudo igual.</div>
        <div class="setting-hint" id="backup-status">${esc(backupStatusText())}</div>
        <div class="controls"><button class="btn" data-action="logout">Sair</button></div>
      </section>`;
    }
    const busy = sync.loginBusy ? ' disabled' : '';
    const expired = account && account.user && !account.token;
    return `<section class="settings account" aria-label="Conta">
      <div class="setting-name">${expired ? 'Entra de novo' : 'Entrar ou criar conta'}</div>
      <div class="setting-hint">${expired ? 'A sessão terminou. Os dados deste dispositivo juntam-se aos da conta quando entrares.' : 'Com uma conta, as subscrições e os episódios ouvidos ficam guardados no servidor e não se perdem se o navegador apagar os dados.'}</div>
      <form class="login" data-form="login">
        <label class="sr-only" for="login-user">Nome de utilizador</label>
        <input class="field" id="login-user" name="user" type="text" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="Nome de utilizador" value="${esc(account ? account.user : (sync.lastUser || ''))}" required>
        <label class="sr-only" for="login-pass">Senha</label>
        <input class="field" id="login-pass" name="pass" type="password" autocomplete="current-password" placeholder="Senha" required>
        <div class="controls">
          <button class="btn primary" type="submit" data-mode="entrar"${busy}>Entrar</button>
          <button class="btn" type="submit" data-mode="registar"${busy}>Criar conta</button>
        </div>
      </form>
    </section>`;
  }

  function backupHtml() {
    return `<section class="settings" aria-label="Cópia de segurança">
      <div class="setting-name">Cópia em ficheiro</div>
      <div class="controls">
        <button class="btn" data-action="export">Exportar</button>
        <label class="btn" for="import-file">Importar</label>
        <input class="sr-only" id="import-file" type="file" accept="application/json,.json">
      </div>
    </section>`;
  }

  /* =========================================================
   * Navegação
   * ========================================================= */
  const ROUTES = {
    'por-ouvir': { label: 'Por ouvir', icon: I.queue },
    'ja-ouvidos': { label: 'Já ouvidos', icon: I.done },
    'descobrir': { label: 'Descobrir', icon: I.search },
    'subscricoes': { label: 'Subscrições', icon: I.library }
  };
  function currentRoute() {
    const h = (location.hash || '').replace('#', '');
    if (/^serie-/.test(h) && state.subs[h.slice(6)]) return 'serie';
    return ROUTES[h] ? h : 'por-ouvir';
  }
  const seriesUi = { id: null, q: '', limit: 50 };
  window.addEventListener('hashchange', () => {
    if (location.hash === '#tocar') { handlePlayLink(); return; }
    listenedLimit = 60;
    if (currentRoute() === 'serie') { const id = location.hash.slice(7); if (seriesUi.id !== id) Object.assign(seriesUi, { id, q: '', limit: 50 }); }
    render(); window.scrollTo(0, 0);
  });
  function handlePlayLink() {
    try { history.replaceState(null, '', '#por-ouvir'); } catch (e) { location.hash = 'por-ouvir'; }
    render();
    startPlayback();
  }

  function renderNav() {
    const route = currentRoute();
    const pending = C.queue(state).length;
    morph($('#nav'), Object.keys(ROUTES).map(k => {
      const r = ROUTES[k];
      const dot = k === 'por-ouvir' && pending ? `<span class="dot">${pending > 99 ? '99+' : pending}</span>` : '';
      const active = k === route || (route === 'serie' && k === 'subscricoes');
      return `<a href="#${k}" ${active ? 'aria-current="page"' : ''}>${r.icon}<span>${r.label}</span>${dot}</a>`;
    }).join(''));
  }

  /* =========================================================
   * Vistas
   * ========================================================= */
  const ui = {
    refreshing: false,
    search: { query: '', status: 'idle', results: [], error: '' },
    subscribing: {},     // feedUrl -> true
    rss: { value: '', status: 'idle', error: '' }
  };
  let listenedLimit = 60;

  function render() {
    renderNav();
    const route = currentRoute();
    const view = $('#view');
    const html = route === 'por-ouvir' ? viewQueue() : route === 'ja-ouvidos' ? viewListened()
      : route === 'descobrir' ? viewDiscover() : route === 'serie' ? viewSeries() : viewSubs();
    // ao mudar de secção, troca tudo; dentro da mesma secção, só o que mudou
    const rkey = route === 'serie' ? 'serie-' + seriesUi.id : route;
    if (view.dataset.route !== rkey) { view.innerHTML = html; view.dataset.route = rkey; } else morph(view, html);
    document.title = (route === 'serie' ? state.subs[seriesUi.id].title : ROUTES[route].label) + ' · Carlosify';
  }

  function topbar(title, countText, extra) {
    return `<header class="topbar">
      <div class="topbar-row"><span class="brand">Carlosify</span></div>
      <div class="topbar-row"><h1>${esc(title)}</h1><span class="spacer"></span>${countText ? `<span class="count">${esc(countText)}</span>` : ''}</div>
      ${extra || ''}
    </header>`;
  }

  function epRow(ep, opts) {
    opts = opts || {};
    const sub = state.subs[ep.subId] || {};
    const playing = state.current === ep.id;
    const prog = state.progress[ep.id];
    const meta = [];
    if (opts.showSeries) meta.push(`<span class="series">${esc(sub.title)}</span>`);
    const dl = downloads.urls[ep.id] ? `<span class="dl-mark" title="Descarregado">${I.download}<span class="sr-only">Descarregado. </span></span> ` : '';
    meta.push(esc(fmtDate(ep.pubDate)));
    if (prog && ep.duration) meta.push(esc('faltam ' + fmtDuration(Math.max(60, ep.duration - prog))));
    else if (ep.duration) meta.push(esc(fmtDuration(ep.duration)));
    const bar = prog && ep.duration ? `<div class="ep-bar"><span style="width:${Math.min(100, prog / ep.duration * 100).toFixed(1)}%"></span></div>` : '';
    const isListened = !!state.listened[ep.id];
    if (opts.series) opts.listened = isListened;
    const listenedInfo = opts.listened ? reasonTag(state.listened[ep.id]) : '';
    const action = opts.series && isListened
      ? `<button class="btn" data-action="requeue" data-id="${ep.id}" aria-label="Marcar como não ouvido: ${esc(ep.title)}">${I.undo}<span>Não ouvido</span></button>`
      : opts.listened
      ? `<button class="btn" data-action="requeue" data-id="${ep.id}" aria-label="Voltar à fila: ${esc(ep.title)}">${I.undo}<span>Voltar à fila</span></button>`
      : `<button class="check-btn" data-action="mark" data-id="${ep.id}" aria-label="Marcar como ouvido: ${esc(ep.title)}" title="Marcar como ouvido">${I.check}</button>`;
    return `<li class="ep${playing ? ' playing' : ''}" data-ep="${ep.id}">
      <button class="ep-play" data-action="play" data-id="${ep.id}" aria-label="Ouvir ${esc(ep.title)}">
        ${coverHtml(ep.image, sub.image)}
        <span class="ep-text">
          <span class="ep-title">${esc(ep.title)}</span>
          <span class="ep-meta">${dl}${meta.join(' · ')}</span>
          ${listenedInfo}${bar}
        </span>
      </button>
      <div class="ep-actions">${action}</div>
    </li>`;
  }

  function reasonTag(l) {
    if (!l) return '';
    const map = { auto: ['Regra dos 14 dias', 'auto'], finished: ['Terminado', ''], manual: ['Marcado', ''], batch: ['Marcado em lote', ''] };
    const [label, cls] = map[l.reason] || map.manual;
    return `<span><span class="tag ${cls}">${esc(label)}</span></span>`;
  }

  function viewQueue() {
    const subsCount = Object.keys(state.subs).length;
    const order = state.prefs.order;
    const viewMode = state.prefs.view;
    const items = C.queue(state);
    const controls = `<div class="controls">
      <div class="segmented" role="group" aria-label="Vista">
        <button data-action="view" data-value="date" aria-pressed="${viewMode === 'date'}">Por data</button>
        <button data-action="view" data-value="series" aria-pressed="${viewMode === 'series'}">Por série</button>
      </div>
      <button class="btn" data-action="order" aria-label="Inverter ordem" title="Inverter ordem">${order === 'desc' ? I.sortDesc : I.sortAsc}<span>${order === 'desc' ? 'Recentes primeiro' : 'Antigos primeiro'}</span></button>
      <span class="spacer"></span>
      <button class="btn" data-action="refresh" ${ui.refreshing || !subsCount ? 'disabled' : ''}>${ui.refreshing ? I.loader : I.refresh}<span>${ui.refreshing ? 'A atualizar…' : 'Atualizar'}</span></button>
    </div>`;
    const head = topbar('Por ouvir', items.length ? plural(items.length, 'episódio', 'episódios') : '', controls);
    if (!subsCount) {
      return head + `<div class="empty">${I.search}<h2>Ainda não tens subscrições</h2><p>Procura um podcast ou cola um link RSS para começar a tua fila.</p>${loggedIn() ? '' : '<a class="btn primary" href="#subscricoes">Entrar na conta</a> '}<a class="btn${loggedIn() ? ' primary' : ''}" href="#descobrir">Descobrir podcasts</a></div>`;
    }
    if (!items.length) {
      return head + `<div class="empty">${I.done}<h2>Estás em dia</h2><p>Não há episódios por ouvir. Usa «Atualizar» para procurar novos episódios.</p></div>`;
    }
    if (viewMode === 'series') {
      return head + C.queueBySeries(state, order).map(g => {
        const s = g.sub;
        return `<section class="group" data-key="g-${s.id}" aria-label="${esc(s.title)}">
          <div class="group-head">
            ${coverHtml(s.image, '', 'cover')}
            <div style="min-width:0"><div class="group-name">${esc(s.title)}</div><div class="group-sub">${plural(g.episodes.length, 'por ouvir', 'por ouvir')}</div></div>
            <div class="group-actions">
              <button class="icon-btn small" data-action="unsub" data-sub="${s.id}" aria-label="Cancelar subscrição de ${esc(s.title)}" title="Cancelar subscrição">${I.unsub}</button>
              <button class="icon-btn small" data-action="markall" data-sub="${s.id}" aria-label="Marcar todos como ouvidos" title="Marcar todos como ouvidos">${I.checkAll}</button>
              <button class="auto-toggle" role="switch" data-action="autoplay" data-sub="${s.id}" aria-checked="${s.autoplay}" aria-label="Reprodução automática de ${esc(s.title)}" title="Reprodução automática ${s.autoplay ? 'ligada' : 'desligada'}">${I.auto}<span>Auto</span></button>
            </div>
          </div>
          <ul class="list">${g.episodes.map(ep => epRow(ep)).join('')}</ul>
        </section>`;
      }).join('');
    }
    return head + `<ul class="list">${items.map(ep => epRow(ep, { showSeries: true })).join('')}</ul>`;
  }

  function viewListened() {
    const items = C.listenedList(state);
    const head = topbar('Já ouvidos', items.length ? plural(items.length, 'episódio', 'episódios') : '');
    if (!items.length) {
      return head + `<div class="empty">${I.done}<h2>Nada por aqui</h2><p>Os episódios que terminares ou marcares como ouvidos aparecem nesta lista.</p></div>`;
    }
    const shown = items.slice(0, listenedLimit);
    const more = items.length > shown.length
      ? `<div class="more"><button class="btn" data-action="more">Mostrar mais (${items.length - shown.length})</button></div>` : '';
    return head + `<ul class="list">${shown.map(ep => epRow(ep, { showSeries: true, listened: true })).join('')}</ul>` + more;
  }

  function viewDiscover() {
    const s = ui.search;
    let body = '';
    if (s.status === 'loading') body = `<div class="loading">${I.loader}<span>A procurar no Apple Podcasts…</span></div>`;
    else if (s.status === 'error') body = `<p class="notice error" role="alert">${esc(s.error)}</p>`;
    else if (s.status === 'done' && !s.results.length) body = `<div class="empty">${I.search}<h2>Sem resultados</h2><p>Não encontrámos podcasts para «${esc(s.query)}». Experimenta outro nome ou o autor.</p></div>`;
    else if (s.status === 'done') {
      body = `<ul class="list">${s.results.map((r, i) => {
        const subbed = r.feedUrl && state.subs[C.subIdFor(r.feedUrl)];
        const busy = ui.subscribing[r.feedUrl];
        let btn;
        if (!r.feedUrl) btn = `<button class="btn" disabled>Sem RSS</button>`;
        else if (subbed) btn = `<button class="btn" disabled>${I.check}<span>Subscrito</span></button>`;
        else if (busy) btn = `<button class="btn primary" disabled>${I.loader}<span>A subscrever</span></button>`;
        else btn = `<button class="btn primary" data-action="subscribe" data-index="${i}">${I.plus}<span>Subscrever</span></button>`;
        return `<li class="result">${coverHtml(r.image, '', 'cover')}<div style="min-width:0"><div class="result-title">${esc(r.title)}</div><div class="result-author">${esc(r.author)}</div></div>${btn}</li>`;
      }).join('')}</ul>`;
    } else {
      body = `<p class="hint">Pesquisa por nome do podcast ou do autor no catálogo português do Apple Podcasts.</p>`;
    }
    const r = ui.rss;
    const rssStatus = r.status === 'loading' ? `<div class="loading">${I.loader}<span>A ler o feed…</span></div>`
      : r.status === 'error' ? `<p class="notice error" role="alert">${esc(r.error)}</p>` : '';
    return topbar('Descobrir', '', `<form class="search" data-form="search" role="search">
        <label class="sr-only" for="q">Pesquisar podcasts</label>
        <input class="field" id="q" name="q" type="search" placeholder="Nome do podcast ou autor" value="${esc(s.query)}" autocomplete="off" enterkeyhint="search">
        <button class="btn primary" type="submit" aria-label="Pesquisar">${I.search}</button>
      </form>`) + body + `
      <h2 class="section-title">Subscrever por link RSS</h2>
      <form class="search" data-form="rss">
        <label class="sr-only" for="rss">Link do feed RSS</label>
        <input class="field" id="rss" name="rss" type="url" inputmode="url" placeholder="https://exemplo.pt/feed.xml" value="${esc(r.value)}" autocomplete="off">
        <button class="btn primary" type="submit" ${r.status === 'loading' ? 'disabled' : ''}>${I.rss}<span>Subscrever</span></button>
      </form>
      <p class="hint">Também aceita links de páginas do Apple Podcasts (podcasts.apple.com).</p>
      ${rssStatus}`;
  }

  function viewSeries() {
    const s = state.subs[seriesUi.id];
    return `<header class="topbar">
        <div class="topbar-row"><a class="btn" href="#subscricoes" aria-label="Voltar às subscrições">${I.chevronLeft}<span>Subscrições</span></a></div>
        <div class="series-head">${coverHtml(s.image, '', 'cover')}<div style="min-width:0"><h1 class="series-title">${esc(s.title)}</h1>
          <div class="count" id="serie-count">${esc(seriesCountText())}</div></div></div>
        <form class="search" data-form="serie" role="search">
          <label class="sr-only" for="serie-q">Pesquisar episódios desta série</label>
          <input class="field" id="serie-q" type="search" placeholder="Pesquisar episódios" value="${esc(seriesUi.q)}" autocomplete="off" enterkeyhint="search">
        </form>
      </header><div id="serie-list">${seriesListHtml()}</div>`;
  }
  function seriesListHtml() {
    const s = state.subs[seriesUi.id];
    if (!s) return '';
    const items = C.seriesEpisodes(state, s.id, seriesUi.q);
    if (!items.length) return `<div class="empty">${I.search}<h2>Sem resultados</h2><p>Nenhum episódio desta série tem «${esc(seriesUi.q)}» no título.</p></div>`;
    const shown = items.slice(0, seriesUi.limit);
    const more = items.length > shown.length
      ? `<div class="more"><button class="btn" data-action="serie-more">Carregar mais (${items.length - shown.length})</button></div>` : '';
    return `<p class="hint">${seriesUi.q ? plural(items.length, 'resultado', 'resultados') + ' · ' : ''}A mostrar ${shown.length} de ${items.length}</p>
      <ul class="list">${shown.map(ep => epRow(ep, { series: true })).join('')}</ul>${more}`;
  }
  function seriesCountText() {
    const s = state.subs[seriesUi.id];
    const total = C.seriesEpisodes(state, s.id, '').length;
    return (s.author ? s.author + ' · ' : '') + plural(total, 'episódio', 'episódios') + ' · ' + C.pendingCount(state, s.id) + ' por ouvir';
  }
  function renderSeriesList() {
    const c = document.getElementById('serie-count');
    if (c) c.textContent = seriesCountText();
    renderNav();
    const el = document.getElementById('serie-list');
    if (el) morph(el, seriesListHtml()); else render();
  }
  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'serie-q') { seriesUi.q = e.target.value; seriesUi.limit = 50; renderSeriesList(); }
  });

  function viewSubs() {
    const subs = Object.values(state.subs).sort((a, b) => a.title.localeCompare(b.title, 'pt'));
    const head = topbar('Subscrições', subs.length ? plural(subs.length, 'série', 'séries') : '');
    if (!subs.length) {
      return head + `<div class="empty">${I.library}<h2>Sem subscrições</h2><p>Quando subscreveres um podcast, ele aparece aqui.${loggedIn() ? '' : ' Se já tens conta, entra abaixo para recuperares as tuas subscrições.'}</p><a class="btn primary" href="#descobrir">Descobrir podcasts</a></div>` + accountHtml() + backupHtml() + settingsHtml();
    }
    return head + accountHtml() + settingsHtml() + downloadsHtml() + backupHtml() + `<div class="subs">${subs.map(s => {
      const n = C.pendingCount(state, s.id);
      return `<article class="sub-card" data-key="c-${s.id}">
        <a class="sub-open" href="#serie-${s.id}" aria-label="Ver episódios de ${esc(s.title)}">
          ${coverHtml(s.image, '', 'cover')}
          <div style="min-width:0">
            <div class="sub-name">${esc(s.title)}</div>
            <div class="sub-meta">${s.author ? esc(s.author) + ' · ' : ''}<span class="badge ${n ? '' : 'zero'}">${n}</span> por ouvir</div>
          </div>
        </a>
        <button class="btn danger" data-action="unsub" data-sub="${s.id}" aria-label="Cancelar subscrição de ${esc(s.title)}">Cancelar</button>
      </article>`;
    }).join('')}</div>`;
  }

  function settingsHtml() {
    const on = !!state.prefs.autoStart;
    return `<section class="settings" aria-label="Reprodução no carro">
      <div class="setting">
        <div style="min-width:0"><div class="setting-name">Começar a tocar ao abrir</div>
        <div class="setting-hint">Retoma o último episódio (ou o primeiro da fila) assim que a app abre. Útil com uma automação do telemóvel ao ligar ao carro.</div></div>
        <button class="switch" role="switch" data-action="autostart" aria-checked="${on}" aria-label="Começar a tocar ao abrir"><span></span></button>
      </div>
      <div class="setting">
        <div style="min-width:0"><div class="setting-name">Retomar ao ligar ao carro</div>
        <div class="setting-hint">Se a reprodução parou porque o Bluetooth desligou (recua 30 s), retoma quando o telemóvel voltar a ligar, com a app aberta.</div></div>
        <button class="switch" role="switch" data-action="btresume" aria-checked="${state.prefs.btResume !== false}" aria-label="Retomar ao ligar ao carro"><span></span></button>
      </div>
      <div class="setting-hint">Versão ${esc(window.CARLOSIFY_VERSION || '')}</div>
      <div class="setting-hint">Link direto para automações: <code class="sel">${esc(location.href.split('#')[0])}#tocar</code></div>
    </section>`;
  }

  /* =========================================================
   * Ações
   * ========================================================= */
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const a = el.dataset.action;
    const id = el.dataset.id;
    const subId = el.dataset.sub;
    switch (a) {
      case 'play': playEpisode(id, { userInitiated: true }); break;
      case 'mark':
        C.markListened(state, id, 'manual');
        if (currentRoute() === 'serie') { save(); renderSeriesList(); renderNav(); toast('Marcado como ouvido.'); break; }
        if (state.current === id && !audio.paused) { /* continua a tocar; fica marcado */ }
        save(); render(); toast('Marcado como ouvido.'); break;
      case 'requeue':
        C.requeue(state, id); save(); if (currentRoute() === 'serie') renderSeriesList(); else render(); toast('Marcado como não ouvido. Está em «Por ouvir».'); break;
      case 'markall': {
        const s = state.subs[subId];
        const n = C.markAllListened(state, subId);
        save(); render(); toast(plural(n, 'episódio', 'episódios') + ' de «' + (s ? s.title : '') + '» marcados como ouvidos.'); break;
      }
      case 'autoplay': {
        const s = state.subs[subId];
        C.setAutoplay(state, subId, !s.autoplay); save(); render();
        toast('Reprodução automática ' + (s.autoplay ? 'ligada' : 'desligada') + ' para «' + s.title + '».'); break;
      }
      case 'unsub': confirmUnsub(subId); break;
      case 'view': state.prefs.view = el.dataset.value; save(); render(); break;
      case 'order': state.prefs.order = state.prefs.order === 'desc' ? 'asc' : 'desc'; save(); render(); break;
      case 'refresh': refreshAll(); break;
      case 'subscribe': subscribeResult(Number(el.dataset.index)); break;
      case 'more': listenedLimit += 100; render(); break;
      case 'toggle': togglePlay(); break;
      case 'rate': cycleRate(); break;
      case 'download': downloadEpisode(id || state.current); break;
      case 'download-cancel': cancelDownload(id || state.current); break;
      case 'download-delete': deleteDownload(id || state.current, true); break;
      case 'downloads-clear': clearDownloads(); break;
      case 'back': seekBy(-15); break;
      case 'fwd': seekBy(30); break;
      case 'open-player': openSheet(); break;
      case 'close-player': closeSheet(); break;
      case 'player-mark': {
        if (!state.current) break;
        C.markListened(state, state.current, 'manual'); save(); render(); renderPlayer(); toast('Marcado como ouvido.'); break;
      }
      case 'autostart':
        state.prefs.autoStart = !state.prefs.autoStart; save(); render();
        toast(state.prefs.autoStart ? 'A app começa a tocar quando a abrires.' : 'Arranque automático desligado.'); break;
      case 'export': exportFile(); break;
      case 'btresume':
        state.prefs.btResume = state.prefs.btResume === false; save(); render();
        toast(state.prefs.btResume ? 'Retoma ao ligar ao carro.' : 'Não retoma ao ligar ao carro.'); break;
      case 'serie-more': seriesUi.limit += 50; renderSeriesList(); break;
      case 'logout': logout(); break;
      case 'retry-audio': playEpisode(state.current, { userInitiated: true }); break;
    }
  });

  document.addEventListener('change', (e) => {
    if (e.target && e.target.id === 'import-file' && e.target.files && e.target.files[0]) {
      importFile(e.target.files[0]);
      e.target.value = '';
    }
  });

  document.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-form]');
    if (!form) return;
    e.preventDefault();
    if (form.dataset.form === 'search') doSearch(form.q.value.trim());
    if (form.dataset.form === 'rss') subscribeRss(form.rss.value.trim());
    if (form.dataset.form === 'login') login(form.user.value, form.pass.value, !!(e.submitter && e.submitter.dataset.mode === 'registar'));
    if (form.dataset.form === 'serie') { const i = form.querySelector('input'); if (i) i.blur(); }
  });

  async function doSearch(q) {
    ui.search.query = q;
    if (!q) { ui.search.status = 'idle'; render(); return; }
    ui.search.status = 'loading'; render();
    try {
      const results = await searchPodcasts(q);
      if (ui.search.query !== q) return;
      ui.search.results = results;
      ui.search.status = 'done';
    } catch (e) {
      if (ui.search.query !== q) return;
      ui.search.status = 'error';
      ui.search.error = e instanceof NetError ? 'Não foi possível contactar o Apple Podcasts. Verifica a ligação e tenta de novo.' : 'A pesquisa falhou: ' + e.message;
    }
    if (currentRoute() === 'descobrir') render();
  }

  async function subscribeFeed(feedUrl, meta) {
    const feed = await fetchFeed(feedUrl);
    const res = C.addSubscription(state, feed, feedUrl, Date.now(), meta);
    save(true);
    return res;
  }

  async function subscribeResult(i) {
    const r = ui.search.results[i];
    if (!r || !r.feedUrl) return;
    ui.subscribing[r.feedUrl] = true; render();
    try {
      const res = await subscribeFeed(r.feedUrl, r);
      toast(`Subscreveste «${res.sub.title}». ${plural(res.pending, 'episódio', 'episódios')} por ouvir.`);
    } catch (e) {
      toast(feedErrorMessage(e));
    } finally {
      delete ui.subscribing[r.feedUrl];
      render();
    }
  }

  async function subscribeRss(value) {
    ui.rss.value = value;
    if (!value) return;
    let url = value;
    if (!/^[a-z]+:\/\//i.test(url)) url = 'https://' + url;
    try { new URL(C.normalizeFeedUrl(url)); } catch (e) {
      ui.rss.status = 'error'; ui.rss.error = 'O link não é válido. Cola o endereço completo do feed RSS.'; render(); return;
    }
    ui.rss.status = 'loading'; render();
    try {
      const apple = url.match(/podcasts\.apple\.com\/.*\/id(\d+)/i) || url.match(/podcasts\.apple\.com\/.*[?&]id=(\d+)/i);
      let meta = {};
      if (apple) {
        const found = await lookupApple(apple[1]);
        if (!found || !found.feedUrl) throw new C.FeedError('Este podcast do Apple Podcasts não tem feed RSS público.', 'invalid');
        url = found.feedUrl; meta = found;
      }
      const res = await subscribeFeed(C.normalizeFeedUrl(url), meta);
      ui.rss = { value: '', status: 'idle', error: '' };
      toast(res.isNew ? `Subscreveste «${res.sub.title}». ${plural(res.pending, 'episódio', 'episódios')} por ouvir.` : `Já estavas subscrito em «${res.sub.title}». Feed atualizado.`);
    } catch (e) {
      ui.rss.status = 'error';
      ui.rss.error = feedErrorMessage(e);
    }
    render();
  }

  function feedErrorMessage(e) {
    if (e instanceof NetError) return 'Não foi possível descarregar o feed. Verifica o link e a ligação à internet.';
    if (e instanceof C.FeedError) return e.message;
    return 'Não foi possível ler o feed: ' + (e && e.message ? e.message : 'erro desconhecido');
  }

  async function refreshAll(opts) {
    opts = opts || {};
    const subs = Object.values(state.subs);
    if (!subs.length || ui.refreshing) return;
    ui.lastRefresh = Date.now();
    ui.refreshing = true; render();
    let added = 0, failed = [];
    let next = 0;
    async function worker() {
      while (next < subs.length) {
        const sub = subs[next++];
        try {
          const feed = await fetchFeed(sub.feedUrl);
          if (!state.subs[sub.id]) continue; // cancelada entretanto
          C.updateSubscriptionMeta(state, sub.id, feed);
          added += C.mergeEpisodes(state, sub, feed.items, Date.now()).pending;
        } catch (e) { failed.push(sub.title); }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    ui.refreshing = false;
    save(true); render();
    if (opts.silent) { if (added) toast(plural(added, 'episódio novo', 'episódios novos') + ' na fila.'); return; }
    let msg = added ? plural(added, 'episódio novo', 'episódios novos') + ' na fila.' : 'Sem episódios novos.';
    if (failed.length) msg += ' Não foi possível atualizar: ' + failed.slice(0, 3).join(', ') + (failed.length > 3 ? '…' : '') + '.';
    toast(msg);
  }

  function confirmUnsub(subId) {
    const s = state.subs[subId];
    if (!s) return;
    const n = C.pendingCount(state, subId);
    modal({
      title: 'Cancelar subscrição?',
      text: `Vais deixar de seguir «${s.title}». ${n ? 'Os ' + plural(n, 'episódio', 'episódios') + ' por ouvir e o' : 'O'} histórico desta série são apagados.`,
      confirm: 'Cancelar subscrição',
      cancel: 'Manter',
      danger: true,
      onConfirm: () => {
        if (state.current && state.episodes[state.current] && state.episodes[state.current].subId === subId) stopPlayer();
        C.unsubscribe(state, subId); save(true); render(); renderPlayer();
        toast('Subscrição de «' + s.title + '» cancelada.');
      }
    });
  }

  /* Confirmação dentro da página (os diálogos nativos podem estar bloqueados) */
  function modal(o) {
    const slot = $('#modal-slot');
    slot.innerHTML = `<div class="modal-back" data-modal-back>
      <div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="m-title" aria-describedby="m-text">
        <h2 id="m-title">${esc(o.title)}</h2><p id="m-text">${esc(o.text)}</p>
        <div class="modal-actions">
          <button class="btn" data-m="cancel">${esc(o.cancel || 'Cancelar')}</button>
          <button class="btn ${o.danger ? 'danger solid' : 'primary'}" data-m="ok">${esc(o.confirm || 'Confirmar')}</button>
        </div>
      </div></div>`;
    const prevFocus = document.activeElement;
    const close = () => { slot.innerHTML = ''; document.removeEventListener('keydown', onKey); if (prevFocus && prevFocus.focus) try { prevFocus.focus(); } catch (e) {} };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    slot.querySelector('[data-m="cancel"]').onclick = close;
    slot.querySelector('[data-m="ok"]').onclick = () => { close(); o.onConfirm && o.onConfirm(); };
    slot.querySelector('[data-modal-back]').onclick = (e) => { if (e.target.hasAttribute('data-modal-back')) close(); };
    slot.querySelector('[data-m="cancel"]').focus();
  }

  let toastTimer = null;
  function toast(msg) {
    let el = $('.toast');
    if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.textContent = msg;
    el.hidden = false;
    $('#toast-slot').textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3800);
  }

  /* =========================================================
   * Leitor
   * ========================================================= */
  const audio = $('#audio');
  const player = { error: '', loading: false, pendingSeek: 0, sheetOpen: false, lastSaved: 0 };

  function currentEp() { return state.current ? state.episodes[state.current] : null; }

  function playEpisode(id, opts) {
    opts = opts || {};
    const ep = state.episodes[id];
    if (!ep) return;
    if (state.current === id && audio.src && !player.error) { // mesmo episódio
      if (audio.paused) audio.play().catch(onPlayReject);
      return;
    }
    savePosition();
    player.userPaused = true;      // a troca de ficheiro dispara «pause»: não é uma pausa do sistema
    clearTimeout(player.retryTimer);
    if (state.current !== id) player.retries = 0;
    state.current = id;
    player.error = '';
    player.loading = true;
    const pos = state.progress[id] || 0;
    player.pendingSeek = pos;
    audio.src = audioSrc(ep);
    applyRate();
    audio.load();
    player.wantPlay = !opts.paused;
    player.autoNext = !!opts.auto;
    if (opts.paused) { player.loading = false; setPlaybackState('paused'); }
    else audio.play().catch(onPlayReject);
    save(); render(); renderPlayer(); updateMediaSession();
  }

  function onPlayReject(err) {
    if (err && err.name === 'NotAllowedError') {
      player.loading = false; player.blocked = true; player.wantPlay = false; renderPlayer();
      if (player.autoNext) toast('O telemóvel não deixou começar sozinho. Toca em ▶ para ouvir.');
      return;
    }
    if (err && err.name === 'AbortError') return;
    // Erros de rede/formato chegam pelo evento 'error'
  }

  function togglePlay() {
    if (!currentEp()) return;
    if (!audio.src || player.error) { playEpisode(state.current, { userInitiated: true }); return; }
    if (audio.paused) audio.play().catch(onPlayReject); else userPause();
  }

  function seekBy(delta) {
    if (!audio.src || !isFinite(audio.duration || NaN) && delta > 0 && !audio.seekable.length) return;
    const dur = isFinite(audio.duration) ? audio.duration : Infinity;
    audio.currentTime = Math.max(0, Math.min(dur - 0.25, (audio.currentTime || 0) + delta));
    savePosition();
  }

  function savePosition() {
    const id = state.current;
    if (!id || !audio.src || !state.episodes[id]) return;
    const t = audio.currentTime || 0;
    if (t > 3 && !(isFinite(audio.duration) && audio.duration - t < 2)) {
      state.progress[id] = Math.floor(t);
      const ep = state.episodes[id];
      if (isFinite(audio.duration) && audio.duration > 0 && !ep.duration) ep.duration = Math.round(audio.duration);
    }
    save(false, false, true);
  }

  function stopPlayer() {
    userPause();
    audio.removeAttribute('src');
    audio.load();
    state.current = null;
    player.error = '';
    closeSheet();
  }

  audio.addEventListener('loadedmetadata', () => {
    if (player.pendingSeek && isFinite(audio.duration) && player.pendingSeek < audio.duration - 2) {
      audio.currentTime = player.pendingSeek;
    }
    player.pendingSeek = 0;
    const ep = currentEp();
    if (ep && isFinite(audio.duration) && audio.duration > 0) ep.duration = Math.round(audio.duration);
    updateProgressUI();
  });
  audio.addEventListener('playing', () => {
    player.loading = false; player.error = ''; player.blocked = false; player.userPaused = false;
    player.resumeOnDevice = false; player.wantPlay = false;
    clearTimeout(player.stallTimer);
    renderPlayer();
  });
  /* Se o play() foi interrompido (ex.: Android ao trocar de ficheiro), tenta de novo quando o áudio está pronto */
  audio.addEventListener('canplay', () => {
    if (player.wantPlay && audio.paused && !player.error && !player.blocked) audio.play().catch(onPlayReject);
  });
  audio.addEventListener('waiting', () => { player.loading = true; renderPlayer(); watchStall(); });
  audio.addEventListener('stalled', watchStall);
  function userPause() { if (!audio.paused) player.userPaused = true; player.wantPlay = false; audio.pause(); }
  function setPlaybackState(v) { try { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = v; } catch (e) {} }
  audio.addEventListener('pause', () => {
    clearTimeout(player.stallTimer);
    const systemPause = !player.userPaused && !audio.ended && !player.error && (audio.currentTime || 0) > 1;
    player.userPaused = false;
    if (systemPause) {
      // Pausa que não veio da app nem dos botões (ex.: Bluetooth desligado, chamada): recua 30 s
      audio.currentTime = Math.max(0, (audio.currentTime || 0) - SYSTEM_PAUSE_REWIND);
      player.resumeOnDevice = true;
      toast('Pausado (Bluetooth desligado ou outra app). Recuou ' + SYSTEM_PAUSE_REWIND + ' s.');
    }
    savePosition(); setPlaybackState('paused'); renderPlayer();
  });
  audio.addEventListener('play', () => { if (audio.playbackRate !== currentRate()) applyRate(); setPlaybackState('playing'); renderPlayer(); });
  audio.addEventListener('timeupdate', () => {
    if (audio.currentTime > 0) player.lastTime = audio.currentTime;
    if (!audio.paused && audio.currentTime > 0) { clearTimeout(player.stallTimer); if (player.retries && audio.currentTime > player.retryFrom + 20) player.retries = 0; }
    updateProgressUI();
    const now = Date.now();
    if (now - player.lastSaved > 5000) { player.lastSaved = now; savePosition(); }
  });
  audio.addEventListener('error', () => {
    if (!audio.getAttribute('src')) return;
    const code = audio.error ? audio.error.code : 0;
    player.loading = false;
    if (scheduleRetry()) return;
    player.error = code === 4
      ? 'Não foi possível reproduzir este episódio: o ficheiro de áudio não está disponível ou o formato não é suportado.'
      : navigator.onLine === false
      ? 'Sem rede: só os episódios descarregados podem ser ouvidos.'
      : 'A reprodução falhou por um problema de rede. Verifica a ligação e tenta de novo.';
    renderPlayer();
    toast(player.error);
  });
  audio.addEventListener('ended', onEnded);

  /* Novas tentativas quando a reprodução falha (rede, ficheiro que não carrega, áudio parado) */
  const RETRY_DELAYS = window.__carlosifyRetryDelays || [2000, 5000, 10000, 20000];
  const SYSTEM_PAUSE_REWIND = 30;
  function scheduleRetry() {
    const id = state.current;
    if (!id || (player.retries || 0) >= RETRY_DELAYS.length) return false;
    const n = player.retries = (player.retries || 0) + 1;
    const from = Math.max(player.lastTime || 0, state.progress[id] || 0);
    player.retryFrom = from;
    player.loading = true;
    renderPlayer();
    toast('A reprodução falhou. A tentar de novo (' + n + '/' + RETRY_DELAYS.length + ')…');
    clearTimeout(player.retryTimer);
    player.retryTimer = setTimeout(() => {
      if (state.current !== id) return;
      const ep = state.episodes[id];
      player.userPaused = true;
      player.error = '';
      player.pendingSeek = from;
      audio.src = downloads.urls[id] || (ep.audio + (ep.audio.includes('?') ? '&' : '?') + 'tentativa=' + n);
      applyRate();
      audio.load();
      audio.play().catch(onPlayReject);
    }, RETRY_DELAYS[n - 1]);
    return true;
  }
  /* Se o áudio fica parado à espera de dados mais de 20 s, conta como falha */
  function watchStall() {
    clearTimeout(player.stallTimer);
    if (audio.paused) return;
    player.stallTimer = setTimeout(() => {
      if (!audio.paused && audio.readyState < 3 && state.current) scheduleRetry();
    }, 20000);
  }

  function onEnded() {
    const id = state.current;
    if (!id) return;
    const next = C.nextEpisode(state, id);
    C.markListened(state, id, 'finished');
    save(true);
    if (next) {
      playEpisode(next.id, { auto: true });
      toast('A seguir: ' + next.title);
    } else {
      render(); renderPlayer();
      toast('Episódio terminado. Não há mais episódios para reprodução automática.');
    }
  }

  function updateProgressUI() {
    const t = audio.currentTime || 0;
    const ep = currentEp();
    const d = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (ep && ep.duration) || 0;
    const pct = d ? Math.min(100, t / d * 100) : 0;
    const bar = $('#mini-bar'); if (bar) bar.style.width = pct + '%';
    const seek = $('#seek');
    if (seek && !seek.matches(':active')) { seek.max = String(Math.max(1, Math.floor(d))); seek.value = String(Math.floor(t)); }
    const cur = $('#t-cur'); if (cur) cur.textContent = fmtClock(t);
    const left = $('#t-left'); if (left) left.textContent = d ? '−' + fmtClock(Math.max(0, d - t)) : '--:--';
    if ('mediaSession' in navigator && navigator.mediaSession.setPositionState && d && isFinite(d)) {
      try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(t, d), playbackRate: audio.playbackRate || 1 }); } catch (e) {}
    }
  }

  function playIcon() {
    if (player.loading && !audio.paused) return I.loader;
    return audio.paused ? I.play : I.pause;
  }

  function renderPlayer() {
    const ep = currentEp();
    const app = $('#app');
    app.classList.toggle('has-player', !!ep);
    const mini = $('#mini-slot');
    if (!ep) { mini.innerHTML = ''; $('#sheet-slot').innerHTML = ''; player.sheetOpen = false; return; }
    const sub = state.subs[ep.subId] || {};
    const label = audio.paused ? 'Reproduzir' : 'Pausa';
    morph(mini, `<div class="mini" role="region" aria-label="Leitor">
      <button class="mini-open" data-action="open-player" aria-label="Abrir leitor: ${esc(ep.title)}">
        ${coverHtml(ep.image, sub.image)}
        <span style="min-width:0;display:grid"><span class="mini-title">${esc(ep.title)}</span><span class="mini-sub${player.blocked ? ' warn' : ''}">${player.error ? 'Erro na reprodução' : player.blocked ? 'Toca em ▶ para começar' : esc(sub.title || '')}</span></span>
      </button>
      <button class="icon-btn" data-action="back" aria-label="Recuar 15 segundos">${I.back15}</button>
      <button class="play-btn" data-action="toggle" aria-label="${label}">${playIcon()}</button>
      <div class="mini-progress"><span id="mini-bar"></span></div>
    </div>`);
    if (player.sheetOpen) renderSheet();
    updateProgressUI();
  }

  function renderSheet() {
    const ep = currentEp();
    const slot = $('#sheet-slot');
    if (!ep || !player.sheetOpen) { slot.innerHTML = ''; return; }
    const sub = state.subs[ep.subId] || {};
    const listened = C.isListened(state, ep.id);
    const img = safeUrl(ep.image) || safeUrl(sub.image);
    const coverEl = img
      ? `<img class="sheet-cover" src="${esc(img)}" ${safeUrl(ep.image) && safeUrl(sub.image) && ep.image !== sub.image ? `data-fallback="${esc(sub.image)}"` : ''} alt="" referrerpolicy="no-referrer">`
      : `<div class="cover-ph big" aria-hidden="true">${I.mic}</div>`;
    const fresh = !slot.firstElementChild;
    morph(slot, `<div class="sheet" role="dialog" aria-modal="true" aria-label="Leitor">
      <div style="display:flex;justify-content:flex-start"><button class="icon-btn" data-action="close-player" aria-label="Fechar leitor">${I.chevron}</button></div>
      <div class="sheet-inner">
        ${coverEl}
        <div><h2 class="sheet-title">${esc(ep.title)}</h2><p class="sheet-sub">${esc(sub.title || '')} · ${esc(fmtDate(ep.pubDate))}</p></div>
        ${player.error ? `<div class="notice error player-error" role="alert">${esc(player.error)}<div style="margin-top:10px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap"><button class="btn" data-action="retry-audio">Tentar de novo</button>${safeUrl(ep.audio) ? `<a class="btn" href="${esc(ep.audio)}" target="_blank" rel="noopener">Abrir o ficheiro</a>` : ''}</div></div>` : ''}
        <div>
          <label class="sr-only" for="seek">Posição no episódio</label>
          <input class="seek" id="seek" type="range" min="0" max="1" step="1" value="0">
          <div class="times"><span id="t-cur">0:00</span><span id="t-left">--:--</span></div>
        </div>
        <div class="transport">
          <button class="icon-btn" data-action="back" aria-label="Recuar 15 segundos">${I.back15}</button>
          <button class="play-btn" data-action="toggle" aria-label="${audio.paused ? 'Reproduzir' : 'Pausa'}">${playIcon()}</button>
          <button class="icon-btn" data-action="fwd" aria-label="Avançar 30 segundos">${I.fwd30}</button>
        </div>
        <div class="sheet-actions">
          <button class="btn" data-action="rate" aria-label="Velocidade de reprodução: ${esc(fmtRate(currentRate()))}" title="Velocidade de reprodução">${I.speed}<span>${esc(fmtRate(currentRate()))}</span></button>
          ${downloadButtonHtml(ep)}
          ${listened ? `<span class="tag">Já ouvido</span>` : `<button class="btn" data-action="player-mark">${I.check}<span>Marcar como ouvido</span></button>`}
        </div>
      </div>
    </div>`);
    updateProgressUI();
    if (fresh) { const b = slot.querySelector('[data-action="close-player"]'); if (b) b.focus({ preventScroll: true }); }
  }
  /* Barra de posição do leitor completo (eventos delegados: o elemento mantém-se entre atualizações) */
  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'seek') { const cur = $('#t-cur'); if (cur) cur.textContent = fmtClock(Number(e.target.value)); }
  });
  document.addEventListener('change', (e) => {
    if (!e.target || e.target.id !== 'seek' || !state.current) return;
    if (audio.src) { audio.currentTime = Number(e.target.value); savePosition(); }
    else state.progress[state.current] = Number(e.target.value);
  });

  function openSheet() { player.sheetOpen = true; renderSheet(); }
  function closeSheet() { player.sheetOpen = false; $('#sheet-slot').innerHTML = ''; }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && player.sheetOpen && !$('#modal-slot').innerHTML) closeSheet();
    if (e.code === 'Space' && !/^(INPUT|TEXTAREA|BUTTON|A|SELECT)$/.test((e.target.tagName || '')) && currentEp()) { e.preventDefault(); togglePlay(); }
  });

  /* Controlos do sistema (ecrã bloqueado, auscultadores, carro por Bluetooth/CarPlay/Android Auto).
   * No carro: recuar e avançar 15 s. Muitos carros só enviam «faixa anterior/seguinte»,
   * por isso esses botões também recuam/avançam 15 s. */
  const CAR_SEEK = 15;
  /* Recua/avança pedido pelo sistema; mostra um aviso para se ver que o comando chegou */
  function carSeek(delta) {
    seekBy(delta);
    toast((delta > 0 ? 'Avançou ' : 'Recuou ') + Math.abs(delta) + ' s');
  }
  function setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const handlers = {
      play: () => startPlayback({ fromSystem: true }),
      pause: () => userPause(),
      stop: () => userPause(),
      seekbackward: (d) => carSeek(-((d && d.seekOffset) || CAR_SEEK)),
      seekforward: (d) => carSeek((d && d.seekOffset) || CAR_SEEK),
      previoustrack: () => carSeek(-CAR_SEEK),
      nexttrack: () => carSeek(CAR_SEEK),
      seekto: (d) => { if (d && d.seekTime != null && audio.src) { audio.currentTime = d.seekTime; savePosition(); } }
    };
    for (const k of Object.keys(handlers)) {
      try { ms.setActionHandler(k, handlers[k]); } catch (e) { /* ação não suportada neste navegador */ }
    }
  }

  function updateMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ep = currentEp();
    if (!ep) { try { navigator.mediaSession.metadata = null; } catch (e) {} return; }
    const sub = state.subs[ep.subId] || {};
    const art = safeUrl(ep.image) || safeUrl(sub.image);
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: ep.title, artist: sub.title || '', album: sub.author || 'Carlosify',
        artwork: art ? [96, 256, 512].map(n => ({ src: art, sizes: n + 'x' + n })) : []
      });
    } catch (e) {}
  }

  /* Começar a ouvir: retoma o episódio do leitor ou, se já foi ouvido, o primeiro da fila. */
  function startPlayback(opts) {
    opts = opts || {};
    let ep = currentEp();
    if (ep && C.isListened(state, ep.id) && (audio.ended || !audio.currentTime)) ep = null;
    if (!ep) {
      const first = C.queue(state, { order: state.prefs.order })[0];
      if (!first) { if (!opts.silent) toast('Não há episódios por ouvir.'); return false; }
      playEpisode(first.id);
      return true;
    }
    if (state.current !== ep.id || !audio.getAttribute('src') || player.error) { playEpisode(ep.id); return true; }
    audio.play().catch(onPlayReject);
    return true;
  }

  /* Retomar o episódio que estava no leitor (em pausa, na posição guardada) */
  function restorePlayer() {
    const ep = currentEp();
    if (!ep) { state.current = null; return; }
    player.pendingSeek = state.progress[ep.id] || 0;
    audio.src = audioSrc(ep);
    applyRate();
    updateMediaSession();
  }

  /* =========================================================
   * Velocidade de reprodução (guardada nas preferências)
   * ========================================================= */
  const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2];
  function currentRate() { const r = Number(state.prefs.rate); return RATES.includes(r) ? r : 1; }
  function fmtRate(r) { return String(r).replace('.', ',') + '×'; }
  function applyRate() {
    const r = currentRate();
    try { audio.defaultPlaybackRate = r; audio.playbackRate = r; } catch (e) {}
  }
  function cycleRate() {
    const r = RATES[(RATES.indexOf(currentRate()) + 1) % RATES.length];
    state.prefs.rate = r; save(); applyRate(); renderPlayer(); updateProgressUI();
    toast('Velocidade ' + fmtRate(r) + '.');
  }

  /* =========================================================
   * Episódios descarregados (para ouvir sem rede)
   * Ficam na Cache do navegador, só neste dispositivo. São apagados sozinhos quando o
   * episódio fica ouvido, ou quando se cancela a subscrição.
   * ========================================================= */
  const DL_CACHE = 'carlosify-episodios';
  const downloads = { urls: {}, sizes: {}, busy: {}, ctrl: {}, ready: false };
  function canDownload() { return typeof caches !== 'undefined' && window.isSecureContext && /^https?:$/.test(location.protocol); }
  function dlKey(ep) { return new URL('__descarregados/' + ep.subId + '/' + ep.id, location.href).href; }
  function audioSrc(ep) { return downloads.urls[ep.id] || ep.audio; }
  function fmtSize(b) { return b >= 1e9 ? (b / 1e9).toFixed(1).replace('.', ',') + ' GB' : Math.max(1, Math.round(b / 1e6)) + ' MB'; }

  async function initDownloads() {
    if (!canDownload()) return;
    try {
      const c = await caches.open(DL_CACHE);
      for (const req of await c.keys()) {
        const [subId, id] = req.url.split('/__descarregados/')[1].split('/');
        if (!state.subs[subId]) { await c.delete(req); continue; }
        const res = await c.match(req);
        if (!res) continue;
        const blob = await res.blob();
        downloads.urls[id] = URL.createObjectURL(blob);
        downloads.sizes[id] = blob.size;
      }
    } catch (e) {}
    downloads.ready = true;
    cleanupDownloads();
    // o episódio do leitor já está descarregado: usa o ficheiro guardado
    const ep = currentEp();
    if (ep && downloads.urls[ep.id] && audio.paused && audio.getAttribute('src') !== downloads.urls[ep.id]) {
      player.pendingSeek = state.progress[ep.id] || audio.currentTime || 0;
      audio.src = downloads.urls[ep.id]; applyRate();
    }
    render(); renderPlayer();
  }

  /* Tenta o pedido direto; se o servidor do podcast não deixar, usa o proxy próprio */
  async function fetchAudio(url, signal) {
    try {
      const r = await fetch(url, { credentials: 'omit', signal });
      if (r.ok && r.body) return r;
    } catch (e) { if (signal.aborted) throw e; }
    const own = await hasLocalProxy();
    if (own) {
      const r = await fetch(own + encodeURIComponent(url) + '&audio=1', { credentials: 'omit', signal });
      if (r.ok && r.body) return r;
    }
    throw new Error('Este podcast não deixa descarregar os episódios.');
  }

  async function downloadEpisode(id) {
    const ep = state.episodes[id];
    if (!ep || !canDownload() || downloads.urls[id] || downloads.busy[id] != null) return;
    const ctrl = new AbortController();
    downloads.ctrl[id] = ctrl;
    downloads.busy[id] = 0; refreshDownloadUi();
    try {
      const res = await fetchAudio(ep.audio, ctrl.signal);
      const total = Number(res.headers.get('content-length')) || 0;
      const type = res.headers.get('content-type') || 'audio/mpeg';
      const [toCache, toCount] = res.body.tee();
      const counting = (async () => {
        const reader = toCount.getReader();
        let got = 0, last = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          got += value.length;
          if (total && Date.now() - last > 400) { last = Date.now(); downloads.busy[id] = Math.min(99, Math.floor(got / total * 100)); refreshDownloadUi(); }
        }
      })();
      const c = await caches.open(DL_CACHE);
      await Promise.all([c.put(dlKey(ep), new Response(toCache, { headers: { 'Content-Type': type } })), counting]);
      const blob = await (await c.match(dlKey(ep))).blob();
      if (!blob.size) throw new Error('O ficheiro veio vazio.');
      downloads.urls[id] = URL.createObjectURL(blob);
      downloads.sizes[id] = blob.size;
      toast('Descarregado: ' + ep.title + ' (' + fmtSize(blob.size) + ').');
    } catch (e) {
      try { (await caches.open(DL_CACHE)).delete(dlKey(ep)); } catch (e2) {}
      if (!ctrl.signal.aborted) {
        toast(e && e.name === 'QuotaExceededError' ? 'Sem espaço no telemóvel para descarregar este episódio.'
          : (e && /descarregar/.test(e.message) ? e.message : 'Não foi possível descarregar o episódio. Verifica a ligação.'));
      }
    } finally {
      delete downloads.busy[id]; delete downloads.ctrl[id];
      refreshDownloadUi();
    }
  }

  function cancelDownload(id) {
    const c = downloads.ctrl[id];
    if (c) { c.abort(); toast('Download cancelado.'); }
  }

  async function deleteDownload(id, notify) {
    const ep = state.episodes[id];
    const url = downloads.urls[id];
    if (!url) return;
    // se está a tocar a partir do ficheiro guardado, passa para o endereço original na mesma posição
    if (state.current === id && audio.getAttribute('src') === url && ep) {
      const t = audio.currentTime || 0, playing = !audio.paused;
      player.userPaused = true;
      player.pendingSeek = t; audio.src = ep.audio; applyRate();
      if (playing) { player.wantPlay = true; audio.play().catch(onPlayReject); }
    }
    delete downloads.urls[id]; delete downloads.sizes[id];
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    try {
      const c = await caches.open(DL_CACHE);
      for (const req of await c.keys()) if (req.url.endsWith('/' + id)) await c.delete(req);
    } catch (e) {}
    if (notify) toast('Episódio descarregado apagado.');
    refreshDownloadUi();
  }

  async function clearDownloads() {
    const ids = Object.keys(downloads.urls);
    for (const id of ids) await deleteDownload(id, false);
    toast(plural(ids.length, 'episódio descarregado apagado', 'episódios descarregados apagados') + '.');
  }

  /* Apaga os descarregados que já foram ouvidos (exceto o que está no leitor) */
  function cleanupDownloads() {
    if (!downloads.ready) return;
    for (const id of Object.keys(downloads.urls)) {
      if (!state.episodes[id] || (state.listened[id] && id !== state.current)) deleteDownload(id, false);
    }
  }

  let dlUiTimer = null;
  function refreshDownloadUi() {
    if (dlUiTimer) return;
    dlUiTimer = setTimeout(() => {
      dlUiTimer = null;
      if (!document.querySelector('#modal-slot .modal')) render();
      if (player.sheetOpen) renderSheet();
    }, 50);
  }

  function downloadButtonHtml(ep) {
    if (!canDownload()) return '';
    const busy = downloads.busy[ep.id];
    if (busy != null) return `<button class="btn" data-action="download-cancel" data-id="${ep.id}" aria-label="Cancelar download">${I.loader}<span>${busy ? 'A descarregar ' + busy + '%' : 'A descarregar…'}</span></button>`;
    if (downloads.urls[ep.id]) return `<button class="btn" data-action="download-delete" data-id="${ep.id}" aria-label="Apagar o episódio descarregado">${I.trash}<span>Descarregado · ${esc(fmtSize(downloads.sizes[ep.id] || 0))}</span></button>`;
    return `<button class="btn" data-action="download" data-id="${ep.id}">${I.download}<span>Descarregar</span></button>`;
  }

  function downloadsHtml() {
    if (!canDownload()) return '';
    const ids = Object.keys(downloads.urls);
    const total = ids.reduce((n, id) => n + (downloads.sizes[id] || 0), 0);
    return `<section class="settings" aria-label="Episódios descarregados">
      <div class="setting-name">Episódios descarregados</div>
      <div class="setting-hint">${ids.length ? plural(ids.length, 'episódio', 'episódios') + ' · ' + esc(fmtSize(total)) + '. ' : 'Nenhum. '}Descarrega no leitor (botão «Descarregar») para ouvir sem rede. Os episódios ouvidos são apagados sozinhos.</div>
      ${ids.length ? `<div class="controls"><button class="btn" data-action="downloads-clear">${I.trash}<span>Apagar todos</span></button></div>` : ''}
    </section>`;
  }

  /* API mínima para os testes automáticos */
  window.Carlosify = {
    get state() { return state; },
    reload() { state = C.loadState(storage); render(); renderPlayer(); },
    audio,
    render
  };

  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
  try {
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        if (state.prefs.btResume === false) return;
        if (!player.resumeOnDevice || !audio.paused || !currentEp()) return;
        setTimeout(() => {
          if (!player.resumeOnDevice || !audio.paused) return;
          audio.play().then(() => toast('Ligado ao carro: a retomar.')).catch(onPlayReject);
        }, 1500);
      });
    }
  } catch (e) {}
  if (currentRoute() === 'serie') seriesUi.id = location.hash.slice(7);
  /* Service worker: a app abre mesmo sem rede e fica instalável no ecrã principal */
  if ('serviceWorker' in navigator && window.isSecureContext && /^https?:$/.test(location.protocol) && !window.__carlosifyNoSw) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
  }
  applyRate();
  setupMediaSession();
  restorePlayer();
  if (location.hash === '#tocar') handlePlayLink();
  else {
    render();
    renderPlayer();
    if (state.prefs.autoStart) startPlayback({ silent: true });
  }
  initDownloads();
  /* Atualizar os podcasts ao abrir a app (e ao voltar a ela, se passaram 30 min) */
  const AUTO_REFRESH_GAP = 30 * 60 * 1000;
  function autoRefresh() {
    if (ui.lastRefresh && Date.now() - ui.lastRefresh < AUTO_REFRESH_GAP) return;
    refreshAll({ silent: true });
  }
  /* Se o telemóvel ainda tem a página antiga em cache, recarrega para a versão publicada */
  async function checkNewVersion() {
    try {
      if (!window.fetch || !window.CARLOSIFY_VERSION || location.protocol === 'file:') return;
      const res = await fetch('index.html?nv=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) return;
      const m = (await res.text()).match(/CARLOSIFY_VERSION\s*=\s*"([^"]+)"/);
      if (!m || m[1] === window.CARLOSIFY_VERSION) return;
      if (!audio.paused) return; // não interromper o que está a tocar
      if (sessionStorage.getItem('carlosify-reload') === m[1]) return; // evita ciclos
      sessionStorage.setItem('carlosify-reload', m[1]);
      savePosition(); save(true);
      location.reload();
    } catch (e) {}
  }
  function onOpen() {
    checkNewVersion();
    Promise.resolve(pullNow()).catch(() => {}).then(autoRefresh);
  }
  onOpen();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) onOpen(); });
})();
