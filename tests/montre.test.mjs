// « Connecter ma montre » : toutes les marques reliées par intervals.icu, choix de la marque (assistant ou création du plan),
// envoi des séances sur la montre réservé à Garmin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, raceConfig } from './harness.mjs';

const race = raceConfig({});
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const app = (watch) => loadApp({ race, state: { ui: watch ? { race: { watch } } : {} } });

test('marque inconnue : l’assistant demande d’abord la montre', () => {
  const { IM, sheet } = app();
  IM.openWiz(1);
  const h = text(sheet());
  assert.match(h, /Quelle est ta montre \?/);
  for (const b of ['Garmin', 'Coros', 'Suunto', 'Polar', 'Wahoo', 'Apple Watch', 'Autre montre']) assert.match(h, new RegExp(b));
  assert.doesNotMatch(h, /Pas de montre Pas/);
});

test('Coros : textes adaptés, et l’envoi des séances sur la montre est annoncé comme réservé à Garmin', () => {
  const { IM, sheet } = app('coros');
  IM.openWiz(1);
  assert.match(text(sheet()), /Coros n’ouvre pas ses données aux petites applications/);
  IM.wzState().step = 2; IM.renderWiz();
  const h = text(sheet());
  assert.match(h, /section Coros , puis touche Connect/);
  assert.match(h, /synchronisée avec l’app COROS/);
  assert.match(h, /ne marche pour l’instant qu’avec Garmin/);
  assert.doesNotMatch(h, /Upload planned workouts/);
  assert.equal(IM.watchPush(), false);
});

test('Garmin : réglages Garmin et envoi des séances ; Apple Watch : HealthFit', () => {
  const g = app('garmin');
  g.IM.openWiz(2);
  assert.match(text(g.sheet()), /Upload planned workouts/);
  assert.equal(g.IM.watchPush(), true);
  const a = app('apple');
  a.IM.openWiz(2);
  const h = text(a.sheet());
  assert.match(h, /Relie ton Apple Watch à intervals\.icu/);
  assert.match(h, /HealthFit/);
  assert.doesNotMatch(a.sheet(), /intervals\.icu\/settings/);
});

test('comptes déjà reliés sans marque connue (tous Garmin jusqu’ici) : l’envoi reste proposé', () => {
  const { IM } = app();
  assert.equal(IM.watchPush(), true);
});

test('création du plan : la question « Ta montre » est posée (facultative)', () => {
  const { IM } = loadApp({ race: undefined, state: { ui: { welcomed: false } } });
  const d = IM.newRaceDraft();
  let h = text(IM.raceFormHtml(d));
  assert.match(h, /Ta montre · facultatif/);
  assert.match(h, /Pas de montre/);
  d.watch = 'suunto';
  h = text(IM.raceFormHtml(d));
  assert.match(h, /relie-la en 3 étapes/);
  assert.match(IM.raceFormHtml(d), /data-act="setwatch" data-v="suunto" aria-pressed="true"/);
});

test('présentation : « Connecter ma Polar » si la marque est connue, rien si pas de montre', () => {
  const p = app('polar');
  p.IM.openWelcome();
  assert.match(text(p.sheet()), /Connecter ma Polar/);
  const n = app('none');
  n.IM.openWelcome();
  assert.doesNotMatch(text(n.sheet()), /Connecter ma|J’ai une montre/);
});

test('plus aucun bouton « Connecter Garmin » dans l’app', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /Connecter Garmin|Connecte Garmin|J’ai une montre Garmin/);
});
