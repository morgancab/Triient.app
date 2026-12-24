// Ajuster mon entraînement : natation, vélo ou course à 0 séance par semaine, et le plan qui suit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, raceConfig, sessions, textOf } from './harness.mjs';

const base = (o = {}) => raceConfig({ format: 'half', weeks: 16, date: '2027-06-27', ...o });
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const bySport = (IM) => sessions(IM).reduce((o, s) => ((o[s.sp] = (o[s.sp] || 0) + 1), o), {});

test('un sport à 0 : aucune séance de ce sport, ni pendant la prépa ni la semaine de course', () => {
  for (const format of ['sprint', 'olympic', 'half', 'full']) {
    for (const [sp, sc] of [['swim', { swim: 0, bike: 3, run: 3, brick: 1, str: 1 }], ['bike', { swim: 2, bike: 0, run: 3, brick: 0, str: 1 }], ['run', { swim: 2, bike: 3, run: 0, brick: 0, str: 1 }]]) {
      const { IM, view } = loadApp({ race: { ...base({ format }), sc }, today: '2027-03-01' });
      const n = bySport(IM);
      assert.equal(n[sp] || 0, 0, format + ' : plus de ' + sp);
      assert.equal(n.race, 1, 'le jour de course reste');
      for (const o of ['swim', 'bike', 'run'].filter((k) => k !== sp)) assert.ok(n[o] > 20, format + ' : ' + o + ' garde ses séances');
      assert.ok(sessions(IM).every((s) => s.min >= 0 && !/NaN|undefined/.test(textOf(IM, s))), 'rien de cassé');
      assert.doesNotMatch(view(), /NaN|undefined/);
      // semaine de course : chaque jour a au moins une séance (le repos remplace une séance retirée)
      IM.PLAN[IM.PLAN.length - 1].days.forEach((d) => assert.ok(d.sessions.length >= 1));
    }
  }
});

test('sans vélo ou sans course, pas d’enchaînement, même s’il était demandé', () => {
  const { IM } = loadApp({ race: { ...base(), sc: { swim: 2, bike: 0, run: 3, brick: 1, str: 1 } } });
  assert.equal(bySport(IM).brick || 0, 0);
  assert.equal(IM.NSESS, 6, 'le total ne compte pas l’enchaînement retiré');
});

test('écran : descendre à 0, la carte reste avec son compteur et un rappel de la course ; il reste toujours un sport', () => {
  const { IM, sheet } = loadApp({ race: base({ sessions: 8 }) });
  IM.openVt();
  const D = IM.vtDraft();
  while (D.sc.swim > 0) IM.vtSc('swim', -1);   // comme le bouton « − »
  assert.equal(D.sc.swim, 0);
  assert.equal(IM.vtScSet('swim', -1), false, 'pas en dessous de 0');
  // rendu : la carte Natation à 0 garde son « + » et explique
  const h = text(sheet());
  assert.match(h, /Natation Laisser par défaut Séances par semaine − 0 \+ Pas de natation/);
  assert.match(h, /Pas de natation dans ton plan\. Ta course compte pourtant 1,9 km de nage/);
  // vélo à 0 : l'enchaînement part avec lui
  while (D.sc.bike > 0) IM.vtSc('bike', -1);
  assert.match(text(sheet()), /Enchaînement vélo-course demande du vélo et de la course − 0 \+/);
  assert.equal(D.sc.brick, 0);
  assert.equal(IM.vtCanInc('brick'), false, 'enchaînement impossible sans vélo');
  // la course seule reste : sa dernière séance ne peut pas partir
  while (IM.vtCanDec('run')) IM.vtScSet('run', -1);
  assert.equal(D.sc.run, 1, 'au moins une séance de natation, vélo ou course');
  // appliquer : le plan recalculé n'a que de la course (et du renfo)
  IM.vtApply();
  const st = JSON.parse(IM.state && JSON.stringify(IM.state));
  assert.deepEqual([st.race.sc.swim, st.race.sc.bike, st.race.sc.run, st.race.sc.brick], [0, 0, 1, 0]);
  const b = loadApp({ race: st.race });
  const n = bySport(b.IM);
  assert.equal((n.swim || 0) + (n.bike || 0) + (n.brick || 0), 0);
  assert.ok(n.run >= 15);
});

test('heures réglées puis sport mis à 0 : le réglage d’heures de ce sport est oublié', () => {
  const { IM } = loadApp({ race: { ...base(), vt: { swim: [60, 120] } } });
  IM.openVt();
  const D = IM.vtDraft();
  while (D.sc.swim > 0) IM.vtScSet('swim', -1);
  assert.equal(D.vt.swim, null);
});
