// ============================================================
//  À REMPLIR UNE FOIS (voir README.md)
// ============================================================
window.CONFIG = {
  TITLE: 'Double Trouble Party #2',

  // Supabase > Project Settings > API
  SUPABASE_URL: '',        // ex. https://abcdxyz.supabase.co
  SUPABASE_ANON_KEY: '',   // la clé "anon" / "publishable" (publique, pas la service_role !)

  // Google Sheet : l'identifiant est la partie longue de son adresse
  // https://docs.google.com/spreadsheets/d/ <<< SHEET_ID >>> /edit
  SHEET_ID: '',
  SHEET_MATCHS: 'Matchs',  // nom de l'onglet des résultats
  SHEET_RONDES: 'Rondes',  // nom de l'onglet ronde -> map

  // Réglages du tournoi
  FINAL_ROUND: 6,          // la ligne "Ronde = 6" du Sheet est la finale
  MAX_TEAMS: 6,
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 5,
  REFRESH_SECONDS: 60,     // rafraîchissement automatique des pages publiques

  // Les comptes sont des "pseudo + mot de passe" : en coulisses, chaque pseudo devient
  // une adresse technique fictive @ce-domaine (aucun mail n'est jamais envoyé).
  EMAIL_DOMAIN: 'joueurs.tournoi.app',
};
