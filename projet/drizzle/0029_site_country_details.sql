-- Détail par pays et robots écartés (24/12/2026), comptés par le site lui-même (voir worker/index.js, recordSiteVisit).
-- Seulement des totaux par jour : provenance, pages vues et réseau (nom du fournisseur d'accès ou de l'hébergeur,
-- donné par Cloudflare) par pays. Aucune adresse IP, rien qui permette de retrouver une personne.
CREATE TABLE site_country_details_daily (
 day TEXT NOT NULL,
 country TEXT NOT NULL,
 kind TEXT NOT NULL,
 value TEXT NOT NULL,
 n INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (day, country, kind, value)
);
-- Pages demandées par des robots (ou visiteurs qui y ressemblent) et donc non comptées comme visites.
CREATE TABLE site_robots_daily (
 day TEXT NOT NULL,
 country TEXT NOT NULL,
 reason TEXT NOT NULL,
 network TEXT NOT NULL,
 hits INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (day, country, reason, network)
);
