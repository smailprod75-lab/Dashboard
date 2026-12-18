# StreamCards — Gestion des abonnements

Console d'administration pour vendre des codes d'abonnements numériques (Netflix, IPTV, Spotify…). Application en français, montants en DA.

Déployée sur **Cloudflare Workers** (assets statiques + API) avec la base **Cloudflare D1**. Le dépôt GitHub est la source de vérité : on modifie le code, puis on déploie avec Wrangler.

## Structure du projet

```text
Dashboard/
├── worker.js            # API (routes /api/*) et service des fichiers statiques
├── wrangler.toml        # Configuration Cloudflare (nom du Worker, D1, assets)
├── package.json         # Dépendances (wrangler)
├── package-lock.json    # Versions figées des dépendances
├── schema.sql           # Schéma initial de la base D1
├── seed.sql             # Catalogue de démonstration (facultatif, une seule fois)
├── migrations/
│   ├── 001_dashboard.sql  # Prix d'achat des produits
│   └── 002_pro.sql        # Codes à expiration, remboursements, dépenses, paramètres, journal
├── public/
│   ├── index.html       # Structure de la page
│   ├── app.js           # Interface (toutes les pages)
│   └── styles.css       # Styles
└── README.md
```

## Première installation

Prérequis : Node.js LTS, Git, et un compte Cloudflare.

```powershell
git clone https://github.com/smailprod75-lab/Dashboard.git
cd Dashboard
npm install
npx wrangler login
```

### 1. Base D1

```powershell
npx wrangler d1 create streamcards-db
```

Copiez le `database_id` affiché dans `wrangler.toml` (champ `database_id`). Puis créez les tables et appliquez les migrations, **une seule fois et dans cet ordre** :

```powershell
npx wrangler d1 execute streamcards-db --remote --file=schema.sql
npx wrangler d1 execute streamcards-db --remote --file=migrations/001_dashboard.sql
npx wrangler d1 execute streamcards-db --remote --file=migrations/002_pro.sql
```

Le fichier `seed.sql` ajoute un catalogue de démonstration. Ne l'exécutez qu'une fois, sur une base vide.

### 2. Secrets

```powershell
npx wrangler secret put ADMIN_EMAIL
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put JWT_SECRET
```

- `ADMIN_EMAIL` et `ADMIN_PASSWORD` servent uniquement à créer le **premier** compte administrateur, lors de la première connexion, quand la table `users` est vide.
- `JWT_SECRET` signe les sessions : une longue chaîne aléatoire (32 caractères minimum).

Une fois connecté, changez l'email et le mot de passe dans **Paramètres → Sécurité**. Les secrets `ADMIN_*` ne servent plus ensuite.

### 3. Déploiement

```powershell
npx wrangler deploy
```

L'adresse du site est affichée à la fin (`https://dashboard.<sous-domaine>.workers.dev`).

## Mise à jour du site

Après une modification du code :

```powershell
npx wrangler deploy
git add -A
git commit -m "Description de la modification"
git push
```

Ne committez jamais de secrets ni de fichiers de travail. Vérifiez avec `git status` avant `git add -A`.

Si `git push` est refusé parce que GitHub contient des commits absents en local :

```powershell
git pull --rebase origin main
```

En cas de conflit, gardez la version voulue pour le fichier concerné (`git checkout --ours` ou `--theirs`), puis `git add`, `git rebase --continue` et `git push`.

## Utilisation

### Produits

Une fiche = un nom + une durée. **Netflix 1 mois** et **Netflix 12 mois** sont deux fiches distinctes.

- Catégories : Netflix, IPTV, Disney+, Spotify, YouTube Premium, Autres.
- Durées : 1, 3, 6 ou 12 mois.
- Prix d'achat obligatoire, inférieur ou égal au prix de vente.
- Un produit **inactif** ne peut pas être vendu. Un produit ayant déjà des codes ou des commandes ne peut pas être supprimé : désactivez-le.

### Codes et stock

Importez les codes depuis **Codes & stock → Ajouter des codes**.

**Détection automatique** (recommandée) : le fichier indique le produit à chaque ligne.

```text
Produit;Expire le;Code
Netflix 3 mois;2027-01-16;CODE-REEL-1
Netflix 3 mois;;CODE-REEL-2
Netflix 1 mois;16/01/2027;CODE-REEL-3
```

- La colonne « Expire le » est facultative. Formats acceptés : `AAAA-MM-JJ` ou `JJ/MM/AAAA`.
- La ligne d'en-tête est ignorée.
- Les doublons (même produit, même code) sont ignorés.
- À la fin de l'import, un récapitulatif indique les codes ajoutés et les lignes non reconnues, avec la raison.

**Produit choisi dans la liste** : le fichier ne contient que les codes, un par ligne.

N'importez jamais les codes d'exemple (`ABCD-1234…`, `QRST-9012…`) : ce sont des codes factices.

Statuts : **Disponible**, **Vendue**, **Expiré**. Un code expiré n'est plus vendable.

### Commandes

- **Nouvelle commande** : client, produit, remise, mode de paiement, statut initial. Le total est calculé automatiquement, et un code disponible est réservé.
- **Valider** : une commande en attente passe à payée.
- **Annuler** : une commande en attente est annulée, et son code repart en stock.
- **Rembourser** : une commande payée est remboursée, totalement ou partiellement. Vous choisissez si le code repart en stock.
- **Facture / Ticket** : document affiché sur la page, à imprimer avec le bouton Imprimer.

### Finances

- Ventes brutes, remboursements, revenu net, coût des codes (prix d'achat des codes encore vendus), dépenses, bénéfice réel.
- Dépenses à saisir manuellement.
- Rapport sur 12 mois.

### Paramètres

- Informations de la boutique (affichées sur les factures et tickets).
- Changement d'email et de mot de passe (12 caractères minimum). Vous êtes déconnecté après le changement.
- Sauvegarde : télécharge toutes les données en JSON. Le fichier contient les codes : conservez-le en lieu sûr.
- Journal des opérations.

## Sécurité

- Connexion limitée : après 5 échecs, le compte est bloqué 15 minutes.
- Les mots de passe sont stockés sous forme de hachage PBKDF2, jamais en clair.
- Les codes d'accès ne sont jamais affichés dans les listes ; ils n'apparaissent que dans la fiche de commande, pour l'administrateur.
- Les sessions expirent après 24 heures.

## Limites connues

- Pas de paiement en ligne intégré ni d'envoi automatique des codes au client : la remise du code se fait manuellement.
- Pas de gestion de plusieurs administrateurs ni de rôles.
- La sauvegarde est un export JSON, à faire régulièrement : D1 ne remplace pas une copie externe.
- L'interface est optimisée pour ordinateur ; l'affichage sur téléphone reste à améliorer.

## Dépannage

| Message | Cause probable |
|---|---|
| `Identifiants incorrects` | Email ou mot de passe différent de celui enregistré. |
| `Trop de tentatives` | Compte bloqué après 5 échecs ; attendre 15 minutes. |
| `Stock épuisé` | Aucun code disponible pour ce produit : importer de nouveaux codes. |
| `Produit « … » introuvable ou ambigu` | Le libellé ne correspond à aucune fiche active ; vérifier le nom et la durée. |
| `FOREIGN KEY constraint failed` | Ancienne version du serveur : déployer la dernière version de `worker.js`. |
