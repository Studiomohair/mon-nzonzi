-- Provenance des visiteurs du site (17/12/2026), comptée par le site lui-même (voir worker/index.js, recordSiteVisit).
-- Seulement des totaux par jour et par source (Instagram, Google, accès direct…) : rien qui permette de retrouver une personne.
CREATE TABLE site_sources_daily (
 day TEXT NOT NULL,
 source TEXT NOT NULL,
 visitors INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (day, source)
);
