// Ma semaine type : choisir quel jour tombe chaque séance (échange de deux jours), à partir de cette semaine ou de la suivante.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, raceConfig, sessions } from './harness.mjs';

const race = () => raceConfig({ format: 'half', weeks: 16, date: '2027-06-27' });   // plan du 8 mars au 27 juin 2027
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const dayOf = (IM, w, sp) => IM.PLAN[w - 1].days.findIndex((d) => d.sessions.some((s) => s.sp === sp));
const longRunDay = (IM, w) => IM.PLAN[w - 1].days.findIndex((d) => d.sessions.some((s) => s.id === w + '.6.run'));
const restDayOf = (IM, w) => IM.PLAN[w - 1].days.findIndex((d) => d.sessions.some((s) => s.id === w + '.0.rest'));
const applied = (IM) => JSON.parse(JSON.stringify(IM.state)).race;
const J = (x) => JSON.parse(JSON.stringify(x));   // objets venus de l'app (autre contexte)

test('échanger deux jours : à partir de la semaine en cours, sauf la semaine de course ; les séances gardent leur identifiant', () => {
  const a = loadApp({ race: race(), today: '2027-03-17' });           // semaine 2
  const ids0 = sessions(a.IM).map((s) => s.id).sort();
  a.IM.openWd();
  a.IM.wdTap(0); a.IM.wdTap(4);                                       // repos du lundi ⇄ vendredi
  a.IM.wdTap(5); a.IM.wdTap(6);                                       // samedi ⇄ dimanche : sortie longue le samedi
  a.IM.wdApply();
  const r = applied(a.IM);
  assert.deepEqual(r.wd, [{ f: 2, d: [4, 1, 2, 3, 0, 6, 5] }]);
  const b = loadApp({ race: r, today: '2027-03-17' });
  assert.equal(restDayOf(b.IM, 1), 0, 'semaine passée : inchangée');
  assert.equal(restDayOf(b.IM, 2), 4, 'repos le vendredi');
  assert.equal(longRunDay(b.IM, 2), 5, 'sortie longue le samedi');
  assert.equal(longRunDay(b.IM, 15), 5);
  assert.equal(dayOf(b.IM, 16, 'race'), 6, 'la semaine de course ne bouge pas');
  assert.deepEqual(J(sessions(b.IM).map((s) => s.id).sort()), J(ids0), 'mêmes séances, mêmes identifiants');
  // les dates suivent le jour
  const s = b.IM.PLAN[2].days[5].sessions.find((x) => x.sp === 'run');
  assert.equal(s.id, '3.6.run');
  assert.equal(b.IM.PLAN[2].days[5].date.getDay(), 6, 'samedi');
});

test('une séance cochée reste cochée sur son nouveau jour', () => {
  const r = { ...race(), wd: [{ f: 1, d: [0, 1, 2, 3, 4, 6, 5] }] };
  const { IM, view } = loadApp({ race: r, today: '2027-03-17', state: { done: { '1.6.run': { t: 1 } } } });
  const day = IM.PLAN[0].days.find((d) => d.sessions.some((s) => s.id === '1.6.run'));
  assert.equal(day.name, 'Samedi');
  assert.ok(IM.PLAN[0].days[5].sessions.some((s) => s.id === '1.6.run'));
  assert.equal(IM.stats().t.d, 1, 'toujours comptée comme faite');
  assert.doesNotMatch(view(), /NaN|undefined/);
});

test('« la semaine prochaine », retour à l’ordre d’origine, réglages successifs', () => {
  const a = loadApp({ race: race(), today: '2027-03-17' });
  a.IM.openWd(); a.IM.wdTap(5); a.IM.wdTap(6); a.IM.wdFrom('next'); a.IM.wdApply();
  let r = applied(a.IM);
  assert.deepEqual(r.wd, [{ f: 3, d: [0, 1, 2, 3, 4, 6, 5] }]);
  // un mois plus tard : on revient à l'ordre d'origine → les semaines 3 à 6 gardent leur ordre, le reste revient
  const b = loadApp({ race: r, today: '2027-04-14' });                // semaine 6
  b.IM.openWd();
  assert.deepEqual(J(b.IM.wdDraft().d), [0, 1, 2, 3, 4, 6, 5], 'l’écran part de l’ordre en cours');
  b.IM.wdTap(5); b.IM.wdTap(6); b.IM.wdApply();
  r = applied(b.IM);
  assert.deepEqual(r.wd, [{ f: 3, d: [0, 1, 2, 3, 4, 6, 5] }, { f: 6, d: [0, 1, 2, 3, 4, 5, 6] }]);
  const c = loadApp({ race: r, today: '2027-04-14' });
  assert.deepEqual([longRunDay(c.IM, 2), longRunDay(c.IM, 4), longRunDay(c.IM, 6), longRunDay(c.IM, 10)], [6, 5, 6, 6]);
  // avant le début du plan, tout revient à l'origine : plus de réglage du tout
  const d = loadApp({ race: { ...race(), wd: [{ f: 1, d: [0, 1, 2, 3, 4, 6, 5] }] }, today: '2027-01-10' });
  d.IM.openWd(); d.IM.wdTap(5); d.IM.wdTap(6); d.IM.wdApply();
  assert.equal(applied(d.IM).wd, undefined);
});

