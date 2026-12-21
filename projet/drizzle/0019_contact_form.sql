-- Formulaire « Contactez-nous » (/contact, 17/12/2026). Les messages partent par email à l'équipe ;
-- leur contenu n'est pas gardé en base. Seule une empreinte de l'IP (SHA-256 du jour + IP) et l'heure
-- sont notées pour limiter les envois abusifs. Lignes effacées après 24 heures.
CREATE TABLE contact_form_sends (
 ip_hash TEXT NOT NULL,
 created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX contact_form_sends_ip ON contact_form_sends (ip_hash, created_at);
