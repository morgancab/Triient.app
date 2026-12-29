// Ma semaine type : choisir le jour de chaque séance (une ligne par séance, ses 7 jours), à partir de cette semaine ou de la suivante.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, raceConfig, sessions } from './harness.mjs';

const race = () => raceConfig({ format: 'half', weeks: 16, date: '2027-06-27' });   // plan du 8 mars au 27 juin 2027
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const dayOf = (IM, w, sp) => IM.PLAN[w - 1].days.findIndex((d) => d.sessions.some((s) => s.sp === sp));
const longRunDay = (IM, w) => IM.PLAN[w - 1].days.findIndex((d) => d.sessions.some((s) => s.id === w + '.6.run'));
const applied = (IM) => JSON.parse(JSON.stringify(IM.state)).race;
const J = (x) => JSON.parse(JSON.stringify(x));   // objets venus de l'app (autre contexte)

test('écran : aperçu de la semaine, une ligne par séance avec ses 7 jours, séances clés en haut', () => {
  const { IM, sheet } = loadApp({ race: race(), today: '2027-03-17' });
  IM.openWd();
  const h = sheet(), t = text(h);
  assert.match(t, /Lun Mar Mer Jeu Ven Sam Dim Repos le lundi/, 'aperçu en 7 colonnes');
  assert.match(t, /Repos le lundi/);
  const names = J(IM.wdTplList().filter((x) => !x.hide).map((x) => x.l));
  assert.deepEqual(names.slice(0, 4), ['Sortie longue', 'Vélo long', 'Course de qualité', 'Vélo de qualité'], 'séances clés d’abord');
  assert.ok(!names.includes('Enchaînement'), 'l’enchaînement n’a pas de ligne : il suit le vélo long');
  assert.match(t, /Vélo long suivi de l’enchaînement/);
  assert.ok(names.includes('Natation 1') && names.includes('Natation 2'), 'doublons numérotés');
  assert.match(h, /data-act="wdset" data-k="6\.run" data-v="6"/);
  assert.match(h, /aria-label="Jour : Sortie longue"/);
  assert.equal((h.match(/role="radio" aria-checked="true"/g) || []).length, names.length, 'un jour choisi par séance');
  assert.match(t, /Cette semaine La semaine prochaine/);
  assert.doesNotMatch(t, /Revenir à la semaine d’origine/, 'rien à remettre');
});

test('un toucher : la sortie longue passe au samedi, le reste ne bouge pas ; appliquée dès la semaine en cours', () => {
  const a = loadApp({ race: race(), today: '2027-03-17' });           // semaine 2
  const ids0 = J(sessions(a.IM).map((s) => s.id).sort());
  a.IM.openWd();
  a.IM.wdSet('6.run', 5);
  let t = text(a.sheet());
  assert.match(t, /Sortie longue .*au lieu du dimanche/);
  assert.match(t, /Repos le lundi et dimanche/, 'le dimanche vidé devient un jour de repos');
  assert.match(t, /Ton vélo long et ta sortie longue tombent le même jour/);
  a.IM.wdSet('5.bike', 6);                                            // et le vélo long le dimanche
  t = text(a.sheet());
  assert.match(t, /Repos le lundi/);
  assert.doesNotMatch(t, /tombent le même jour/);
  a.IM.wdApply();
  const r = applied(a.IM);
  assert.deepEqual(r.wd, [{ f: 2, d: [0, 1, 2, 3, 4, 5, 6], m: { '5.bike': 6, '5.brick': 6, '6.run': 5 } }]);
  const b = loadApp({ race: r, today: '2027-03-17' });
  assert.equal(longRunDay(b.IM, 1), 6, 'semaine passée : inchangée');
  assert.equal(longRunDay(b.IM, 2), 5, 'sortie longue le samedi');
  assert.equal(longRunDay(b.IM, 15), 5);
  assert.equal(dayOf(b.IM, 16, 'race'), 6, 'la semaine de course ne bouge pas');
  assert.ok(b.IM.PLAN[2].days[6].sessions.some((s) => s.id === '3.5.brick'), 'l’enchaînement suit le vélo long au dimanche');
  assert.deepEqual(J(sessions(b.IM).map((s) => s.id).sort()), ids0, 'mêmes séances, mêmes identifiants');
  assert.equal(b.IM.PLAN[2].days[5].date.getDay(), 6, 'samedi');
});

test('une séance cochée reste cochée sur son nouveau jour ; les anciens réglages (jours échangés) sont repris', () => {
  const r = { ...race(), wd: [{ f: 1, d: [0, 1, 2, 3, 4, 6, 5] }] };   // ancien format : samedi ⇄ dimanche
  const { IM, view, sheet } = loadApp({ race: r, today: '2027-03-17', state: { done: { '1.6.run': { t: 1 } } } });
  assert.ok(IM.PLAN[0].days[5].sessions.some((s) => s.id === '1.6.run'));
  assert.equal(IM.stats().t.d, 1, 'toujours comptée comme faite');
  assert.doesNotMatch(view(), /NaN|undefined/);
  IM.openWd();
  assert.equal(J(IM.wdDraft().P)['6.run'], 5, 'l’écran part du réglage en cours');
  assert.equal(J(IM.wdDraft().P)['5.bike'], 6);
  assert.match(sheet(), /Revenir à la semaine d’origine/);
});