test('écran : un jour par ligne, conseils quand deux grosses séances se suivent', () => {
  const { IM, sheet } = loadApp({ race: race(), today: '2027-03-17' });
  IM.openWd();
  let h = text(sheet());
  assert.match(h, /Lundi Repos Mardi Natation Renfo Mercredi Vélo Jeudi Course Vendredi Natation Samedi Vélo long Enchaînement Dimanche Sortie longue/);
  assert.match(h, /Touche deux jours pour les échanger, ou une séance pour la déplacer seule/);
  IM.wdTap(3);
  assert.match(text(sheet()), /Touche le jour avec lequel échanger le jeudi/);
  IM.wdTap(5);                                                        // course de qualité le samedi, la veille de la sortie longue
  h = text(sheet());
  assert.match(h, /Samedi Course Dimanche Sortie longue/);
  assert.match(h, /Ta course de qualité et ta sortie longue se suivent/);
  assert.match(h, /Ton vélo long et ta sortie longue ne se suivent plus/);
  assert.match(h, /Cette semaine La semaine prochaine/);
  assert.deepEqual(J(IM.wdTips([0, 1, 2, 3, 4, 5, 6])), [], 'ordre d’origine : pas d’alerte');
});

test('accès : Plus → Mon entraînement et la page Semaine', () => {
  const a = loadApp({ race: race(), today: '2027-03-17', hash: '#more' });
  assert.match(text(a.view()), /Ma semaine type Choisis le jour de chaque séance/);
  const b = loadApp({ race: { ...race(), wd: [{ f: 1, d: [4, 1, 2, 3, 0, 6, 5] }] }, today: '2027-03-17', hash: '#week' });
  assert.match(text(b.view()), /Changer les jours de mes séances Repos le vendredi · vélo long le dimanche · sortie longue le samedi/);
});

test('déplacer une seule séance : le renfo du mardi passe au vendredi, le reste du mardi ne bouge pas', () => {
  const a = loadApp({ race: race(), today: '2027-03-17' });
  const ids0 = J(sessions(a.IM).map((s) => s.id).sort());
  a.IM.openWd();
  a.IM.wdSess('1.str');
  assert.match(text(a.sheet()), /Touche le jour où mettre « Renfo »/);
  a.IM.wdTap(4);
  assert.match(text(a.sheet()), /Mardi Natation Mercredi Vélo Jeudi Course Vendredi Natation Renfo Samedi/);
  a.IM.wdApply();
  const r = applied(a.IM);
  assert.deepEqual(r.wd, [{ f: 2, d: [0, 1, 2, 3, 4, 5, 6], m: { '1.str': 4 } }]);
  const b = loadApp({ race: r, today: '2027-03-17' });
  const sp = (w, di) => b.IM.PLAN[w - 1].days[di].sessions.map((s) => s.id).join(',');
  assert.equal(sp(3, 1), '3.1.swim', 'mardi : la natation reste');
  assert.equal(sp(3, 4), '3.4.swim,3.1.str', 'vendredi : natation + renfo (identifiant d’origine)');
  assert.equal(sp(1, 1), '1.1.swim,1.1.str', 'semaine passée inchangée');
  assert.deepEqual(J(sessions(b.IM).map((s) => s.id).sort()), ids0);
  assert.match(text(b.view()), /./);
});

test('déplacer une séance sur le jour de repos : elle le remplace ; un jour vidé devient libre', () => {
  const r = { ...race(), wd: [{ f: 1, d: [0, 1, 2, 3, 4, 5, 6], m: { '6.run': 0, '4.swim': 2 } }] };
  const { IM, view } = loadApp({ race: r, today: '2027-03-17' });
  const day = (w, di) => IM.PLAN[w - 1].days[di].sessions;
  assert.deepEqual(J(day(3, 0).map((s) => s.id)), ['3.6.run'], 'lundi : la sortie longue, plus de repos');
  assert.equal(day(3, 6)[0].sp, 'rest', 'dimanche vidé : repos');
  assert.equal(day(3, 6)[0].fr, 1, 'repos libre (peut recevoir une séance déplacée)');
  assert.deepEqual(J(day(3, 2).map((s) => s.sp)), ['bike', 'swim']);
  assert.doesNotMatch(view(), /NaN|undefined/);
  // un réglage qui remet une séance à son jour est ignoré ; une clé invalide aussi
  const c = loadApp({ race: { ...race(), wd: [{ f: 1, d: [0, 1, 2, 3, 4, 5, 6], m: { '6.run': 6, 'x.run': 2, '1.str': 9 } }] }, today: '2027-03-17' });
  assert.equal(c.IM.PLAN[2].days[6].sessions[0].id, '3.6.run');
  assert.equal(c.IM.PLAN[2].days[1].sessions.length, 2);
});

test('échanger deux jours emporte aussi les séances déplacées seules ; conseils de charge', () => {
  const { IM, sheet } = loadApp({ race: race(), today: '2027-03-17' });
  IM.openWd();
  IM.wdSess('1.str'); IM.wdTap(4);                 // renfo → vendredi
  IM.wdTap(4); IM.wdTap(0);                        // vendredi ⇄ lundi
  const D = J(IM.wdDraft());
  assert.deepEqual([D.d, D.m], [[4, 1, 2, 3, 0, 5, 6], { '1.str': 0 }], 'le renfo suit le vendredi vers le lundi');
  assert.match(text(sheet()), /Lundi Natation Renfo .*Vendredi Repos/);
  // remettre la séance à son jour d'origine efface le déplacement
  IM.wdSess('1.str'); IM.wdTap(1);
  assert.deepEqual(J(IM.wdDraft().m), {});
  // conseils
  const tips = (m) => J(IM.wdTips([0, 1, 2, 3, 4, 5, 6], m)).join(' ');
  assert.match(tips({ '6.run': 5 }), /vélo long et ta sortie longue tombent le même jour/);
  assert.match(tips({ '4.swim': 1 }), /Deux séances de natation le mardi/);
  assert.match(tips({ '2.bike': 1, '4.swim': 1 }), /Trois séances ou plus le mardi/);
  assert.match(tips({ '1.swim': 0 }), /Plus aucun jour de repos/);
});
