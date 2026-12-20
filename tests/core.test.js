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

test('reprodução automática: passa ao episódio seguinte da mesma série', () => {
  const { s, ep } = twoSeries(); // A: 1, 3, 5 dias; B: 2, 4 dias
  assert.equal(C.nextEpisode(s, ep('A ep 2').id).title, 'A ep 1', 'A 5 dias -> A 3 dias');
  assert.equal(C.nextEpisode(s, ep('A ep 1').id).title, 'A ep 0', 'A 3 dias -> A 1 dia');
  assert.equal(C.nextEpisode(s, ep('B ep 1').id).title, 'B ep 0', 'B 4 dias -> B 2 dias');
});

test('reprodução automática: sem episódio seguinte na série, vai para o mais antigo de todas as séries', () => {
  const { s, ep } = twoSeries(); // A: 1, 3, 5 dias; B: 2, 4 dias
  assert.equal(C.nextEpisode(s, ep('A ep 0').id).title, 'A ep 2', 'A 1 dia (último) -> A 5 dias (o mais antigo de todos)');
  assert.equal(C.nextEpisode(s, ep('B ep 0').id).title, 'A ep 2', 'B 2 dias (último) -> A 5 dias');
  C.markListened(s, ep('A ep 2').id, 'manual');
  assert.equal(C.nextEpisode(s, ep('A ep 0').id).title, 'B ep 1', 'depois de A 5 dias ouvido -> B 4 dias');
});

test('o mesmo comportamento nas duas vistas e em qualquer ordem', () => {
  const { s, ep } = twoSeries();
  s.prefs.view = 'series'; s.prefs.order = 'desc';
  assert.equal(C.nextEpisode(s, ep('A ep 2').id).title, 'A ep 1');
  s.prefs.view = 'date'; s.prefs.order = 'asc';
  assert.equal(C.nextEpisode(s, ep('B ep 0').id).title, 'A ep 2');
});

test('episódios já ouvidos são saltados e o próximo é calculado mesmo depois de marcar o atual', () => {
  const { s, ep } = twoSeries();
  C.markListened(s, ep('A ep 2').id, 'finished');
  C.markListened(s, ep('A ep 1').id, 'manual');
  assert.equal(C.nextEpisode(s, ep('A ep 2').id).title, 'A ep 0');
});

test('séries com reprodução automática desligada não começam sozinhas', () => {
  const { s, ep, A, B } = twoSeries();
  C.setAutoplay(s, B, false);
  assert.equal(C.nextEpisode(s, ep('B ep 0').id).title, 'A ep 2', 'B desligada: vai para A');
  C.setAutoplay(s, A, false);
  assert.equal(C.nextEpisode(s, ep('A ep 2').id), null, 'todas desligadas: para');
  C.setAutoplay(s, B, true);
  assert.equal(C.nextEpisode(s, ep('A ep 2').id).title, 'B ep 1', 'A desligada: não continua em A');
});

