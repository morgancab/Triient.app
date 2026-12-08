-- Notification la veille de la course (app installée, avec l'accord de la personne).
-- npx wrangler d1 execute triathlon-stats --remote --file schema8.sql

-- Abonnements : un par appareil où la personne a activé le rappel.
CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS push_subs_user ON push_subs (user_id);

-- Notifications envoyées : une par personne et par course (kind = eve:AAAA-MM-JJ), pour ne jamais l'envoyer deux fois.
CREATE TABLE IF NOT EXISTS push_log (user_id TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, kind));
