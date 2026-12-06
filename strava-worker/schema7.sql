-- Suivi propriétaire : résumé du plan de chaque utilisateur, envoyé par son app à chaque visite (séances prévues et faites, semaine par semaine
-- et par sport, minutes, date de la dernière séance faite). Seulement des nombres : ni réglages, ni activités Garmin.
-- npx wrangler d1 execute triathlon-stats --remote --file schema7.sql
ALTER TABLE users ADD COLUMN plan_sum TEXT;