test('episódios da série: todos, do mais recente para o mais antigo, com pesquisa sem acentos', () => {
  const { s, A } = twoSeries();
  const all = C.seriesEpisodes(s, A, '');
  assert.deepEqual(all.map(e => e.title), ['A ep 0', 'A ep 1', 'A ep 2']);
  s.episodes[all[1].id].title = 'Entrevista à Ministra da Saúde';
  assert.deepEqual(C.seriesEpisodes(s, A, 'saude ministra').map(e => e.title), ['Entrevista à Ministra da Saúde']);
  assert.equal(C.seriesEpisodes(s, A, 'inexistente').length, 0);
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

test('junção de dados: subscrições e ouvidos de dois dispositivos somam-se', () => {
  const a = C.emptyState(), b = C.emptyState();
  C.addSubscription(a, feed('A', [1, 2]), 'https://a/feed', NOW);
  C.addSubscription(b, feed('B', [1]), 'https://b/feed', NOW);
  const epA = C.queue(a)[0].id;
  C.markListened(a, epA, 'finished', NOW + 10);
  a.savedAt = NOW + 10; b.savedAt = NOW + 5;
  const m = C.mergeStates(a, b, NOW + 20);
  assert.equal(Object.keys(m.subs).length, 2);
  assert.ok(m.listened[epA]);
  assert.equal(m.savedAt, NOW + 10);
});

test('junção de dados: um estado vazio nunca apaga as subscrições', () => {
  const a = C.emptyState();
  C.addSubscription(a, feed('A', [1]), 'https://a/feed', NOW);
  a.savedAt = NOW;
  const vazio = C.emptyState(); vazio.savedAt = NOW + 1000;
  assert.equal(Object.keys(C.mergeStates(vazio, a, NOW).subs).length, 1);
});

test('junção de dados: remover e voltar à fila propagam-se, voltar a subscrever também', () => {
  const a = C.emptyState();
  C.addSubscription(a, feed('A', [1, 2]), 'https://a/feed', NOW);
  C.addSubscription(a, feed('B', [1]), 'https://b/feed', NOW);
  const ep = C.queue(a, { order: 'asc' })[0].id;
  C.markListened(a, ep, 'manual', NOW + 1);
  a.savedAt = NOW + 1;
  const b = JSON.parse(JSON.stringify(a));
  const subB = Object.values(b.subs).find(s => s.title === 'B').id;
  C.unsubscribe(b, subB, NOW + 50);
  C.requeue(b, ep);
  b.savedAt = NOW + 60;
  const m = C.mergeStates(a, b, NOW + 100);
  assert.equal(Object.keys(m.subs).length, 1);
  assert.ok(!m.listened[ep], 'voltou à fila');
  // voltar a subscrever depois da remoção
  const c = JSON.parse(JSON.stringify(m));
  C.addSubscription(c, feed('B', [1]), 'https://b/feed', NOW + 200);
  c.savedAt = NOW + 200;
  const m2 = C.mergeStates(a, c, NOW + 300);
  assert.equal(Object.keys(m2.subs).length, 2);
});

test('cópia compacta: sem episódios antigos da regra dos 14 dias, e volta igual depois de atualizar o feed', () => {
  const s = C.emptyState();
  const f = feed('A', [1, 5, 30, 60]);
  const { sub } = C.addSubscription(s, f, 'https://a/feed', NOW);
  const old = C.listenedList(s).map(e => e.id);
  assert.equal(old.length, 2);
  const manual = C.queue(s)[1];
  C.markListened(s, manual.id, 'manual', NOW);
  const compact = C.compactState(s);
  assert.equal(Object.keys(compact.episodes).length, 2, 'só ficam os 2 recentes');
  assert.ok(old.every(id => !compact.episodes[id] && !compact.listened[id]));
  assert.equal(compact.listened[manual.id].reason, 'manual', 'marcações feitas à mão ficam');
  assert.ok(!('image' in compact.episodes[manual.id]) || compact.episodes[manual.id].image !== sub.image);
  // noutro dispositivo: carrega a cópia compacta e atualiza o feed
  const other = C.normalizeState(JSON.parse(JSON.stringify(compact)));
  C.mergeEpisodes(other, other.subs[sub.id], f.items, NOW + 3 * DAY);
  assert.deepEqual(titles(C.queue(other)), titles(C.queue(s)));
  assert.deepEqual(other.listened, s.listened, 'os antigos voltam como ouvidos, com a mesma data');
  other.subs[sub.id].lastUpdated = sub.lastUpdated;
  assert.ok(C.sameContent(other, s), 'conteúdo igual (a ordem das chaves não conta)');
});

test('juntar uma cópia compacta com a completa não perde campos dos episódios', () => {
  const s = C.emptyState();
  C.addSubscription(s, feed('A', [1, 2]), 'https://a/feed', NOW);
  const compact = C.normalizeState(JSON.parse(JSON.stringify(C.compactState(s))));
  const merged = C.mergeStates(s, Object.assign(compact, { savedAt: NOW + 1 }), NOW);
  for (const ep of Object.values(s.episodes)) assert.equal(merged.episodes[ep.id].duration, 600);
  assert.equal(C.queue(merged)[0].pubDate, C.queue(s)[0].pubDate);
});
