// Suivi plus lisible : résumé en 4 chiffres, trois onglets (Clients, Croissance, Usage), recherche, filtres et tri des comptes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, raceConfig } from './harness.mjs';

const DAY = 864e5, NOW = Date.now();
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const users = [
  { id: 'm', name: 'Moi', email: 'moi@triient.app', owner: true, seen: NOW, created: NOW - 90 * DAY },
  { id: 'a', name: 'Hélène Dupré', email: 'helene@ex.fr', seen: NOW - DAY, created: NOW - 5 * DAY, race: 'Triathlon de Nantes', raceDate: iso(NOW + 120 * DAY), raceStart: iso(NOW - 20 * DAY), done: 12, total: 100, loc: { city: 'Nantes' } },
  { id: 'b', name: 'Lucas Martin', email: 'lucas@ex.fr', seen: NOW - 12 * DAY, created: NOW - 60 * DAY, race: 'Ironman de Nice', raceDate: iso(NOW + 40 * DAY), raceStart: iso(NOW - 100 * DAY), done: 30, total: 200, device: 'iPhone · Safari' },
  { id: 'c', name: 'Inès Leroy', email: 'ines@ex.fr', seen: NOW - 2 * DAY, created: NOW - 40 * DAY, race: 'Triathlon de Lyon', raceDate: iso(NOW + 200 * DAY), raceStart: iso(NOW + 30 * DAY), done: 0, total: 150 },
  { id: 'd', name: '', email: 'zoe@ex.fr', seen: NOW - 50 * DAY, created: NOW - 50 * DAY },
];
const app = () => loadApp({ race: raceConfig({}), today: iso(NOW), state: { ui: { acct: { token: 't', email: 'moi@triient.app', admin: true } } } });
const ids = (l) => l.map((x) => x.u.id);

test('recherche : nom, e-mail, course ou ville, sans tenir compte des accents ni des majuscules', () => {
  const { IM } = app();
  assert.deepEqual(ids(IM.admFilter(users, 'helene', 'all', 'seen', NOW)), ['a']);
  assert.deepEqual(ids(IM.admFilter(users, 'NANTES', 'all', 'seen', NOW)), ['a']);
  assert.deepEqual(ids(IM.admFilter(users, 'ironman', 'all', 'seen', NOW)), ['b']);
  assert.deepEqual(ids(IM.admFilter(users, 'zoe@', 'all', 'seen', NOW)), ['d']);
  assert.deepEqual(ids(IM.admFilter(users, 'triathlon lyon', 'all', 'seen', NOW)), ['c'], 'plusieurs mots : tous doivent être trouvés');
  assert.deepEqual(ids(IM.admFilter(users, 'personne', 'all', 'seen', NOW)), []);
});

test('filtres et tri', () => {
  const { IM } = app();
  assert.deepEqual(ids(IM.admFilter(users, '', 'act', 'seen', NOW)), ['a', 'c'], 'actifs 7 jours, sans le propriétaire');
  assert.deepEqual(ids(IM.admFilter(users, '', 'nudge', 'seen', NOW)), ['b'], 'à relancer : absent depuis 12 jours');
  assert.deepEqual(ids(IM.admFilter(users, '', 'pre', 'seen', NOW)), ['c'], 'prépa pas encore commencée');
  assert.deepEqual(ids(IM.admFilter(users, '', 'new', 'seen', NOW)), ['a']);
  assert.deepEqual(ids(IM.admFilter(users, '', 'noplan', 'seen', NOW)), ['d']);
  const ux = users.map((u, i) => ({ ...u, installed: i % 2, garmin: u.id === 'c' ? 1 : 0 }));
  assert.deepEqual(ids(IM.admFilter(ux, '', 'app', 'seen', NOW)), ['a', 'c'], 'app installée');
  assert.deepEqual(ids(IM.admFilter(ux, '', 'watch', 'seen', NOW)), ['c'], 'montre connectée');
  assert.deepEqual(ids(IM.admFilter(users, '', 'all', 'seen', NOW)), ['a', 'c', 'b', 'd'], 'ton compte n’est pas dans la liste…');
  assert.deepEqual(ids(IM.admFilter(users, 'moi', 'all', 'seen', NOW)), ['m'], '… sauf en le cherchant');
  assert.deepEqual(ids(IM.admFilter(users, '', 'all', 'race', NOW)).slice(0, 3), ['b', 'a', 'c'], 'course la plus proche d’abord');
  assert.deepEqual(ids(IM.admFilter(users, '', 'all', 'prog', NOW)).slice(0, 2), ['b', 'a'], 'meilleure progression d’abord');
  assert.deepEqual(ids(IM.admFilter(users, '', 'all', 'name', NOW)), ['a', 'c', 'b', 'd']);
  assert.equal(IM.admFilter(users, '', 'nudge', 'seen', NOW)[0].why[0], 'absent depuis 12 j');
});

test('ligne d’un compte : courte, avec course, progression ou début de prépa', () => {
  const { IM } = app();
  const a = text(IM.admUser(users[1], NOW));
  assert.match(a, /HD Hélène Dupré il y a 1 j Triathlon de Nantes · .* 12 \/ 100 · 12 %/);
  assert.doesNotMatch(a, /helene@ex\.fr/, 'l’e-mail est dans la fiche, plus dans la liste');
  assert.match(text(IM.admUser(users[3], NOW)), /Prépa dans 30 j/);
  assert.match(text(IM.admUser(users[4], NOW)), /ZE zoe@ex\.fr .*Aucun plan créé/);
  assert.match(IM.admUser(users[1], NOW), /class="adm-av l0"/);
  assert.match(IM.admUser(users[2], NOW), /class="adm-av l1"/);
  // badges : seulement quand c'est vrai
  const both = text(IM.admUser({ ...users[1], installed: 1, garmin: 1 }, NOW)), none = IM.admUser({ ...users[1], installed: 0, garmin: 0 }, NOW);
  assert.match(both, /App installée Montre connectée/);
  assert.doesNotMatch(none, /adm-bd/);
  assert.match(text(IM.admUser({ ...users[1], garmin: 1 }, NOW)), /Montre connectée/);
  assert.doesNotMatch(text(IM.admUser({ ...users[1], garmin: 1 }, NOW)), /App installée/);
});

