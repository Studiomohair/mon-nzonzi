-- Pages vues et actions des visiteurs (19/12/2026), comptées par le site lui-même (voir worker/index.js,
-- recordSiteVisit et recordSiteAction). Seulement des totaux par jour : rien qui permette de suivre une personne.
CREATE TABLE site_pages_daily (
 day TEXT NOT NULL,
 path TEXT NOT NULL,
 views INTEGER NOT NULL DEFAULT 0,
 entries INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (day, path)
);
CREATE TABLE site_actions_daily (
 day TEXT NOT NULL,
 action TEXT NOT NULL,
 people INTEGER NOT NULL DEFAULT 0,
 total INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (day, action)
);
-- Empreinte du jour (comme site_presence) pour compter une personne une seule fois par action ; effacée le lendemain.
CREATE TABLE site_action_seen (
 hash TEXT NOT NULL,
 day TEXT NOT NULL,
 action TEXT NOT NULL,
 PRIMARY KEY (hash, action)
);
CREATE INDEX site_action_seen_day ON site_action_seen (day);
