-- Équipe (administrateurs et vendeurs) et clé de secours. À exécuter une seule fois.
ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN recovery_hash TEXT;
