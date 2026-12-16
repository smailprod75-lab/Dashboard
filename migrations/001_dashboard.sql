-- Phase 1 : prix d'achat pour le calcul du bénéfice. À exécuter une seule fois.
ALTER TABLE products ADD COLUMN purchase_price INTEGER NOT NULL DEFAULT 0;
