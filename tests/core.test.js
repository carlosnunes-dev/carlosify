// Testes da lógica central: node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');

const DAY = C.DAY;
const NOW = Date.UTC(2026, 11, 1, 10, 0, 0);

function feed(title, ages, extra) {
  return {
    title, author: 'Autor ' + title, image: 'https://img/' + title + '.jpg',
    items: ages.map((age, i) => Object.assign({
      guid: title + '-' + i,
      title: title + ' ep ' + i,
      pubDate: NOW - age * DAY,
      audio: 'https://audio/' + title + '/' + i + '.mp3',
      duration: 600
    }, (extra || {})[i] || {}))
  };
}
function titles(list) { return list.map(e => e.title); }

test('regra dos 14 dias: mais antigos ficam ouvidos, os restantes entram em «Por ouvir»', () => {
  const s = C.emptyState();
  const r = C.addSubscription(s, feed('A', [1, 13.9, 14.1, 40]), 'https://a/feed', NOW);
  assert.equal(r.pending, 2);
  assert.equal(r.sub.cutoff, NOW - 14 * DAY);
  assert.deepEqual(titles(C.queue(s)), ['A ep 0', 'A ep 1']);
  const l = C.listenedList(s);
  assert.deepEqual(titles(l).sort(), ['A ep 2', 'A ep 3']);
  assert.ok(l.every(e => s.listened[e.id].reason === 'auto'));
});

test('o limite fica guardado por série e as atualizações respeitam a data da subscrição', () => {
  const s = C.emptyState();
  const { sub } = C.addSubscription(s, feed('A', [1]), 'https://a/feed', NOW);
  const later = NOW + 30 * DAY;
  // Na atualização, 30 dias depois, aparecem episódios: um publicado 10 dias depois da subscrição,
  // e um antigo (20 dias antes da subscrição) que não estava no feed.
  const upd = { title: 'A', items: [
    { guid: 'novo', title: 'novo', pubDate: NOW + 10 * DAY, audio: 'https://x/n.mp3' },
    { guid: 'antigo', title: 'antigo', pubDate: NOW - 20 * DAY, audio: 'https://x/o.mp3' },
    { guid: 'limite', title: 'dentro do limite', pubDate: NOW - 13 * DAY, audio: 'https://x/l.mp3' }
  ] };
  const res = C.mergeEpisodes(s, sub, upd.items, later);
  assert.equal(sub.cutoff, NOW - 14 * DAY, 'o limite não muda com as atualizações');
  assert.equal(res.added, 3);
  assert.equal(res.pending, 2);
  assert.deepEqual(titles(C.queue(s)), ['novo', 'A ep 0', 'dentro do limite']);
});

test('marcação individual e em lote', () => {
  const s = C.emptyState();
  C.addSubscription(s, feed('A', [1, 2, 3]), 'https://a/feed', NOW);
  C.addSubscription(s, feed('B', [1, 2]), 'https://b/feed', NOW);
  const first = C.queue(s)[0];
  C.markListened(s, first.id, 'manual', NOW);
  assert.equal(s.listened[first.id].reason, 'manual');
  assert.equal(C.queue(s).length, 4);
  const subA = C.subIdFor('https://a/feed');
  const n = C.markAllListened(s, subA, NOW);
  assert.equal(n, first.subId === subA ? 2 : 3);
  assert.equal(C.pendingCount(s, subA), 0);
  assert.ok(C.queue(s).every(e => e.subId !== subA));
});

test('«Voltar à fila» desmarca, incluindo episódios da regra dos 14 dias, e resiste às atualizações', () => {
  const s = C.emptyState();
  const f = feed('A', [1, 30]);
  const { sub } = C.addSubscription(s, f, 'https://a/feed', NOW);
  const old = C.listenedList(s)[0];
  assert.equal(s.listened[old.id].reason, 'auto');
  assert.ok(C.requeue(s, old.id));
  assert.equal(C.isListened(s, old.id), false);
  C.mergeEpisodes(s, sub, f.items, NOW + 5 * DAY); // atualização do feed
  assert.equal(C.isListened(s, old.id), false, 'continua por ouvir depois de atualizar');
  assert.equal(C.queue(s).length, 2);
});

test('ordem: recentes primeiro por defeito e inversão', () => {
  const s = C.emptyState();
  C.addSubscription(s, feed('A', [5, 1, 3]), 'https://a/feed', NOW);
  assert.deepEqual(titles(C.queue(s)), ['A ep 1', 'A ep 2', 'A ep 0']);
  assert.deepEqual(titles(C.queue(s, { order: 'asc' })), ['A ep 0', 'A ep 2', 'A ep 1']);
});

