// Instagram → Safari avec son plan (lien ?plan=…), et grand écran d'installation juste après la création du plan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, raceConfig } from './harness.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const INSTA = IPHONE + ' Instagram 350.0.0.0';
const ANDROID_INSTA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0 Mobile Safari/537.36 Instagram 350.0.0.0';
const plan = { sessions: 7, id: 'c1', name: 'Triathlon de Laval', city: 'Laval', date: '2027-06-13', format: 'olympic', swimM: 1500, bikeM: 40000, runM: 10000, bikeUp: null, runUp: null, start: '2027-01-11', weeks: 22, level: 1, peak: 7 };
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

test('le plan tient dans le lien, et seuls des champs de course vérifiés en ressortent', () => {
  const { IM } = loadApp({ race: raceConfig({}) });
  const t = IM.planPack(plan), back = IM.planUnpack(t);
  assert.match(t, /^[A-Za-z0-9_-]+$/);
  for (const k of ['name', 'date', 'format', 'start', 'weeks', 'sessions', 'swimM', 'level']) assert.equal(back[k], plan[k]);
  assert.equal(back.bikeUp, undefined);
  // accents et apostrophes
  assert.equal(IM.planUnpack(IM.planPack({ ...plan, name: 'Triathlon de l’Omois — été' })).name, 'Triathlon de l’Omois — été');
  // valeurs refusées
  for (const bad of [{ format: 'marathon' }, { date: '13/06/2027' }, { weeks: 0 }, { start: '2027-07-01' }, { swimM: -5 }]) assert.equal(IM.planUnpack(IM.planPack({ ...plan, ...bad })), null, JSON.stringify(bad));
  assert.equal(IM.planUnpack('pas-du-base64!'), null);
  // les champs inconnus ne passent pas
  const sneaky = Buffer.from(JSON.stringify({ ...plan, acct: { token: 'x' }, done: { a: 1 } })).toString('base64url');
  const s = IM.planUnpack(sneaky);
  assert.equal(s.acct, undefined);
  assert.equal(s.done, undefined);
});

test('dans Instagram (iPhone) : « Ouvre ton plan dans Safari », lien de son plan, pas de bouton Google', () => {
  const { IM, view } = loadApp({ race: raceConfig({}), ua: INSTA });
  IM.loginPreview({ googleClientId: 'x' }, plan);
  const h = text(view());
  assert.match(h, /Ouvre ton plan dans Safari/);
  assert.match(h, /Ton plan te suit/);
  assert.match(h, /Ouvrir dans le navigateur externe/);
  assert.match(h, /Copier le lien de mon plan/);
  assert.match(h, /Continuer dans Instagram/);
  assert.doesNotMatch(view(), /id="g-btn"/);
  const link = IM.planHandoffLink();
  assert.match(link, /^https:\/\/triient\.vercel\.app\/\?plan=/);
  assert.equal(IM.planUnpack(link.split('plan=')[1]).name, 'Triathlon de Laval');
});

test('dans Instagram (Android) : bouton « Ouvrir dans Chrome »', () => {
  const { IM, view } = loadApp({ race: raceConfig({}), ua: ANDROID_INSTA });
  IM.loginPreview({ googleClientId: 'x' }, plan);
  assert.match(text(view()), /Ouvre ton plan dans Chrome/);
  assert.match(view(), /data-act="inappopen"/);
});

test('dans Safari : l’écran habituel, avec le bouton Google', () => {
  const { IM, view } = loadApp({ race: raceConfig({}), ua: IPHONE });
  IM.loginPreview({ googleClientId: 'x' }, plan);
  assert.match(view(), /id="g-btn"/);
  assert.doesNotMatch(text(view()), /Ouvre ton plan dans/);
});

test('arrivée par le lien : le plan devient le plan en attente ; ignoré si l’appareil a déjà un plan', () => {
  const probe = loadApp({ race: raceConfig({}) });
  const t = probe.IM.planPack(plan);
  const fresh = loadApp({ race: undefined, state: { ui: {} }, ua: IPHONE, search: '&plan=' + t });
  assert.equal(fresh.IM.state.ui.pendingRace.name, 'Triathlon de Laval');
  assert.equal(fresh.IM.state.ui.guest, 1);
  assert.equal(fresh.IM.PLAN.length, 22);   // le plan de cette course est calculé pour l'aperçu
  const mine = loadApp({ race: raceConfig({}), search: '&plan=' + t });
  assert.equal(mine.IM.state.ui.pendingRace, undefined);
  const logged = loadApp({ race: undefined, state: { ui: { acct: { token: 't', email: 'a@b.c' } } }, search: '&plan=' + t });
  assert.equal(logged.IM.state.ui.pendingRace, undefined);
});

test('après la création du plan (iPhone, Safari) : grand écran d’installation, puis la présentation sans la carte', () => {
  const { IM, sheet } = loadApp({ race: raceConfig({}), ua: IPHONE });
  IM.firstRun();
  const h = text(sheet());
  assert.match(h, /Installe Triient sur ton téléphone/);
  assert.match(h, /Touche Partager/);
  assert.match(h, /Sur l’écran d’accueil/);
  assert.match(h, /C’est fait/);
  assert.equal(IM.state.ui.instStep, 1);
  IM.firstRun();   // une seule fois : ensuite, la présentation
  assert.match(text(sheet()), /C’est parti/);
  assert.doesNotMatch(text(sheet()), /Installe Triient sur ton téléphone/);
});

test('app déjà installée, ou dans Instagram : pas de grand écran d’installation', () => {
  for (const o of [{ ua: IPHONE, nav: { standalone: true } }, { ua: INSTA }]) {
    const { IM, sheet } = loadApp({ race: raceConfig({}), ...o });
    IM.firstRun();
    assert.doesNotMatch(text(sheet()), /Installe Triient sur ton téléphone/);
    assert.equal(IM.state.ui.instStep, undefined);
  }
});
