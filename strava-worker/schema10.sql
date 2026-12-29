-- Journal des actions de chaque compte (Suivi propriétaire → fiche du client → Historique) : séance cochée, activité Garmin associée,
-- réglages modifiés, absences, courses ajoutées… Envoyé par l'app seulement si les statistiques d'usage sont activées.
-- 500 lignes et un an au plus par compte ; effacé avec le compte, inclus dans l'export des données.
--   npx wrangler d1 execute triathlon-stats --remote --file schema10.sql
CREATE TABLE IF NOT EXISTS ulog (user_id TEXT NOT NULL, t INTEGER NOT NULL, k TEXT NOT NULL, d TEXT);
CREATE INDEX IF NOT EXISTS ulog_user_t ON ulog (user_id, t);