test('page : résumé, onglets ; chaque onglet a ses blocs', () => {
  const { IM } = app();
  const D = { users, totals: { users: 4, withPlan: 3, active7: 2, active30: 3, new7: 1, new30: 1 }, pushCfg: { ready: true } };
  const E = { totals: { gate_view: 10 }, daily: {}, top: {}, acc: {}, ab: { n: {}, first: {} } };
  IM.admSet(D, E, { tab: 'clients', fl: 'all', q: '' });
  let h = IM.vAdmin(), t = text(h);
  assert.match(t, /4 Comptes 2 Actifs 7 j 1 Nouveaux 7 j 1 À relancer/);
  assert.match(h, /aria-selected="true">Clients/);
  assert.match(h, /id="adm-q"/);
  assert.match(t, /À relancer 1/);
  assert.match(t, /Tous 4 .*4 comptes/);
  assert.match(t, /Carte des clients/);
  assert.doesNotMatch(t, /Entonnoir d’inscription|Engagement/);
  IM.admSet(D, E, { tab: 'croissance' });
  t = text(IM.vAdmin());
  for (const x of ['En bref', 'Test A/B', 'Entonnoir d’inscription', 'Installation de l’app', 'Choix et recherches', 'Connexion de la montre', '30 j']) assert.ok(t.includes(x), x);
  assert.ok(t.indexOf('En bref') < t.indexOf('Test A/B') && t.indexOf('Test A/B') < t.indexOf('Entonnoir'), 'ordre : en bref, test A/B, entonnoir');
  assert.doesNotMatch(t, /Engagement|Carte des clients/);
  IM.admSet(D, E, { tab: 'usage' });
  t = text(IM.vAdmin());
  for (const x of ['Vue d’ensemble', 'Activité', 'Engagement', 'Qui sont-ils', 'Notification la veille de course']) assert.ok(t.includes(x), x);
  assert.doesNotMatch(t, /Entonnoir d’inscription|id="adm-q"/);
  // filtre « À relancer » depuis le résumé : la raison s'affiche
  IM.admSet(D, E, { tab: 'clients', fl: 'nudge' });
  t = text(IM.vAdmin());
  assert.match(t, /1 compte trouvé LM Lucas Martin .*absent depuis 12 j/);
  IM.admSet(D, E, { tab: 'clients', fl: 'all', q: 'xyz' });
  assert.match(text(IM.vAdmin()), /Aucun compte pour « xyz »/);
});

test('onglet Usage : jauges en part des comptes, colorées selon l’objectif, et priorités', () => {
  const { IM } = app();
  // 33 comptes : plan 27 (82 % ≥ 80 : bon), actifs 7 j 9 (27 % : moyen), actifs 30 j 21 (64 % : bon), app 6 (18 % < 25 : à améliorer), montre 8 (24 % : moyen)
  const U = Array.from({ length: 33 }, (_, i) => ({ id: 'u' + i, garmin: i < 8 ? 1 : 0, sent: i < 6 ? 3 : 0 }));
  const h = IM.admOverview({ users: U, totals: { users: 33, withPlan: 27, active7: 9, active30: 21, new7: 3, new30: 11, installed: 6, garmin: 8, sent: 18 } });
  const t = text(h);
  assert.match(t, /^ 33 comptes \+3 en 7 jours · \+11 en 30 jours/);
  const meter = (l) => { const i = h.indexOf('<div class="adm-mh"><span>' + l + '</span>'); return h.slice(h.lastIndexOf('<div class="adm-m s-', i), i); };
  assert.match(meter('Avec un plan'), /s-good/);
  assert.match(meter('Montre connectée'), /s-good/, '24 % pour un objectif de 20 %');
  assert.match(meter('Actifs ces 7 derniers jours'), /s-warn/);
  assert.match(meter('App installée'), /s-bad/);
  assert.match(meter('Envoient leurs séances sur la montre'), /s-good/, '6 sur 8 avec une montre : 75 %');
  assert.match(t, /Avec un plan 82 % Bon 27 sur 33 · objectif 80 %/);
  assert.match(t, /App installée 18 % À améliorer 6 sur 33 · objectif 40 %/);
  assert.match(t, /6 sur 8 avec une montre · 18 séances envoyées au total/);
  // priorités : les plus grands écarts à l'objectif d'abord
  assert.match(t, /À travailler en priorité App installée 18 % · objectif 40 % Actifs ces 7 derniers jours 27 % · objectif 40 % Ils commencent/);
  // jamais la couleur seule : chaque jauge colorée porte un mot
  for (const m of h.split('<div class="adm-m s-').slice(1)) if (!m.startsWith('none')) assert.match(m, /Bon|Moyen|À améliorer/);
  // sans données : un tiret, en gris
  assert.match(IM.admMeter('Encore là après 30 jours', null, [35, 20], 'pas encore de recul'), /adm-m s-none.*<b>–<\/b>/s);
  // tout est bon
  assert.match(text(IM.admOverview({ users: U.map((u) => ({ ...u, sent: 1 })), totals: { users: 33, withPlan: 33, active7: 20, active30: 30, new7: 0, new30: 0, installed: 20, garmin: 20, sent: 50 } })), /Tous les objectifs sont atteints/);
});