test('« la semaine prochaine », retour à la semaine d’origine, réglages successifs', () => {
  const a = loadApp({ race: race(), today: '2027-03-17' });
  a.IM.openWd(); a.IM.wdSet('6.run', 5); a.IM.wdFrom('next'); a.IM.wdApply();
  let r = applied(a.IM);
  assert.deepEqual(r.wd, [{ f: 3, d: [0, 1, 2, 3, 4, 5, 6], m: { '6.run': 5 } }]);
  // un mois plus tard : retour à la semaine d'origine → les semaines 3 à 5 gardent leur réglage, le reste revient
  const b = loadApp({ race: r, today: '2027-04-14' });                // semaine 6
  b.IM.openWd(); b.IM.wdReset(); b.IM.wdApply();
  r = applied(b.IM);
  assert.deepEqual(r.wd, [{ f: 3, d: [0, 1, 2, 3, 4, 5, 6], m: { '6.run': 5 } }, { f: 6, d: [0, 1, 2, 3, 4, 5, 6] }]);
  const c = loadApp({ race: r, today: '2027-04-14' });
  assert.deepEqual([longRunDay(c.IM, 2), longRunDay(c.IM, 4), longRunDay(c.IM, 6), longRunDay(c.IM, 10)], [6, 5, 6, 6]);
  // avant le début du plan, tout revient à l'origine : plus de réglage du tout
  const d = loadApp({ race: { ...race(), wd: [{ f: 1, d: [0, 1, 2, 3, 4, 5, 6], m: { '6.run': 5 } }] }, today: '2027-01-10' });
  d.IM.openWd(); d.IM.wdSet('6.run', 6); d.IM.wdApply();
  assert.equal(applied(d.IM).wd, undefined);
});

test('accès : Plus → Mon entraînement et la page Semaine', () => {
  const a = loadApp({ race: race(), today: '2027-03-17', hash: '#more' });
  assert.match(text(a.view()), /Mon entraînement Séances & heures Semaine type Vacances & blessures Mes courses/);
  assert.match(a.view(), /aria-label="Ma semaine type · Quel jour, quelle séance"/);
  const b = loadApp({ race: { ...race(), wd: [{ f: 1, d: [0, 1, 2, 3, 4, 5, 6], m: { '6.run': 5, '5.bike': 6, '4.swim': 0 } }] }, today: '2027-03-17', hash: '#week' });
  assert.match(text(b.view()), /Changer les jours de mes séances Repos le vendredi · vélo long le dimanche · sortie longue le samedi/);
});

test('déplacer une séance sur le jour de repos : elle le remplace ; un jour vidé devient libre', () => {
  const r = { ...race(), wd: [{ f: 1, d: [0, 1, 2, 3, 4, 5, 6], m: { '6.run': 0, '4.swim': 2 } }] };
  const { IM, view } = loadApp({ race: r, today: '2027-03-17' });
  const day = (w, di) => IM.PLAN[w - 1].days[di].sessions;
  assert.deepEqual(J(day(3, 0).map((s) => s.id)), ['3.6.run'], 'lundi : la sortie longue, plus de repos');
  assert.equal(day(3, 6)[0].sp, 'rest', 'dimanche vidé : repos');
  assert.equal(day(3, 6)[0].fr, 1, 'repos libre (peut recevoir une séance déplacée)');
  assert.deepEqual(J(day(3, 2).map((s) => s.sp)), ['bike', 'swim'], 'les séances du jour d’abord');
  assert.doesNotMatch(view(), /NaN|undefined/);
  // un réglage qui remet une séance à son jour est ignoré ; une clé invalide aussi
  const c = loadApp({ race: { ...race(), wd: [{ f: 1, d: [0, 1, 2, 3, 4, 5, 6], m: { '6.run': 6, 'x.run': 2, '1.str': 9 } }] }, today: '2027-03-17' });
  assert.equal(c.IM.PLAN[2].days[6].sessions[0].id, '3.6.run');
  assert.equal(c.IM.PLAN[2].days[1].sessions.length, 2);
});

test('conseils de charge', () => {
  const { IM } = loadApp({ race: race(), today: '2027-03-17' });
  const tips = (m) => J(IM.wdTips([0, 1, 2, 3, 4, 5, 6], m)).join(' ');
  assert.equal(tips({}), '', 'semaine d’origine : pas d’alerte');
  assert.match(tips({ '6.run': 5 }), /vélo long et ta sortie longue tombent le même jour/);
  assert.match(tips({ '3.run': 5 }), /Ta course de qualité et ta sortie longue se suivent/);
  assert.match(tips({ '6.run': 3 }), /ne se suivent plus/);
  assert.match(tips({ '4.swim': 1 }), /Deux séances de natation le mardi/);
  assert.match(tips({ '2.bike': 1, '4.swim': 1 }), /Trois séances ou plus le mardi/);
  assert.match(tips({ '1.swim': 0 }), /Plus aucun jour de repos/);
});
