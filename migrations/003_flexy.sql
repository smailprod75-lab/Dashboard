-- Flexy : produits sans code (recharge) et numéro rechargé sur la commande. À exécuter une seule fois.
ALTER TABLE products ADD COLUMN requires_code INTEGER NOT NULL DEFAULT 1;
ALTER TABLE orders ADD COLUMN recharge_number TEXT;
