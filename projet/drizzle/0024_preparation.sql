-- « Ma préparation » de l'espace famille (21/12/2026). Voir worker/preparation.js.
-- Lignes effacées par la tâche quotidienne quand la demande (contact_requests) est supprimée, 12 mois après l'envoi.
-- side : mari (famille du futur marié), mariee (famille de la future mariée) ou '' (pas encore dit).
CREATE TABLE preparations (
 reference TEXT PRIMARY KEY NOT NULL,
 side TEXT NOT NULL DEFAULT '',
 updated_at TEXT NOT NULL
);
--> statement-breakpoint
-- Étapes cochées par la famille (label vide) et tâches qu'elle a ajoutées (task_key « perso-… », label rempli).
-- Les étapes connues du site (demande, accord, paiement, rendez-vous, confirmation, avis) ne sont pas enregistrées ici.
CREATE TABLE preparation_tasks (
 reference TEXT NOT NULL,
 ceremony_type TEXT NOT NULL,
 task_key TEXT NOT NULL,
 label TEXT NOT NULL DEFAULT '',
 done_at TEXT,
 created_at TEXT NOT NULL,
 PRIMARY KEY (reference, ceremony_type, task_key)
);
--> statement-breakpoint
-- Rendez-vous de préparation famille ↔ nzonzi. status : proposed, confirmed, cancelled.
-- slots_json : moments proposés (« 2027-01-09T10:00 », heure de Paris) ; proposed_by : family ou nzonzi ; slot : moment retenu.
CREATE TABLE appointments (
 id TEXT PRIMARY KEY NOT NULL,
 reference TEXT NOT NULL,
 ceremony_type TEXT NOT NULL,
 mode TEXT NOT NULL,
 slots_json TEXT NOT NULL,
 proposed_by TEXT NOT NULL,
 slot TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 reminded_at TEXT
);
--> statement-breakpoint
CREATE INDEX appointments_reference ON appointments (reference, ceremony_type, created_at);
--> statement-breakpoint
CREATE INDEX appointments_slot ON appointments (status, slot);
