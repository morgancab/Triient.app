// Mon matériel (toutes disciplines) : consignes ajoutées aux séances, cibles en watts ou au cardio, séance envoyée à la montre.
// Jamais de changement de durée ni de distance ; un ancien réglage (natation seule) ne touche pas au vélo ni à la course.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, raceConfig, sessions, textOf } from './harness.mjs';

const race = raceConfig({ format: 'half', weeks: 16, date: '2027-06-27' });
const app = (gear, prof = {}) => loadApp({ race, state: gear === undefined ? {} : { ui: { prof: { gear, ...prof } } } });
const all = (IM) => sessions(IM);
const tipped = (IM, re) => all(IM).filter((s) => s.lines.some((l) => re.test(l)));
// natation : les étiquettes du matériel entrent déjà dans le déroulé (voir natation-materiel.test.mjs) ; vélo et course : déroulé identique
const key = (IM) => JSON.stringify(all(IM).map((s) => [s.id, s.min, s.m, s.wk && s.sp !== 'swim' ? s.wk.replace(/\{[RBS]:\w+\}/g, '') : '']));
const base = app().IM;

test('durées, distances et structure des séances inchangées, quel que soit le matériel', () => {
  const full = app({ v: 2, pull: true, pads: true, wetsuit: true, power: true, trainer: true, aero: true, cadence: true, treadmill: true, footpod: true, track: true, hrm: true }).IM;
  assert.equal(key(full), key(base));
  assert.equal(key(app({ v: 2 }).IM), key(base));
});

test('ancien réglage (natation seule) : vélo et course restent ceux d’origine', () => {
  const old = app({ pull: true }).IM;
  const nonSwim = (IM) => JSON.stringify(all(IM).filter((s) => s.sp !== 'swim').map((s) => [s.title, s.lines]));
  assert.equal(nonSwim(old), nonSwim(base));
  assert.match(base.tx('{b:z2}'), /% FTP/, 'sans réglage : les % de FTP restent');
});

test('capteur de puissance : cibles en % FTP et en watts, montre en puissance ; consigne sur les blocs', () => {
  const { IM } = app({ v: 2, power: true }, { ftp: 250 });
  assert.match(IM.tx('{b:z2}'), /56–75 % FTP · ≈ 140–188 W/);
  const q = all(IM).find((s) => s.sp === 'bike' && /\{b:(ft|sw|im)\}/.test(s.lines.join(' ')));
  assert.match(IM.wkText(q.wk), /- \d+m \d+-\d+%/);
  assert.doesNotMatch(IM.wkText(q.wk), /HR/);
  assert.ok(tipped(IM, /^Capteur de puissance : suis les watts/).length >= 10);
  assert.ok(!tipped(IM, /Renseigne ta FTP/).length, 'FTP connue : pas de rappel');
  assert.ok(tipped(app({ v: 2, power: true }).IM, /Renseigne ta FTP/).length, 'FTP inconnue : rappel');
});

test('sans capteur de puissance (déclaré) : effort ressenti, zone cardio avec ceinture ; montre au cardio', () => {
  const none = app({ v: 2 }).IM, hr = app({ v: 2, hrm: true }).IM;
  assert.doesNotMatch(none.tx('{b:z2}'), /FTP|W\b/);
  assert.match(none.tx('{b:z2}'), /RPE 3–4/);
  assert.match(hr.tx('{b:z2}'), /RPE 3–4 · FC zone 2/);
  const q = all(hr).find((s) => s.sp === 'bike' && /\{b:ft\}/.test(s.lines.join(' ')));
  assert.match(hr.wkText(q.wk), /Z3 HR/);
  assert.ok(tipped(hr, /^Ceinture cardiaque : sur la sortie longue/).length, 'sortie longue vélo au cardio');
  assert.ok(tipped(hr, /^Ceinture cardiaque : (footing|sortie longue) au cardio/).length, 'course au cardio');
});

test('home trainer, cadence, prolongateurs : consignes sur les bonnes séances', () => {
  const t = app({ v: 2, trainer: true, cadence: true, aero: true }).IM;
  const long = all(t).filter((s) => s.sp === 'bike' && /Sortie longue/.test(s.title));
  assert.ok(long.length && long.every((s) => s.lines.some((l) => /^Home trainer : la sortie longue se fait plutôt dehors/.test(l))));
  assert.ok(tipped(t, /^Home trainer : séance idéale en intérieur/).length);
  assert.ok(tipped(t, /^Capteur de cadence/).length >= 10);
  assert.ok(all(t).filter((s) => s.sp !== 'bike').every((s) => !s.lines.some((l) => /^(Home trainer|Capteur de cadence)/.test(l))), 'seulement à vélo');
});

test('sans prolongateurs (déclaré) : plus de « position aéro », la position basse à la place', () => {
  const n = app({ v: 2 }).IM;
  const txt = all(n).map((s) => textOf(n, s)).join(' ');
  assert.doesNotMatch(txt.replace(/aérobie/g, ''), /aéro/);
  assert.match(txt, /position basse \(mains en bas du cintre\)/);
  assert.match(all(base).map((s) => textOf(base, s)).join(' '), /position aéro/, 'sans réglage : inchangé');
});

test('tapis, piste, capteur de foulée : consignes sur les séances de qualité en course', () => {
  const r = app({ v: 2, treadmill: true, track: true, footpod: true }).IM;
  for (const re of [/^Tapis de course : pente à 1 %/, /^Piste : fais tes blocs/, /^Capteur de foulée/]) {
    const l = tipped(r, re);
    assert.ok(l.length >= 5, re + ' : ' + l.length);
    assert.ok(l.every((s) => s.sp === 'run' && /\{r:(tempo|im)\}/.test(s.lines.join(' '))));
  }
});

test('combinaison : une consigne par semaine en phase spécifique, et au rinçage d’avant course', () => {
  const w = app({ v: 2, wetsuit: true }).IM;
  const l = tipped(w, /^Combinaison/);
  assert.ok(l.some((s) => /Rinçage/.test(s.title)));
  const perWeek = {};
  l.filter((s) => !/Rinçage/.test(s.title)).forEach((s) => { perWeek[s.w] = (perWeek[s.w] || 0) + 1; });
  assert.ok(Object.keys(perWeek).length >= 3 && Object.values(perWeek).every((n) => n === 1));
});

test('la fenêtre « Mon matériel » : 4 groupes, enregistre un réglage complet (v: 2)', () => {
  const { IM, sheet, store } = loadApp({ race });
  IM.openGear();
  const h = sheet();
  assert.match(h, /Natation[\s\S]*Combinaison néoprène[\s\S]*Vélo[\s\S]*Capteur de puissance[\s\S]*Home trainer[\s\S]*Course à pied[\s\S]*Tapis de course[\s\S]*Vélo et course[\s\S]*Ceinture cardiaque/);
  assert.match(h, /Mon matériel/);
  const v = loadApp({ race, hash: '#more' });
  assert.match(v.view(), /aria-label="Mon matériel · Pull-buoy, capteur de puissance…"/);
  const p = loadApp({ race, hash: '#more', state: { ui: { prof: { gear: { v: 2, power: true, hrm: true, trainer: true } } } } });
  assert.match(p.view(), /Mon matériel · Capteur de puissance, Home trainer \+1 · personnalisé/);
  assert.equal(JSON.parse(store.get('triient:v1')).ui.prof?.gear, undefined);
});
