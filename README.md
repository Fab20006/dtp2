# Double Trouble Party 2 : site du tournoi

Site **sans serveur à gérer** : ce sont de simples fichiers (HTML, CSS, JavaScript) que GitHub Pages distribue tels quels. Les données, elles, sont bien « vivantes » : le navigateur du visiteur les récupère à chaque affichage dans le Google Sheet et dans Supabase.

| Quoi | Où c'est stocké |
|---|---|
| Résultats des matchs, noms des maps | **Google Sheet** (tu saisis, le site lit) |
| Comptes, équipes, joueurs, photos, bannières | **Supabase** (gratuit) |
| Règlement | fichier **`regle.txt`** |
| Le site lui-même | **GitHub Pages** (gratuit) |

Onglets du site : **Ronde en cours · Historique · Classement · Équipes · Règlement · Mon compte** (une fois connecté) et **Admin** (admins seulement).

---

## 1. Supabase (une fois, ~10 min)

1. Crée un projet sur [supabase.com](https://supabase.com).
2. **SQL Editor > New query** : colle tout `schema.sql`, puis **Run**.
3. **Authentication > Sign In / Providers > Email** : désactive **Confirm email** (les comptes sont « pseudo + mot de passe », aucun vrai e-mail n'existe). Tu peux aussi y régler la longueur minimale du mot de passe.
4. **Project Settings > API** : copie l'**URL** et la clé **anon / publishable** (la clé publique, jamais la `service_role`) dans `config.js`.

## 2. Google Sheet

1. Va sur [drive.google.com](https://drive.google.com), importe `Double_Trouble_Party_2_modele.xlsx`, ouvre-le puis **Fichier > Enregistrer en tant que Google Sheets** (obligatoire : un .xlsx brut n'est pas lisible par le site).
2. **Partager > Accès général > « Tous les utilisateurs disposant du lien » > Lecteur.**
   Le Sheet est donc consultable par quiconque a le lien : n'y mets rien de confidentiel. Seuls les résultats y sont, et les joueurs ne peuvent pas le modifier.
3. Copie l'identifiant dans l'adresse (`docs.google.com/spreadsheets/d/`**`CET_IDENTIFIANT`**`/edit`) dans `SHEET_ID` de `config.js`.

Le fichier modèle contient déjà le calendrier des 5 rondes (chaque équipe rencontre les 5 autres une fois, 3 matchs par ronde) avec des équipes nommées `T1` à `T6`. Une fois les équipes créées sur le site, remplace-les par les vrais **tags** : *Édition > Rechercher et remplacer > Toutes les feuilles*.

**Saisie d'un match** : remplis `Stars 1 / Coins 1 / Stars 2 / Coins 2`. Le gagnant est calculé comme dans ta feuille d'origine : plus de stars, sinon plus de coins. La colonne `Vainqueur` reste vide, sauf égalité parfaite ou forfait : tu y écris alors le tag du gagnant. La **ronde 6 est la finale** : remplis ses deux tags quand tu connais les 2 finalistes.

L'onglet **Rondes** donne le nom de la map de chaque ronde (`Ronde`, `Map`, la ronde 6 étant la finale) : il s'affiche en haut de « Ronde en cours » et dans l'Historique, et « map à annoncer » tant qu'il est vide. Garde les noms d'onglets `Matchs` et `Rondes` et les titres de colonnes.

## 3. Premier compte admin

1. Mets le site en ligne (étape 4), ouvre-le, clique **Connexion > Créer un compte** avec ton pseudo.
2. Dans le SQL Editor de Supabase, lance (avec ton pseudo) :
   ```sql
   update public.profiles set is_admin = true where lower(pseudo) = lower('TonPseudo');
   ```
3. Recharge le site : l'onglet **Admin** apparaît. Tu peux ensuite passer d'autres comptes en admin avec la même ligne.

## 4. Mettre le site en ligne (GitHub Pages)

1. Mets tous ces fichiers dans un dépôt GitHub (à la racine).
2. **Settings > Pages > Deploy from a branch > `main` / root.**
3. Le site est disponible à `https://<ton-compte>.github.io/<dépôt>/`.

Pour tester sur ton ordinateur : `python3 -m http.server` dans le dossier, puis `http://localhost:8000` (ouvrir `index.html` directement ne fonctionne pas).

---

## Utilisation

**Admin** (onglet Admin)
- **Créer une équipe** : nom + tag (2 à 5 caractères) obligatoires, bannière facultative. Plafond de 6 équipes, appliqué aussi côté base de données.
- **Modifier une équipe** : nom, tag, ajouter / changer / supprimer la bannière, supprimer l'équipe.
- **Composer les équipes** : chaque joueur est affecté à une équipe par une liste déroulante (5 joueurs max par équipe, un avertissement signale les équipes de moins de 2).
- **Supprimer un compte.**
- **Vérification du Sheet** : signale un tag inconnu, un doublon de confrontation, une égalité parfaite à départager.

**Joueurs** : créent un compte (pseudo + mot de passe), puis ajoutent ou changent leur photo dans **Mon compte**. Les photos sont recadrées en carré et réduites automatiquement.

**Historique** : toutes les rondes terminées, de la plus récente à la plus ancienne, avec scores et vainqueurs.

**Règlement** : écris dans `regle.txt`. `# Titre`, `## Sous-titre`, `- liste`, `**gras**`, une ligne vide entre deux paragraphes.

**Rafraîchissement** : les pages publiques se mettent à jour toutes les 60 s (`REFRESH_SECONDS` dans `config.js`).

## Bon à savoir

- Pas de récupération de mot de passe (pas d'e-mail) : si un joueur l'oublie, supprime son compte depuis Admin, il en recrée un.
- Les droits sont garantis par la base de données, pas seulement par l'interface : un joueur ne peut changer ni son équipe, ni son statut admin, ni les équipes.
- Quelqu'un qui a le lien du site peut créer un compte. Si tu veux fermer les inscriptions après le tirage, désactive-les dans Supabase (*Authentication > Sign In / Providers > Allow new users to sign up*).
