# StreamCards — Dashboard abonnements

MVP de gestion des ventes d'abonnements numériques, conçu pour être déployé avec **GitHub + Cloudflare Workers (Static Assets) + Cloudflare D1**. Interface française, affichage des montants en DA.

## Fonctionnalités incluses

- Authentification administrateur (secrets Cloudflare; token signé, durée 24h).
- Dashboard : ventes et chiffre d'affaires du jour, total encaissé, clients, commandes en attente et stock.
- CRUD minimal des produits (ajout et suppression; prix en DA, catégorie, durée, description).
- Import de codes d'accès (un code par ligne; dédoublonnage) et inventaire affiché sans exposer les codes.
- Gestion clients (création, recherche).
- Création de commandes, attribution du premier code disponible, statut pending/paid/cancelled et validation manuelle du paiement.
- UI responsive desktop/mobile.

> Les codes d'accès sont des secrets commerciaux : les codes sont volontairement masqués dans l'écran de stock. Vends uniquement des accès que tu as le droit de revendre. Le MVP ne fournit pas de paiement en ligne intégré, de gestion de vendeurs multi-rôles, ni d'envoi automatique de codes par email/SMS.

## 1. Prérequis

- Compte GitHub.
- Compte Cloudflare.
- Node.js LTS et npm installés sur ton PC.

## 2. Créer la base Cloudflare D1

Dans le terminal, à la racine du projet :

```bash
npm install
npx wrangler login
npx wrangler d1 create streamcards-db
```

La commande D1 affiche un `database_id`. Remplace `REPLACE_WITH_YOUR_D1_DATABASE_ID` dans `wrangler.toml` par cet identifiant.

Puis initialise le schéma :

```bash
npx wrangler d1 execute streamcards-db --remote --file=./schema.sql
```

Catalogue de démo facultatif :

```bash
npx wrangler d1 execute streamcards-db --remote --file=./seed.sql
```

N'exécute `seed.sql` qu'une fois (sinon les produits démo seront dupliqués).

## 3. Configurer les secrets

Choisis un email et un mot de passe administrateur robustes. Configure les secrets :

```bash
npx wrangler secret put ADMIN_EMAIL
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put JWT_SECRET
```

Pour `JWT_SECRET`, utilise une longue valeur aléatoire (32 octets minimum). Ces valeurs ne doivent pas être ajoutées au dépôt GitHub.

Au premier login, l'utilisateur admin est créé dans D1 avec un hash PBKDF2. Les identifiants de bootstrap doivent correspondre aux secrets Cloudflare pour la connexion initiale.

## 4. Tester localement

```bash
npm run dev
```

Wrangler démarre un environnement local. Configure les secrets pour l'environnement local selon la documentation Wrangler, ou crée un fichier `.dev.vars` (ne jamais le committer) contenant :

```env
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=change-moi-pour-un-mot-de-passe-long
JWT_SECRET=une-longue-cle-aleatoire-de-32-octets-minimum
```

## 5. Déployer

```bash
npm run deploy
```

Cloudflare publie l'application à l'URL Worker/Pages attribuée. Pour déployer via GitHub :

1. Crée un dépôt GitHub et pousse le contenu de ce dossier.
2. Cloudflare Dashboard → Workers & Pages → Create → Worker → Connect to Git (déploiement Wrangler avec Static Assets).
3. Choisis le dépôt et configure la commande de build/deploy selon le mode Worker. Pour ce projet, la méthode directe recommandée est le déploiement Wrangler ci-dessus, ou une pipeline GitHub Actions qui exécute `npm ci` puis `npx wrangler deploy`.
4. Ajoute les secrets `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `JWT_SECRET` dans les paramètres du Worker Cloudflare; lie la base D1 `streamcards-db` avec le binding `DB`.

Le projet contient `wrangler.toml` qui configure le point d’entrée `./src/worker.js`, les assets statiques `./public` et le binding D1. Le champ `database_id` doit être renseigné avant le déploiement.

## Structure

```text
Dashboard/
├── public/          # UI HTML, CSS et JS
├── src/worker.js    # API Cloudflare Worker
├── schema.sql       # Schéma D1
├── seed.sql         # Catalogue démo optionnel
├── wrangler.toml    # Configuration Cloudflare
└── package.json
```

## Sécurité / limites de la version

- Prévoir une politique de confidentialité, des conditions de vente et un support client avant l'ouverture au public.
- Le MVP est conçu comme une console privée d'administration; il n'a pas de boutique publique checkout.
- En production, ajouter limitation de tentatives login, journaux d'audit, contrôle de permissions par rôle, sauvegardes D1 et validation anti-abus.
- Ne stocke pas de comptes personnels tiers ou mots de passe en clair dans l'inventaire; privilégie des codes de livraison légitimes et autorisés.

## 6. Configuration exacte du déploiement GitHub → Cloudflare

Ce dépôt est un **Cloudflare Worker avec Static Assets**. Il ne faut pas le configurer comme un site Pages statique classique.

À la racine du dépôt GitHub, tu dois voir directement ces éléments :

```text
package.json
wrangler.toml
src/worker.js
public/index.html
public/app.js
public/styles.css
schema.sql
seed.sql
```

**Important pour le ZIP :** décompresse l’archive, ouvre le dossier `Dashboard` et envoie son contenu à la racine du dépôt GitHub. Ne crée pas un dossier `Dashboard` imbriqué dans un autre dossier `Dashboard` dans GitHub.

Dans les paramètres de build Cloudflare :

- **Root directory** : `/` (racine du dépôt), ou champ vide si Cloudflare l’accepte.
- **Build command** : vide.
- **Deploy command** : `npm run deploy` (ou `bun run deploy` si Cloudflare utilise Bun).
- **Build output directory** : vide / non défini.

Le script `deploy` du `package.json` exécute explicitement `wrangler deploy --config ./wrangler.toml`. Ne remplace pas cette commande par `npx wrangler deploy` si tu veux garder la configuration explicite.

### Si l’erreur « The entry-point file at src/worker.js was not found » revient

Cette erreur signifie que Wrangler est lancé depuis un dossier où `src/worker.js` n’existe pas. Dans GitHub, ouvre le dépôt et vérifie que le fichier est bien à `src/worker.js` (et non `Dashboard/src/worker.js` ou `Dashboard/Dashboard/src/worker.js`). Le dossier racine Cloudflare doit être le dossier qui contient simultanément `package.json`, `wrangler.toml`, `src/` et `public/`.

Avant le premier déploiement, remplace `REPLACE_WITH_YOUR_D1_DATABASE_ID` dans `wrangler.toml` par le véritable identifiant D1. Configure aussi les secrets `ADMIN_EMAIL`, `ADMIN_PASSWORD` et `JWT_SECRET` dans les paramètres du Worker.

