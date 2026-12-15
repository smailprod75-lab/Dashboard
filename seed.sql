-- Facultatif : catalogue de démonstration en DA. Exécute une seule fois après schema.sql.
INSERT INTO products(name,category,duration,price,description,active) VALUES
('Netflix Premium','Netflix','1 mois',1500,'Abonnement premium — uniquement si revente autorisée',1),
('IPTV Premium','IPTV','1 mois',1200,'Offre IPTV autorisée par le fournisseur',1),
('Spotify Premium','Spotify','1 mois',700,'Abonnement musique',1),
('YouTube Premium','YouTube Premium','1 mois',900,'Abonnement vidéo sans publicité',1);
