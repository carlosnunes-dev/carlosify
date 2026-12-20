/*
 * Carlosify — lógica central (sem interface).
 * Funciona no navegador (window.CarlosifyCore) e em Node (require) para os testes.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CarlosifyCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 24 * 60 * 60 * 1000;
  const CUTOFF_DAYS = 14;
  const STORAGE_KEY = 'carlosify:v1';

  /* ---------- identificadores ---------- */

  function fnv(str, seed) {
    let h = seed >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(36);
  }
  function hash(str) {
    return fnv(str, 0x811c9dc5) + fnv(str, 0x01000193 ^ 0x5bd1e995);
  }
  function normalizeFeedUrl(url) {
    return String(url || '').trim().replace(/^feed:\/\//i, 'https://').replace(/^itpc:\/\//i, 'https://');
  }
  function subIdFor(feedUrl) {
    return 's' + hash(normalizeFeedUrl(feedUrl).toLowerCase());
  }
  function episodeIdFor(subId, item) {
    const key = item.guid || item.audio || (item.title + '|' + item.pubDate);
    return 'e' + hash(subId + '|' + key);
  }

  /* ---------- estado ---------- */

  function emptyState() {
    return {
      version: 1,
      subs: {},       // id -> { id, feedUrl, title, author, image, subscribedAt, cutoff, autoplay, lastUpdated }
      episodes: {},   // id -> { id, subId, title, pubDate, audio, duration, image, link }
      listened: {},   // id -> { at, reason: 'auto' | 'manual' | 'finished' | 'batch' }
      progress: {},   // id -> segundos
      prefs: { view: 'date', order: 'desc' },
      current: null,  // id do episódio no leitor
      removed: { subs: {}, listened: {} }, // marcas de remoção (para juntar dados de vários dispositivos)
      savedAt: 0      // momento da última alteração (para a cópia de segurança)
    };
  }

  /** Normaliza dados vindos do navegador, de um ficheiro ou da cópia no servidor. */
  function normalizeState(data) {
    const base = emptyState();
    if (!data || typeof data !== 'object' || typeof data.subs !== 'object' || !data.subs) return null;
    const episodes = {};
    for (const [id, ep] of Object.entries(data.episodes || {})) {
      if (!ep || typeof ep !== 'object') continue;
      // a cópia compacta omite campos vazios: só a data é precisa para ordenar
      episodes[id] = Object.assign({}, ep, { id, pubDate: Number(ep.pubDate) || 0 });
    }
    return {
      version: 1,
      subs: data.subs || {},
      episodes,
      listened: data.listened || {},
      progress: data.progress || {},
      prefs: Object.assign(base.prefs, data.prefs || {}),
      current: data.current || null,
      removed: {
        subs: (data.removed && data.removed.subs) || {},
        listened: (data.removed && data.removed.listened) || {}
      },
      savedAt: Number(data.savedAt) || 0
    };
  }

  /**
   * Junta dois estados (ex.: este dispositivo e o servidor) sem perder nada:
   * subscrições, episódios e ouvidos de ambos, respeitando as remoções mais recentes.
   * Preferências, leitor e progresso vêm do estado alterado há menos tempo.
   */
  const TOMBSTONE_DAYS = 120;
  function mergeStates(a, b, now) {
    a = normalizeState(a) || emptyState();
    b = normalizeState(b) || emptyState();
    now = now == null ? Date.now() : now;
    const [older, newer] = (a.savedAt || 0) > (b.savedAt || 0) ? [b, a] : [a, b];
    const out = emptyState();
    const maxMap = (x, y) => {
      const r = Object.assign({}, x);
      for (const k of Object.keys(y)) if (!(k in r) || y[k] > r[k]) r[k] = y[k];
      for (const k of Object.keys(r)) if (now - r[k] > TOMBSTONE_DAYS * DAY) delete r[k];
      return r;
    };
    out.removed.subs = maxMap(older.removed.subs, newer.removed.subs);
    out.removed.listened = maxMap(older.removed.listened, newer.removed.listened);

    for (const st of [older, newer]) {
      for (const sub of Object.values(st.subs)) {
        const prev = out.subs[sub.id];
        if (!prev) out.subs[sub.id] = Object.assign({}, sub);
        else {
          const cutoff = Math.min(prev.cutoff || 0, sub.cutoff || 0) || prev.cutoff || sub.cutoff;
          // a subscrição mais recente conta para decidir se uma remoção a apaga
          out.subs[sub.id] = Object.assign({}, prev, sub, {
            cutoff,
            subscribedAt: Math.max(prev.subscribedAt || 0, sub.subscribedAt || 0),
            lastUpdated: Math.max(prev.lastUpdated || 0, sub.lastUpdated || 0)
          });
        }
      }
      // junta os campos de cada episódio (a cópia compacta não tem todos)
      for (const [id, ep] of Object.entries(st.episodes)) out.episodes[id] = Object.assign({}, out.episodes[id], ep);
    }
    for (const id of Object.keys(out.subs)) {
      if ((out.removed.subs[id] || 0) >= (out.subs[id].subscribedAt || 0)) delete out.subs[id];
    }
    for (const id of Object.keys(out.episodes)) {
      if (!out.subs[out.episodes[id].subId]) delete out.episodes[id];
    }
    for (const st of [older, newer]) {
      for (const [id, l] of Object.entries(st.listened)) {
        if (!out.episodes[id]) continue;
        const prev = out.listened[id];
        if (!prev || (l.at || 0) > (prev.at || 0)) out.listened[id] = l;
      }
    }
    for (const [id, l] of Object.entries(out.listened)) {
      if ((out.removed.listened[id] || 0) > (l.at || 0)) delete out.listened[id];
    }
    for (const st of [older, newer]) {
      for (const [id, p] of Object.entries(st.progress)) if (out.episodes[id] && !out.listened[id]) out.progress[id] = p;
    }
    out.prefs = Object.assign({}, older.prefs, newer.prefs);
    out.current = newer.current && out.episodes[newer.current] ? newer.current
      : (older.current && out.episodes[older.current] ? older.current : null);
    out.savedAt = Math.max(a.savedAt || 0, b.savedAt || 0);
    return out;
  }

  /** Igualdade do conteúdo que interessa guardar (ignora a hora da última alteração). */
  function sameContent(a, b) {
    // compara sem depender da ordem das chaves
    const canon = v => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']'
      : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
      : JSON.stringify(v);
    const strip = s => canon(Object.assign({}, compactState(s), { savedAt: 0 }));
    return strip(a) === strip(b);
  }

  /**
   * Versão compacta do estado, para guardar no navegador e no servidor.
   * Os episódios antigos que a regra dos 14 dias marcou como ouvidos não são guardados:
   * voltam a vir do feed na próxima atualização, já como ouvidos (a regra usa o limite guardado na série).
   * Também não se guardam campos vazios nem a capa do episódio quando é igual à da série.
   */
  function compactState(state) {
    const out = Object.assign({}, state, { episodes: {}, listened: {}, progress: {} });
    for (const [id, ep] of Object.entries(state.episodes || {})) {
      const sub = state.subs[ep.subId];
      if (!sub) continue;
      const l = state.listened[id];
      if (l && l.reason === 'auto' && id !== state.current && ep.pubDate && sub.cutoff && ep.pubDate < sub.cutoff) continue;
      const e = {};
      for (const k of Object.keys(ep)) {
        const v = ep[k];
        if (v === '' || v === 0 || v == null || k === 'id') continue;
        if (k === 'image' && v === sub.image) continue;
        e[k] = v;
      }
      out.episodes[id] = e;
      if (l) out.listened[id] = l;
      if (state.progress[id] != null) out.progress[id] = state.progress[id];
    }
    return out;
  }

  function loadState(storage) {
    try {
      const raw = storage && storage.getItem(STORAGE_KEY);
      if (!raw) return emptyState();
      return normalizeState(JSON.parse(raw)) || emptyState();
    } catch (e) {
      return emptyState();
    }
  }

  function saveState(storage, state) {
    storage.setItem(STORAGE_KEY, JSON.stringify(compactState(state)));
  }

  /* ---------- subscrições ---------- */

  /**
   * Subscreve uma série a partir de um feed já lido.
   * O limite (cutoff) fica guardado na série: episódios publicados antes de
   * (momento da subscrição − 14 dias) entram como ouvidos.
   */
  function addSubscription(state, feed, feedUrl, now, meta) {
    now = now == null ? Date.now() : now;
    meta = meta || {};
    const url = normalizeFeedUrl(feedUrl);
    const id = subIdFor(url);
    let sub = state.subs[id];
    let isNew = false;
    if (!sub) {
      isNew = true;
      sub = {
        id,
        feedUrl: url,
        title: feed.title || meta.title || 'Podcast sem título',
        author: feed.author || meta.author || '',
        image: feed.image || meta.image || '',
        subscribedAt: now,
        cutoff: now - CUTOFF_DAYS * DAY,
        autoplay: true,
        lastUpdated: now
      };
      state.subs[id] = sub;
    }
    const result = mergeEpisodes(state, sub, feed.items || [], now);
    return { sub, isNew, added: result.added, pending: result.pending };
  }

  /**
   * Junta os episódios de um feed (subscrição nova ou atualização).
   * A regra dos 14 dias só se aplica a episódios que ainda não conhecemos,
   * por isso um episódio reposto na fila nunca volta a ser marcado.
   */
  function mergeEpisodes(state, sub, items, now) {
    now = now == null ? Date.now() : now;
    let added = 0;
    let pending = 0;
    for (const it of items) {
      if (!it || !it.audio) continue;
      const id = episodeIdFor(sub.id, it);
      const fields = {
        id,
        subId: sub.id,
        title: it.title || 'Episódio sem título',
        pubDate: Number(it.pubDate) || 0,
        audio: it.audio,
        duration: Number(it.duration) || 0,
        image: it.image || '',
        link: it.link || ''
      };
      const existing = state.episodes[id];
      if (existing) {
        Object.assign(existing, fields);
        continue;
      }
      state.episodes[id] = fields;
      added++;
      if (fields.pubDate && fields.pubDate < sub.cutoff) {
        // a data fixa (a da subscrição) faz com que o episódio reconstruído do feed fique igual
        state.listened[id] = { at: sub.subscribedAt || now, reason: 'auto' };
      } else {
        pending++;
      }
    }
    sub.lastUpdated = now;
    return { added, pending };
  }

  function updateSubscriptionMeta(state, subId, feed) {
    const sub = state.subs[subId];
    if (!sub || !feed) return;
    if (feed.title) sub.title = feed.title;
    if (feed.author) sub.author = feed.author;
    if (feed.image) sub.image = feed.image;
  }

  function unsubscribe(state, subId, now) {
    if (!state.subs[subId]) return false;
    delete state.subs[subId];
    if (state.removed) state.removed.subs[subId] = now == null ? Date.now() : now;
    for (const id of Object.keys(state.episodes)) {
      if (state.episodes[id].subId === subId) {
        delete state.episodes[id];
        delete state.listened[id];
        delete state.progress[id];
        if (state.current === id) state.current = null;
      }
    }
    return true;
  }

  function setAutoplay(state, subId, on) {
    if (state.subs[subId]) state.subs[subId].autoplay = !!on;
  }

  /* ---------- estado dos episódios ---------- */

  function isListened(state, id) {
    return !!state.listened[id];
  }

  function markListened(state, id, reason, now) {
    if (!state.episodes[id]) return;
    state.listened[id] = { at: now == null ? Date.now() : now, reason: reason || 'manual' };
    delete state.progress[id];
  }

  function markAllListened(state, subId, now) {
    let n = 0;
    for (const ep of Object.values(state.episodes)) {
      if (ep.subId === subId && !state.listened[ep.id]) {
        markListened(state, ep.id, 'batch', now);
        n++;
      }
    }
    return n;
  }

  /** «Voltar à fila»: funciona também para episódios marcados pela regra dos 14 dias. */
  function requeue(state, id) {
    if (!state.listened[id]) return false;
    delete state.listened[id];
    if (state.removed) state.removed.listened[id] = Date.now();
    return true;
  }

  /* ---------- listas ---------- */

  function compareEpisodes(order) {
    const dir = order === 'asc' ? 1 : -1;
    return function (a, b) {
      if (a.pubDate !== b.pubDate) return (a.pubDate - b.pubDate) * dir;
      return a.id < b.id ? -dir : a.id > b.id ? dir : 0;
    };
  }

  function queue(state, opts) {
    opts = opts || {};
    const order = opts.order || state.prefs.order || 'desc';
    return Object.values(state.episodes)
      .filter(ep => state.subs[ep.subId] && !state.listened[ep.id] && (!opts.subId || ep.subId === opts.subId))
      .sort(compareEpisodes(order));
  }

  function queueBySeries(state, order) {
    const groups = {};
    for (const ep of queue(state, { order })) {
      (groups[ep.subId] = groups[ep.subId] || []).push(ep);
    }
    return Object.keys(groups)
      .map(subId => ({ sub: state.subs[subId], episodes: groups[subId] }))
      .sort((a, b) => a.sub.title.localeCompare(b.sub.title, 'pt'));
  }

  function listenedList(state) {
    return Object.values(state.episodes)
      .filter(ep => state.subs[ep.subId] && state.listened[ep.id])
      .sort((a, b) => {
        const la = state.listened[a.id].at, lb = state.listened[b.id].at;
        if (la !== lb) return lb - la;
        return b.pubDate - a.pubDate;
      });
  }

  function pendingCount(state, subId) {
    let n = 0;
    for (const ep of Object.values(state.episodes)) {
      if (ep.subId === subId && !state.listened[ep.id]) n++;
    }
    return n;
  }

  /**
   * Próximo episódio a tocar quando `currentId` termina (igual nas duas vistas):
   * 1. o episódio da mesma série lançado a seguir ao atual (o mais antigo por ouvir publicado depois dele);
   * 2. se não houver, o episódio por ouvir mais antigo de todas as séries.
   * Séries com a reprodução automática desligada nunca começam sozinhas.
   */
  function nextEpisode(state, currentId) {
    const cur = state.episodes[currentId];
    if (!cur) return null;
    const pending = Object.values(state.episodes)
      .filter(ep => ep.id !== currentId && state.subs[ep.subId] && !state.listened[ep.id] && state.subs[ep.subId].autoplay)
      .sort(compareEpisodes('asc'));
    const sameSeries = pending.find(ep => ep.subId === cur.subId
      && (ep.pubDate > cur.pubDate || (ep.pubDate === cur.pubDate && ep.id > cur.id)));
    return sameSeries || pending[0] || null;
  }

  function normalizeText(t) {
    return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  /** Todos os episódios de uma série (ouvidos ou não), do mais recente para o mais antigo, filtrados por texto. */
  function seriesEpisodes(state, subId, query) {
    const words = normalizeText(query).split(/\s+/).filter(Boolean);
    return Object.values(state.episodes)
      .filter(ep => ep.subId === subId && (!words.length || words.every(w => normalizeText(ep.title).includes(w))))
      .sort(compareEpisodes('desc'));
  }

  /* ---------- leitura de feeds RSS / Atom ---------- */

  const NS = {
    itunes: /itunes\.com\/dtds/i,
    media: /search\.yahoo\.com\/mrss/i,
    googleplay: /google\.com\/schemas\/play-podcasts/i
  };

  function matches(el, local, ns) {
    if (el.localName !== local) return false;
    if (!ns) return !el.prefix;
    if (el.namespaceURI && NS[ns] && NS[ns].test(el.namespaceURI)) return true;
    return el.prefix === ns;
  }
  function kids(el, local, ns) {
    const out = [];
    if (!el) return out;
    for (const c of Array.from(el.children || [])) if (matches(c, local, ns)) out.push(c);
    return out;
  }
  function kid(el, local, ns) {
    return kids(el, local, ns)[0] || null;
  }
  function txt(el) {
    return el ? (el.textContent || '').trim() : '';
  }
  function absUrl(u, base) {
    u = (u || '').trim();
    if (!u) return '';
    try { return new URL(u, base || undefined).href; } catch (e) { return /^https?:\/\//i.test(u) ? u : ''; }
  }

  function parseDuration(s) {
    s = (s || '').trim();
    if (!s) return 0;
    if (/^\d+(\.\d+)?$/.test(s)) return Math.round(parseFloat(s));
    const parts = s.split(':').map(p => parseInt(p, 10) || 0);
    return parts.reduce((acc, p) => acc * 60 + p, 0);
  }

  function parseDate(s) {
    s = (s || '').trim();
    if (!s) return 0;
    let t = Date.parse(s);
    if (isNaN(t)) {
      // Alguns feeds usam nomes de fuso não normalizados ou dias em português
      t = Date.parse(s.replace(/^[^,]*,\s*/, '').replace(/\s+[A-Z]{3,4}$/, ' GMT'));
    }
    return isNaN(t) ? 0 : t;
  }

  function isImageType(type, url) {
    return /^image\//i.test(type || '') || /\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(url || '');
  }
  function isAudioType(type, url) {
    return /^(audio|video)\//i.test(type || '') || /\.(mp3|m4a|aac|ogg|oga|opus|wav|mp4|m4b|flac)(\?|$)/i.test(url || '');
  }

  /** Imagem de um elemento (canal ou episódio) nos formatos iTunes, RSS e Media RSS. */
  function findImage(el, base) {
    if (!el) return '';
    const it = kid(el, 'image', 'itunes');
    if (it && (it.getAttribute('href') || it.getAttribute('url'))) return absUrl(it.getAttribute('href') || it.getAttribute('url'), base);
    const gp = kid(el, 'image', 'googleplay');
    if (gp && gp.getAttribute('href')) return absUrl(gp.getAttribute('href'), base);
    const rssImg = kid(el, 'image', null);
    if (rssImg) {
      const u = txt(kid(rssImg, 'url', null)) || rssImg.getAttribute('href') || (rssImg.children.length === 0 ? txt(rssImg) : '');
      if (u) return absUrl(u, base);
    }
    const media = findMediaImage(el, base);
    if (media) return media;
    for (const enc of kids(el, 'enclosure', null)) {
      const u = enc.getAttribute('url');
      if (isImageType(enc.getAttribute('type'), u)) return absUrl(u, base);
    }
    const logo = kid(el, 'logo', null) || kid(el, 'icon', null); // Atom
    if (logo) return absUrl(txt(logo), base);
    return '';
  }
  function findMediaImage(el, base) {
    const thumb = kid(el, 'thumbnail', 'media');
    if (thumb && thumb.getAttribute('url')) return absUrl(thumb.getAttribute('url'), base);
    for (const mc of kids(el, 'content', 'media')) {
      const u = mc.getAttribute('url');
      if (u && (mc.getAttribute('medium') === 'image' || isImageType(mc.getAttribute('type'), u))) return absUrl(u, base);
      const inner = kid(mc, 'thumbnail', 'media');
      if (inner && inner.getAttribute('url')) return absUrl(inner.getAttribute('url'), base);
    }
    for (const g of kids(el, 'group', 'media')) {
      const u = findMediaImage(g, base);
      if (u) return u;
    }
    return '';
  }

  function findAudio(el, base) {
    for (const enc of kids(el, 'enclosure', null)) {
      const u = enc.getAttribute('url');
      if (u && isAudioType(enc.getAttribute('type'), u)) return { url: absUrl(u, base), length: enc.getAttribute('length') };
    }
    for (const enc of kids(el, 'enclosure', null)) {
      const u = enc.getAttribute('url');
      if (u && !isImageType(enc.getAttribute('type'), u)) return { url: absUrl(u, base) };
    }
    const fromMedia = (parent) => {
      for (const mc of kids(parent, 'content', 'media')) {
        const u = mc.getAttribute('url');
        if (u && (mc.getAttribute('medium') === 'audio' || isAudioType(mc.getAttribute('type'), u))) {
          return { url: absUrl(u, base), duration: mc.getAttribute('duration') };
        }
      }
      return null;
    };
    const m = fromMedia(el);
    if (m) return m;
    for (const g of kids(el, 'group', 'media')) {
      const mg = fromMedia(g);
      if (mg) return mg;
    }
    for (const link of kids(el, 'link', null)) { // Atom
      if (link.getAttribute('rel') === 'enclosure' && link.getAttribute('href')) {
        return { url: absUrl(link.getAttribute('href'), base) };
      }
    }
    return null;
  }

  class FeedError extends Error {
    constructor(message, code) { super(message); this.code = code || 'invalid'; }
  }

  /** Lê um feed RSS 2.0 ou Atom. Precisa de DOMParser (navegador). */
  function parseFeed(xmlText, feedUrl, ParserCtor) {
    const Parser = ParserCtor || (typeof DOMParser !== 'undefined' ? DOMParser : null);
    if (!Parser) throw new Error('DOMParser indisponível');
    const text = String(xmlText || '').replace(/^﻿/, '').trim();
    if (!text || text[0] !== '<') throw new FeedError('O endereço não devolveu um feed RSS.', 'invalid');
    const doc = new Parser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) {
      throw new FeedError('O feed tem erros e não pode ser lido.', 'invalid');
    }
    const root = doc.documentElement;
    let channel = null, itemEls = [], atom = false;
    if (root.localName === 'rss' || root.localName === 'RDF') {
      channel = kid(root, 'channel', null) || root;
      itemEls = kids(channel, 'item', null);
      if (!itemEls.length) itemEls = kids(root, 'item', null);
    } else if (root.localName === 'feed') {
      atom = true;
      channel = root;
      itemEls = kids(root, 'entry', null);
    } else {
      throw new FeedError('O endereço não é um feed RSS de podcast.', 'invalid');
    }

    const base = feedUrl;
    const author = txt(kid(channel, 'author', 'itunes')) || txt(kid(kid(channel, 'author', null), 'name', null))
      || txt(kid(channel, 'author', null)) || txt(kid(channel, 'managingEditor', null))
      || txt(kid(kid(channel, 'owner', 'itunes'), 'name', 'itunes'));
    const feed = {
      title: txt(kid(channel, 'title', null)),
      author,
      image: findImage(channel, base),
      items: []
    };

    for (const it of itemEls) {
      const audio = findAudio(it, base);
      if (!audio || !audio.url) continue;
      const guidEl = kid(it, 'guid', null) || kid(it, 'id', null);
      let link = '';
      const linkEl = kids(it, 'link', null).find(l => !l.getAttribute('rel') || l.getAttribute('rel') === 'alternate');
      if (linkEl) link = atom ? (linkEl.getAttribute('href') || '') : txt(linkEl);
      feed.items.push({
        guid: txt(guidEl),
        title: txt(kid(it, 'title', 'itunes')) || txt(kid(it, 'title', null)),
        pubDate: parseDate(txt(kid(it, 'pubDate', null)) || txt(kid(it, 'published', null))
          || txt(kid(it, 'date', null)) || txt(kid(it, 'updated', null))),
        audio: audio.url,
        duration: parseDuration(txt(kid(it, 'duration', 'itunes')) || audio.duration || ''),
        image: findImage(it, base),
        link: absUrl(link, base)
      });
    }
    if (!feed.items.length) {
      throw new FeedError('O feed não tem episódios com áudio.', 'empty');
    }
    return feed;
  }

  return {
    DAY, CUTOFF_DAYS, STORAGE_KEY,
    hash, subIdFor, episodeIdFor, normalizeFeedUrl,
    emptyState, normalizeState, loadState, saveState, mergeStates, sameContent, compactState,
    addSubscription, mergeEpisodes, updateSubscriptionMeta, unsubscribe, setAutoplay,
    isListened, markListened, markAllListened, requeue,
    queue, queueBySeries, listenedList, pendingCount, nextEpisode, seriesEpisodes, normalizeText,
    parseFeed, parseDuration, parseDate, FeedError
  };
});
