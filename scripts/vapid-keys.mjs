// Crée la paire de clés VAPID des notifications (une seule fois). Rien n'est envoyé nulle part : les clés s'affichent ici.
//   node scripts/vapid-keys.mjs
// Clé publique → strava-worker/wrangler.toml (VAPID_PUBLIC). Clé privée → npx wrangler secret put VAPID_PRIVATE (ne la mets dans aucun fichier).
// Attention : changer de clés plus tard rend inutilisables les abonnements déjà enregistrés (chacun devra réactiver le rappel).
const { webcrypto: c } = await import('node:crypto');
const k = await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const pub = Buffer.from(await c.subtle.exportKey('raw', k.publicKey)).toString('base64url');
const d = (await c.subtle.exportKey('jwk', k.privateKey)).d;
console.log('\nClé publique (à coller dans strava-worker/wrangler.toml) :\nVAPID_PUBLIC = "' + pub + '"\n');
console.log('Clé privée (à coller quand « npx wrangler secret put VAPID_PRIVATE » la demande, et nulle part ailleurs) :\n' + d + '\n');
