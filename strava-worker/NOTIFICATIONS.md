# Notification la veille de la course : mise en place

La veille de sa course, en fin de journée (vers 18 h à Paris, 19 h en été), le serveur envoie une notification à chaque personne qui :
- a **installé l'app** sur l'écran d'accueil (sur iPhone, les notifications ne marchent que comme ça, à partir d'iOS 16.4) ;
- a **activé le rappel**, soit avec la carte de l'Accueil, soit dans Réglages → Ma course. L'iPhone demande l'autorisation seulement à ce moment-là, au toucher du bouton **Activer** : Apple interdit de la demander toute seule à l'ouverture.

Le bouton de test du Suivi est réservé aux comptes admin.

La notification n'est envoyée qu'une fois par course. C'est gratuit : le service de notification d'Apple, de Google ou de Mozilla relaie le message, et il est chiffré de bout en bout.

## Mise en place (une fois, environ 3 minutes)

Toutes les commandes se lancent dans `strava-worker`, sauf la première.

1. **Créer les clés de notification**, depuis la racine du projet : `node scripts/vapid-keys.mjs`
   - copie la **clé publique** dans `strava-worker/wrangler.toml`, à la ligne `VAPID_PUBLIC = "…"` ;
   - garde la **clé privée** pour l'étape 3, et ne la colle dans aucun fichier.
2. **Créer les tables** : `npx wrangler d1 execute triathlon-stats --remote --file schema8.sql`
3. **Enregistrer la clé privée** : `npx wrangler secret put VAPID_PRIVATE`, puis colle la clé privée quand elle est demandée.
4. **Déployer le serveur** : `npx wrangler deploy`
5. **Pousser l'app** (Vercel).

Ne change plus les clés ensuite : les abonnements déjà enregistrés ne marcheraient plus, et chacun devrait réactiver le rappel.

## Tester sur ton iPhone

1. Ouvre l'app installée **deux fois**, pour que la nouvelle version se charge.
2. Sur l'Accueil, touche **Activer** sur la carte « Un rappel la veille de ta course », puis **Autoriser**. Tu peux aussi passer par Réglages → Ma course.
3. Dans **Suivi → Notification la veille de course**, touche **M'envoyer une notification de test**.
4. La notification de ta propre course arrive sur ton téléphone. Si tu la touches, l'app s'ouvre.

## Bon à savoir

- Le Suivi affiche qui a activé le rappel, les prochaines notifications prévues, celles déjà envoyées et le dernier passage du soir, avec l'erreur s'il y en a une.
- Si une personne désinstalle l'app ou retire l'autorisation, son abonnement est supprimé au premier envoi qui échoue.
- Le texte de la notification se trouve dans `worker.js`, fonction `pushText`. L'heure se règle dans `wrangler.toml`, à la section `[triggers]`, en heure UTC.
