-- Suivi propriétaire : ville approximative de chaque client, pour la carte du Suivi.
-- Déduite par Cloudflare de la connexion (request.cf : ville, région, pays, coordonnées de la ville) ; l'adresse IP n'est jamais gardée.
-- Enregistrée seulement si la personne garde les statistiques d'usage activées. Coordonnées arrondies à 0,1° (environ 10 km).
-- npx wrangler d1 execute triathlon-stats --remote --file schema9.sql
ALTER TABLE users ADD COLUMN loc TEXT;
