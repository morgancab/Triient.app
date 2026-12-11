// Parcours d'inscription raccourci : « Ta course ? » dès la page d'accueil, formulaire réduit (le reste dans « Personnaliser »).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './harness.mjs';

const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const fresh = () => loadApp({ race: undefined, state: { ui: { welcomed: false } }, today: '2026-12-11' });

test('page d’accueil : le champ « Ta course » est la première question', () => {
  const { IM, view } = fresh();
  IM.gatePreview({ googleClientId: 'x.apps.googleusercontent.com' });
  assert.match(view(), /id="ld-q"/);
  assert.match(view(), /placeholder="Ta course : nom ou ville/);
  assert.match(text(view()), /Créer mon plan/);
});

test('course trouvée avec sa date : format et date résumés, le reste dans « Personnaliser »', () => {
  const { IM } = fresh();
  const d = IM.newRaceDraft();
  Object.assign(d, { name: 'Triathlon de Laval', picked: true, format: 'olympic', date: '2027-06-13', cal: { y: 2027, m: 5 } });
  const h = IM.raceFormHtml(d), t = text(h);
  assert.match(h, /class="rquick"/);
  assert.match(t, /Olympique Dimanche 13 juin 2027 Modifier/);
  assert.doesNotMatch(t, /Date de la course/);
  assert.doesNotMatch(h, /data-act="setfmt"/);
  assert.match(t, /Personnaliser Début, niveau, temps d’entraînement, montre · facultatif/);
  assert.match(h, /<details class="fold rperso" data-fold="rperso">/);   // fermé par défaut
  assert.match(t, /Ta course suffit/);
  assert.match(t, /22 semaines|semaines ·/);   // l'aperçu du plan reste visible
});

test('course pas dans la liste (ou « Modifier ») : format et date à choisir', () => {
  const { IM } = fresh();
  const d = IM.newRaceDraft();
  d.name = 'Ma course locale';
  let t = text(IM.raceFormHtml(d));
  assert.match(t, /Format/);
  assert.match(t, /Date de la course/);
  Object.assign(d, { picked: true, date: '2027-06-13', editFD: true });
  t = text(IM.raceFormHtml(d));
  assert.match(t, /Date de la course/);
});

test('changer de course (plan existant) : le formulaire complet, sans « Personnaliser »', () => {
  const { IM } = loadApp({});
  const d = IM.newRaceDraft();
  Object.assign(d, { name: 'Triathlon de Laval', picked: true, format: 'olympic', date: '2027-06-13' });
  const h = IM.raceFormHtml(d);
  assert.doesNotMatch(h, /rquick|rperso/);
  assert.match(text(h), /Ton niveau/);
});
