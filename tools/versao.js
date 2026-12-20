#!/usr/bin/env node
/*
 * Número de versão do Carlosify, num só comando.
 *   node tools/versao.js             -> nova versão (AAAA-MM-DD.N) em index.html e sw.js
 *   node tools/versao.js --verificar -> confirma que todos os ficheiros têm a mesma versão (usado nos testes do GitHub)
 * A versão aparece em «Subscrições», força o navegador a ir buscar os ficheiros novos (?v=)
 * e faz o service worker guardar a versão nova.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const FILES = {
  'index.html': [/(\?v=)([\w.-]+)/g, /(CARLOSIFY_VERSION = ")([^"]+)/g],
  'sw.js': [/(const VERSION = ')([^']+)/g]
};

function found() {
  const out = [];
  for (const [f, res] of Object.entries(FILES)) {
    const txt = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const re of res) for (const m of txt.matchAll(re)) out.push([f, m[2]]);
  }
  return out;
}

const all = found();
const versions = [...new Set(all.map(x => x[1]))];
if (process.argv.includes('--verificar')) {
  if (versions.length !== 1 || all.length < 5) {
    console.error('Versões diferentes entre ficheiros: ' + all.map(x => x.join(' = ')).join(', '));
    process.exit(1);
  }
  console.log('Versão ' + versions[0] + ' igual em ' + all.length + ' sítios.');
  process.exit(0);
}

const today = new Date().toISOString().slice(0, 10);
const cur = versions.sort().pop() || '';
const n = cur.startsWith(today + '.') ? Number(cur.split('.').pop()) + 1 : 1;
const next = process.argv[2] && !process.argv[2].startsWith('-') ? process.argv[2] : today + '.' + n;
for (const [f, res] of Object.entries(FILES)) {
  const p = path.join(ROOT, f);
  let txt = fs.readFileSync(p, 'utf8');
  for (const re of res) txt = txt.replace(re, (_, a) => a + next);
  fs.writeFileSync(p, txt);
}
console.log('Versão ' + next);
