// Assistant « Connecter Garmin », étape 3 (clé intervals.icu) : cas propres à l'iPhone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadApp, raceConfig } from './harness.mjs';

const KEY = 'abcdefghijklmnopqrstuvwxyz0123';   // clé factice

test('sans clé : message d’erreur', () => {
  const { IM, sheet } = loadApp({ race: raceConfig({}) });
  IM.openWiz(3);
  assert.match(sheet(), /id="wz-key"/);
  IM.wzVerify();
  assert.match(sheet(), /ne ressemble pas à une clé API/);
});

test('clé posée dans le champ sans événement « input » (remplissage automatique iPhone) : elle est lue et vérifiée', () => {
  const { IM, sheet, doc } = loadApp({ race: raceConfig({}) });
  IM.openWiz(3);
  doc.getElementById('wz-key').value = ' ' + KEY.slice(0, 10) + '​' + KEY.slice(10) + ' ';   // espaces et caractère invisible collés avec
  IM.wzVerify();
  assert.doesNotMatch(sheet(), /ne ressemble pas/);
  assert.match(sheet(), /Vérification…/);
  assert.match(sheet(), new RegExp('value="' + KEY + '"'));
});

test('le champ de la clé fait au moins 16 px : Safari sur iPhone ne zoome pas dessus', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const px = +(/\.wzkey\{[^}]*font-size:(\d+)px/.exec(css) || [])[1];
  assert.ok(px >= 16, '.wzkey font-size = ' + px);
});

// Appareil resté longtemps sans servir : le compte a une version plus récente, mais les données d'ici ne correspondent plus à la
// dernière synchro (format changé entre-temps). Le plan n'est pas remplacé, mais la clé Garmin du compte est reprise.
const respond = (body) => Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve(body) });
const serverWith = (gk) => (url) => {
  if (/\/pub\/account\/data\?meta=1/.test(url)) return respond({ ok: true, v: 17, updated: 1 });
  if (/\/pub\/account\/data/.test(url)) return respond({ ok: true, v: 17, updated: 1, data: { gk } });
  return new Promise(() => {});   // le reste (synchro des activités…) ne répond pas
};
const flush = () => new Promise((r) => setTimeout(r, 20));
const oldPhone = (gk) => loadApp({ race: raceConfig({}), fetch: serverWith(gk),
  state: { sv: { url: 'https://triient.morgancabironman.workers.dev', key: 'ancienne-cle-revoquee' }, ui: { acct: { token: 't', v: 3, sig: 'ancien format' } } } });

test('désaccord avec le compte : la clé Garmin du compte remplace l’ancienne, le plan reste', async () => {
  const { store } = oldPhone('nouvelle-cle-du-pc-1234');
  await flush();
  const st = JSON.parse(store.get('triient:v1'));
  assert.equal(st.sv.key, 'nouvelle-cle-du-pc-1234');
  assert.equal(st.ui.acct.conflict, true, 'le désaccord sur le plan reste signalé');
});

test('désaccord avec le compte sans clé Garmin dans le compte : la clé d’ici est gardée', async () => {
  const { store } = oldPhone(undefined);
  await flush();
  assert.equal(JSON.parse(store.get('triient:v1')).sv.key, 'ancienne-cle-revoquee');
});