function twoSeries() {
  const s = C.emptyState();
  // A: 1, 3, 5 dias; B: 2, 4 dias  -> fila global (recentes): A1 B2 A3 B4 A5
  C.addSubscription(s, feed('A', [1, 3, 5]), 'https://a/feed', NOW);
  C.addSubscription(s, feed('B', [2, 4]), 'https://b/feed', NOW);
  const ep = t => Object.values(s.episodes).find(e => e.title === t);
  return { s, ep, A: C.subIdFor('https://a/feed'), B: C.subIdFor('https://b/feed') };
}

test('reprodução automática «Por data»: segue a fila global', () => {
  const { s, ep } = twoSeries();
  const n = C.nextEpisode(s, ep('A ep 0').id, { view: 'date', order: 'desc' });
  assert.equal(n.title, 'B ep 0');
  const n2 = C.nextEpisode(s, ep('B ep 0').id, { view: 'date', order: 'asc' });
  assert.equal(n2.title, 'A ep 0');
});

test('reprodução automática «Por data»: salta séries com reprodução automática desligada', () => {
  const { s, ep, B } = twoSeries();
  C.setAutoplay(s, B, false);
  assert.equal(C.nextEpisode(s, ep('A ep 0').id, { view: 'date', order: 'desc' }).title, 'A ep 1');
  // episódio de B iniciado manualmente: no fim segue para o próximo elegível de outra série
  assert.equal(C.nextEpisode(s, ep('B ep 0').id, { view: 'date', order: 'desc' }).title, 'A ep 1');
  // fim da fila: não há próximo
  assert.equal(C.nextEpisode(s, ep('A ep 2').id, { view: 'date', order: 'desc' }), null);
});

test('reprodução automática «Por série»: só dentro da série e para se estiver desligada', () => {
  const { s, ep, A } = twoSeries();
  assert.equal(C.nextEpisode(s, ep('A ep 0').id, { view: 'series', order: 'desc' }).title, 'A ep 1');
  assert.equal(C.nextEpisode(s, ep('A ep 1').id, { view: 'series', order: 'asc' }).title, 'A ep 0');
  assert.equal(C.nextEpisode(s, ep('A ep 2').id, { view: 'series', order: 'desc' }), null, 'último da série');
  C.setAutoplay(s, A, false);
  assert.equal(C.nextEpisode(s, ep('A ep 0').id, { view: 'series', order: 'desc' }), null);
});

test('o próximo é calculado a partir da posição do episódio atual, mesmo depois de marcado', () => {
  const { s, ep } = twoSeries();
  const cur = ep('B ep 0');
  C.markListened(s, cur.id, 'finished');
  assert.equal(C.nextEpisode(s, cur.id, { view: 'date', order: 'desc' }).title, 'A ep 1');
  // episódios já ouvidos à frente são saltados
  C.markListened(s, ep('A ep 1').id, 'manual');
  assert.equal(C.nextEpisode(s, cur.id, { view: 'date', order: 'desc' }).title, 'B ep 1');
});

test('cancelar subscrição apaga a série e o histórico', () => {
  const { s, A } = twoSeries();
  C.unsubscribe(s, A);
  assert.equal(s.subs[A], undefined);
  assert.ok(Object.values(s.episodes).every(e => e.subId !== A));
  assert.equal(C.queue(s).length, 2);
});

test('duração e datas', () => {
  assert.equal(C.parseDuration('1:02:03'), 3723);
  assert.equal(C.parseDuration('45:10'), 2710);
  assert.equal(C.parseDuration('1800'), 1800);
  assert.ok(C.parseDate('Mon, 30 Nov 2026 06:00:00 +0000') > 0);
  assert.equal(C.parseDate(''), 0);
});

test('guardar e carregar estado', () => {
  const mem = {};
  const st = { getItem: k => mem[k] || null, setItem: (k, v) => { mem[k] = v; } };
  const { s } = twoSeries();
  s.prefs.order = 'asc';
  C.saveState(st, s);
  const back = C.loadState(st);
  assert.equal(back.prefs.order, 'asc');
  assert.equal(Object.keys(back.episodes).length, 5);
  assert.deepEqual(C.loadState({ getItem: () => '{corrupto' }).subs, {});
});
