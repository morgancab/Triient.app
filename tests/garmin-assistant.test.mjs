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
