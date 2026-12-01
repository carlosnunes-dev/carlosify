// Testes de ponta a ponta no Chromium (Playwright), com a rede simulada.
//   npm i -D playwright && npx playwright install chromium   (só na primeira vez)
//   node tests/e2e.js
'use strict';
const path = require('path');
const fs = require('fs');
const assert = require('assert/strict');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const PORT = 8765;
const BASE = `http://127.0.0.1:${PORT}/`;
const DAY = 86400000;
const NOW = Date.now();
const SHOTS = process.env.SHOTS || '';

/* ---------- ficheiro de áudio de teste (6 s de silêncio) ---------- */
function makeWav(seconds) {
  const rate = 8000, n = rate * seconds;
  const b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  b.fill(128, 44);
  return b;
}
const fixtures = path.join(__dirname, 'fixtures');
fs.mkdirSync(fixtures, { recursive: true });
fs.writeFileSync(path.join(fixtures, 'silencio.wav'), makeWav(40));

/* ---------- feeds de teste ---------- */
const rfc = ms => new Date(ms).toUTCString();
function rss(title, eps, channelImg) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:media="http://search.yahoo.com/mrss/">
<channel><title>${title}</title><itunes:author>Autor de ${title}</itunes:author>
${channelImg || ''}
${eps.map(e => `<item><title>${e.title}</title><guid>${e.guid}</guid><pubDate>${rfc(NOW - e.age * DAY)}</pubDate>
<enclosure url="${e.audio || BASE + 'tests/fixtures/silencio.wav?ep=' + e.guid}" type="audio/wav" length="48044"/>
<itunes:duration>0:40</itunes:duration>${e.img || ''}</item>`).join('\n')}
</channel></rss>`;
}
const FEEDS = {
  'https://exemplo.pt/alfa.xml': rss('Alfa', [
    { guid: 'a1', title: 'Alfa 1 dia', age: 1, img: '<itunes:image href="https://img.test/a1.png"/>' },
    { guid: 'a5', title: 'Alfa 5 dias', age: 5, img: '<media:thumbnail url="https://img.test/a5.png"/>' },
    { guid: 'a13', title: 'Alfa 13 dias', age: 13, img: '<media:content url="https://img.test/a13.png" medium="image"/>' },
    { guid: 'a15', title: 'Alfa 15 dias', age: 15 },
    { guid: 'a30', title: 'Alfa 30 dias', age: 30 }
  ], '<itunes:image href="https://img.test/alfa.png"/>'),
  'https://exemplo.pt/beta.xml': rss('Beta', [
    { guid: 'b2', title: 'Beta 2 dias', age: 2 },
    { guid: 'b3', title: 'Beta 3 dias', age: 3 },
    { guid: 'b20', title: 'Beta 20 dias', age: 20 }
  ], '<image><url>https://img.test/beta.png</url><title>Beta</title></image>'),
  'https://exemplo.pt/gama.xml': rss('Gama', [
    { guid: 'g4', title: 'Gama audio partido', age: 4, audio: BASE + 'tests/fixtures/nao-existe.mp3' }
  ]),
  'https://exemplo.pt/invalido.xml': '<html><body>Isto não é um feed</body></html>'
};
const ITUNES = {
  results: [
    { collectionId: 1, collectionName: 'Alfa', artistName: 'Autor de Alfa', artworkUrl600: 'https://img.test/alfa.png', feedUrl: 'https://exemplo.pt/alfa.xml' },
    { collectionId: 2, collectionName: 'Sem feed', artistName: 'Ninguém', artworkUrl100: 'https://img.test/x.png' }
  ]
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function main() {
  const server = require(path.join(ROOT, 'server.js'));
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'pt-PT' });
  const proxied = [];
  // Rede simulada: o proxy local responde com os feeds de teste; os pedidos externos são bloqueados.
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/proxy') {
      const target = url.searchParams.get('url');
      proxied.push(target);
      if (target.startsWith('https://itunes.apple.com/search')) {
        const term = new URL(target).searchParams.get('term');
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(term === 'zzzz' ? { resultCount: 0, results: [] } : ITUNES) });
      }
      if (FEEDS[target]) return route.fulfill({ contentType: 'application/xml', body: FEEDS[target] });
      return route.fulfill({ status: 404, body: 'nada' });
    }
    if (url.hostname === 'img.test') return route.fulfill({ contentType: 'image/png', body: PNG });
    if (url.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });

  // Regista os controlos de media que a app define (para simular os botões do carro)
  await context.addInitScript(() => {
    window.__ms = {};
    if (navigator.mediaSession) {
      const orig = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
      navigator.mediaSession.setActionHandler = (a, h) => { window.__ms[a] = h; try { orig(a, h); } catch (e) {} };
    }
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.Carlosify.state)));
  const titlesIn = sel => page.$$eval(sel + ' .ep-title', els => els.map(e => e.textContent));
  const shot = async name => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  const step = (name) => console.log('✓ ' + name);
  const LABELS = { 'por-ouvir': 'Por ouvir', 'ja-ouvidos': 'Já ouvidos', 'descobrir': 'Descobrir', 'subscricoes': 'Subscrições' };
  const go = async (r) => { await page.click(`a[href="#${r}"]`); await page.waitForFunction(t => (document.querySelector('h1') || {}).textContent === t, LABELS[r]); };

  await page.goto(BASE + '#por-ouvir');
  await page.waitForSelector('.empty');
  await shot('01-vazio');

  /* --- Descobrir: pesquisa, sem resultados, subscrever --- */
  await go('descobrir');
  await page.fill('#q', 'zzzz');
  await page.press('#q', 'Enter');
  await page.waitForSelector('text=Sem resultados');
  step('pesquisa sem resultados');
  await page.fill('#q', 'alfa');
  await page.press('#q', 'Enter');
  await page.waitForSelector('.result');
  assert.equal(await page.locator('.result').count(), 2);
  assert.ok(await page.locator('.result >> text=Sem RSS').isVisible());
  assert.ok(proxied.some(u => u.includes('country=PT')), 'pesquisa no catálogo português');
  await shot('02-pesquisa');
  await page.click('.result [data-action="subscribe"]');
  await page.waitForSelector('.result >> text=Subscrito');
  step('pesquisa e subscrição a partir do Apple Podcasts');

  /* --- RSS: feed inválido e subscrição por link --- */
  await page.fill('#rss', 'https://exemplo.pt/invalido.xml');
  await page.click('[data-form="rss"] button');
  await page.waitForSelector('.notice.error');
  const errText = await page.textContent('.notice.error');
  assert.match(errText, /feed/i);
  step('feed inválido: ' + errText.trim());
  await page.fill('#rss', 'https://exemplo.pt/beta.xml');
  await page.click('[data-form="rss"] button');
  await page.waitForFunction(() => Object.keys(window.Carlosify.state.subs).length === 2);
  step('subscrição por link RSS');

  /* --- Regra dos 14 dias --- */
  let st = await S();
  const byGuidTitle = t => Object.values(st.episodes).find(e => e.title === t);
  for (const t of ['Alfa 15 dias', 'Alfa 30 dias', 'Beta 20 dias']) {
    assert.equal(st.listened[byGuidTitle(t).id].reason, 'auto', t + ' deve estar ouvido (regra dos 14 dias)');
  }
  for (const t of ['Alfa 1 dia', 'Alfa 5 dias', 'Alfa 13 dias', 'Beta 2 dias', 'Beta 3 dias']) {
    assert.ok(!st.listened[byGuidTitle(t).id], t + ' deve estar por ouvir');
  }
  for (const sub of Object.values(st.subs)) assert.ok(Math.abs(sub.cutoff - (sub.subscribedAt - 14 * DAY)) < 1, 'limite guardado por série');
  await go('por-ouvir');
  assert.deepEqual(await titlesIn('#view'), ['Alfa 1 dia', 'Beta 2 dias', 'Beta 3 dias', 'Alfa 5 dias', 'Alfa 13 dias']);
  await go('ja-ouvidos');
  assert.equal(await page.locator('.tag.auto').count(), 3);
  step('corte de 14 dias (5 por ouvir, 3 classificados como ouvidos)');

  /* --- Capas: episódio (iTunes, Media RSS), série como alternativa --- */
  await go('por-ouvir');
  const covers = await page.$$eval('#view .ep', els => els.map(e => [e.querySelector('.ep-title').textContent, (e.querySelector('img.cover') || {}).src || 'ícone']));
  const cmap = Object.fromEntries(covers);
  assert.equal(cmap['Alfa 1 dia'], 'https://img.test/a1.png');
  assert.equal(cmap['Alfa 5 dias'], 'https://img.test/a5.png');
  assert.equal(cmap['Alfa 13 dias'], 'https://img.test/a13.png');
  assert.equal(cmap['Beta 2 dias'], 'https://img.test/beta.png');
  step('capas de episódio (iTunes, media:thumbnail, media:content) e da série (RSS image)');
  await shot('03-por-data');

  /* --- Ordem invertida e guardada --- */
  await page.click('[data-action="order"]');
  assert.deepEqual(await titlesIn('#view'), ['Alfa 13 dias', 'Alfa 5 dias', 'Beta 3 dias', 'Beta 2 dias', 'Alfa 1 dia']);
  await page.reload();
  await page.waitForSelector('#view .ep');
  assert.equal((await S()).prefs.order, 'asc');
  assert.equal((await titlesIn('#view'))[0], 'Alfa 13 dias');
  await page.click('[data-action="view"][data-value="series"]');
  assert.deepEqual(await titlesIn('.group:nth-of-type(1)'), ['Alfa 13 dias', 'Alfa 5 dias', 'Alfa 1 dia']);
  await page.click('[data-action="order"]');
  assert.deepEqual(await titlesIn('.group:nth-of-type(1)'), ['Alfa 1 dia', 'Alfa 5 dias', 'Alfa 13 dias']);
  await page.click('[data-action="view"][data-value="date"]');
  step('ordem invertida em ambas as vistas e guardada após recarregar');

  /* --- Marcação individual e reposição --- */
  await page.click('.ep:has-text("Beta 3 dias") [data-action="mark"]');
  assert.ok(!(await titlesIn('#view')).includes('Beta 3 dias'));
  step('marcação individual com ✓');
  await go('ja-ouvidos');
  await page.click('.ep:has-text("Alfa 15 dias") [data-action="requeue"]');
  await page.click('.ep:has-text("Beta 3 dias") [data-action="requeue"]');
  await go('por-ouvir');
  let q = await titlesIn('#view');
  assert.ok(q.includes('Alfa 15 dias') && q.includes('Beta 3 dias'));
  step('«Voltar à fila» (também para um episódio da regra dos 14 dias)');

  /* --- Atualizar: a reposição mantém-se e a regra usa o limite guardado --- */
  await page.click('[data-action="refresh"]');
  await page.waitForSelector('[data-action="refresh"]:not([disabled])');
  q = await titlesIn('#view');
  assert.ok(q.includes('Alfa 15 dias'), 'o episódio reposto continua na fila depois de atualizar');
  assert.ok(!q.includes('Alfa 30 dias'));
  step('«Atualizar» respeita o limite e as reposições');

  /* --- Marcar todos (vista por série) e confirmação de cancelamento --- */
  await page.click('[data-action="view"][data-value="series"]');
  await shot('04-por-serie');
  const beta = page.locator('.group', { hasText: 'Beta' });
  await beta.locator('[data-action="markall"]').click();
  assert.equal(await page.locator('.group', { hasText: 'Beta' }).count(), 0);
  step('marcar todos como ouvidos (lote)');
  await go('ja-ouvidos');
  await page.click('.ep:has-text("Beta 2 dias") [data-action="requeue"]');
  await page.click('.ep:has-text("Beta 3 dias") [data-action="requeue"]');
  await go('por-ouvir');

  /* --- Reprodução automática «Por data» --- */
  // Fila (recentes primeiro): Alfa 1, Beta 2, Beta 3, Alfa 5, Alfa 13, Alfa 15
  await page.click('[data-action="view"][data-value="date"]');
  assert.deepEqual(await titlesIn('#view'), ['Alfa 1 dia', 'Beta 2 dias', 'Beta 3 dias', 'Alfa 5 dias', 'Alfa 13 dias', 'Alfa 15 dias']);
  const finish = async () => {
    await page.waitForFunction(() => { const a = window.Carlosify.audio; return a.readyState >= 1 && isFinite(a.duration); });
    await page.evaluate(() => { const a = window.Carlosify.audio; a.currentTime = a.duration - 0.3; return a.play(); });
  };
  const currentTitle = () => page.evaluate(() => { const s = window.Carlosify.state; return s.current && s.episodes[s.current].title; });
  const waitCurrent = t => page.waitForFunction(t => { const s = window.Carlosify.state; return s.current && s.episodes[s.current].title === t && !window.Carlosify.audio.paused; }, t, { timeout: 8000 });

  await page.click('.ep:has-text("Alfa 1 dia") [data-action="play"]');
  await waitCurrent('Alfa 1 dia');
  await shot('05-leitor');
  await finish();
  await waitCurrent('Beta 2 dias');
  st = await S();
  assert.equal(st.listened[Object.values(st.episodes).find(e => e.title === 'Alfa 1 dia').id].reason, 'finished');
  step('«Por data»: ao terminar marca como ouvido e passa ao seguinte da fila global (Alfa 1 → Beta 2)');

  // Desligar Beta: a fila global deve saltar Beta 3
  await page.click('[data-action="view"][data-value="series"]');
  await page.locator('.group', { hasText: 'Beta' }).locator('[data-action="autoplay"]').click();
  assert.equal(await page.locator('.group', { hasText: 'Beta' }).locator('[data-action="autoplay"]').getAttribute('aria-checked'), 'false');
  await page.click('[data-action="view"][data-value="date"]');
  await finish();
  await waitCurrent('Alfa 5 dias');
  step('«Por data»: salta a série com reprodução automática desligada (Beta 2 → Alfa 5, sem Beta 3)');

  /* --- Reprodução automática «Por série» --- */
  await page.click('[data-action="view"][data-value="series"]');
  await finish();
  await waitCurrent('Alfa 13 dias');
  step('«Por série»: avança dentro da série (Alfa 5 → Alfa 13)');

  // Série com autoplay desligado, iniciada manualmente: para no fim
  await page.locator('.group', { hasText: 'Beta' }).locator('[data-action="play"]').first().click();
  await waitCurrent('Beta 3 dias');
  await finish();
  await page.waitForFunction(() => window.Carlosify.audio.ended || window.Carlosify.audio.paused);
  await page.waitForTimeout(600);
  assert.equal(await currentTitle(), 'Beta 3 dias', 'continua no episódio terminado');
  assert.ok(await page.evaluate(() => window.Carlosify.audio.paused));
  st = await S();
  assert.ok(st.listened[st.current], 'terminado e marcado como ouvido');
  step('«Por série»: série com reprodução automática desligada para no fim do episódio manual');

  // Último episódio elegível da série: para
  await page.locator('.group', { hasText: 'Alfa' }).locator('.ep:has-text("Alfa 15 dias") [data-action="play"]').click();
  await waitCurrent('Alfa 15 dias');
  await finish();
  await page.waitForTimeout(800);
  assert.equal(await currentTitle(), 'Alfa 15 dias');
  assert.ok(await page.evaluate(() => window.Carlosify.audio.paused));
  step('para quando não há episódio seguinte elegível');

  /* --- Posição guardada e retoma --- */
  await page.click('.ep:has-text("Alfa 13 dias") [data-action="play"]');
  await waitCurrent('Alfa 13 dias');
  await page.evaluate(() => { const a = window.Carlosify.audio; a.currentTime = 3.6; });
  await page.click('.mini [data-action="toggle"]');
  await page.waitForFunction(() => window.Carlosify.audio.paused);
  await page.waitForFunction(() => Object.keys(window.Carlosify.state.progress).length > 0);
  st = await S();
  const a13 = Object.values(st.episodes).find(e => e.title === 'Alfa 13 dias').id;
  assert.equal(st.progress[a13], 3);
  await page.reload();
  await page.waitForSelector('.mini');
  await page.waitForFunction(() => window.Carlosify.audio.readyState >= 1);
  await page.waitForFunction(() => Math.abs(window.Carlosify.audio.currentTime - 3) < 0.5);
  step('posição guardada e retomada após recarregar (3 s)');

  /* --- Recuo 15 s / avanço 30 s no leitor completo --- */
  await page.click('[data-action="open-player"]');
  await page.waitForSelector('.sheet');
  await shot('06-leitor-completo');
  await page.click('.sheet [data-action="fwd"]');
  assert.ok(await page.evaluate(() => window.Carlosify.audio.currentTime > 30));
  await page.click('.sheet [data-action="back"]');
  assert.ok(await page.evaluate(() => Math.abs(window.Carlosify.audio.currentTime - 18) < 1));
  await page.click('[data-action="close-player"]');
  step('recuo de 15 s e avanço de 30 s');

  /* --- Falha de áudio --- */
  await go('descobrir');
  await page.fill('#rss', 'https://exemplo.pt/gama.xml');
  await page.click('[data-form="rss"] button');
  await page.waitForFunction(() => Object.keys(window.Carlosify.state.subs).length === 3);
  await go('por-ouvir');
  await page.click('.ep:has-text("Gama audio partido") [data-action="play"]');
  await page.waitForSelector('.toast:has-text("Não foi possível reproduzir")', { timeout: 8000 });
  step('falha de áudio tratada com mensagem');

  /* --- Cancelar subscrição com confirmação --- */
  await page.locator('.group', { hasText: 'Gama' }).locator('[data-action="unsub"]').click();
  await page.waitForSelector('.modal');
  await shot('07-confirmar');
  await page.click('.modal [data-m="cancel"]');
  assert.equal(Object.keys((await S()).subs).length, 3, '«Manter» não cancela');
  await page.locator('.group', { hasText: 'Gama' }).locator('[data-action="unsub"]').click();
  await page.click('.modal [data-m="ok"]');
  assert.equal(Object.keys((await S()).subs).length, 2);
  step('cancelar subscrição pede confirmação');

  /* --- Subscrições --- */
  await go('subscricoes');
  assert.equal(await page.locator('.sub-card').count(), 2);
  await shot('08-subscricoes');
  step('secção «Subscrições» com contagem por ouvir');

  /* --- Comandos do carro (Media Session) --- */
  await go('por-ouvir');
  await page.click('.ep:has-text("Alfa 13 dias") [data-action="play"]');
  await waitCurrent('Alfa 13 dias');
  const t = () => page.evaluate(() => window.Carlosify.audio.currentTime);
  await page.waitForFunction(() => isFinite(window.Carlosify.audio.duration));
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.__ms.pause(); window.Carlosify.audio.currentTime = 20; });
  await page.waitForFunction(() => Math.abs(window.Carlosify.audio.currentTime - 20) < 0.5);
  await page.evaluate(() => window.__ms.nexttrack());
  assert.ok(Math.abs(await t() - 35) < 1, 'faixa seguinte avança 15 s');
  await page.evaluate(() => window.__ms.previoustrack());
  assert.ok(Math.abs(await t() - 20) < 1, 'faixa anterior recua 15 s');
  await page.evaluate(() => window.__ms.seekforward({}));
  assert.ok(Math.abs(await t() - 35) < 1, 'avançar do sistema: 15 s');
  await page.evaluate(() => window.__ms.seekbackward({}));
  assert.ok(Math.abs(await t() - 20) < 1, 'recuar do sistema: 15 s');
  await page.evaluate(() => window.__ms.play());
  await page.waitForFunction(() => !window.Carlosify.audio.paused);
  await page.evaluate(() => window.__ms.pause());
  await page.waitForFunction(() => window.Carlosify.audio.paused);
  await page.evaluate(() => window.__ms.play());
  await page.waitForFunction(() => !window.Carlosify.audio.paused);
  step('comandos do carro: anterior/seguinte e recuar/avançar = ±15 s, play/pausa');

  /* --- Arranque automático ao abrir e link #tocar --- */
  await page.evaluate(() => window.__ms.pause());
  await page.waitForFunction(() => Object.keys(window.Carlosify.state.progress).length > 0);
  await go('subscricoes');
  await page.click('[data-action="autostart"]');
  assert.equal((await S()).prefs.autoStart, true);
  await page.reload();
  await page.waitForFunction(() => !window.Carlosify.audio.paused && window.Carlosify.audio.currentTime > 19, null, { timeout: 8000 });
  step('«Começar a tocar ao abrir»: retoma o episódio na posição guardada');
  await page.evaluate(() => window.__ms.pause());
  await page.click('[data-action="autostart"]');
  // termina o episódio atual sem seguinte e abre o link #tocar: deve tocar o primeiro da fila
  await page.goto(BASE + '#tocar');
  await page.waitForFunction(() => !window.Carlosify.audio.paused, null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => location.hash), '#por-ouvir');
  step('link #tocar começa a reprodução');
  await page.evaluate(() => window.__ms.pause());

  // Ecrã largo
  await page.setViewportSize({ width: 1280, height: 800 });
  await go('por-ouvir');
  await shot('09-desktop');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.ok(!overflow, 'sem deslocamento horizontal');

  assert.deepEqual(errors, [], 'sem erros de JavaScript');
  console.log('\nTodos os testes de ponta a ponta passaram.');
  await browser.close();
  server.close();
}

main().catch(async (e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
