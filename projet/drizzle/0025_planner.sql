-- Planners homme et couple (22/12/2026) : achats et contenu du planner (worker/planner.js).
-- status : pending (paiement commencé), active, refunded (remboursé), deleted (effacé par la personne ou après un an sans visite).
-- kind : homme (fiançailles + dot) ou couple (mairie, église, soirée). order_id : un achat ; l'offre « Les deux » ouvre deux planners.
-- dates : JSON, une date par cérémonie ; last_date : la plus tardive (pour la durée de conservation).
-- remind : rappels par email (1 par défaut) ; remind_to : deuxième adresse (planner couple) ; reminded_at : dernier rappel envoyé.
-- token : lien personnel /planner/<token>, remplaçable. gift = 1 : offert depuis l'admin, sans paiement.
CREATE TABLE planners (
 id TEXT PRIMARY KEY NOT NULL,
 order_id TEXT NOT NULL,
 kind TEXT NOT NULL DEFAULT 'homme',
 token TEXT NOT NULL UNIQUE,
 email TEXT NOT NULL,
 lang TEXT NOT NULL DEFAULT 'fr',
 status TEXT NOT NULL DEFAULT 'pending',
 gift INTEGER NOT NULL DEFAULT 0,
 livemode INTEGER NOT NULL DEFAULT 0,
 amount_cents INTEGER NOT NULL,
 refunded_cents INTEGER NOT NULL DEFAULT 0,
 stripe_session TEXT,
 stripe_intent TEXT,
 ip_hash TEXT NOT NULL DEFAULT '',
 waiver_at TEXT,
 names TEXT NOT NULL DEFAULT '',
 dates TEXT NOT NULL DEFAULT '{}',
 last_date TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL,
 paid_at TEXT,
 mail_at TEXT,
 resent_at TEXT,
 seen_at TEXT,
 warned_at TEXT,
 remind INTEGER NOT NULL DEFAULT 1,
 remind_to TEXT NOT NULL DEFAULT '',
 reminded_at TEXT,
 closed_at TEXT
);
--> statement-breakpoint
CREATE INDEX planners_email ON planners (email, status);
--> statement-breakpoint
CREATE INDEX planners_order ON planners (order_id);
--> statement-breakpoint
CREATE INDEX planners_intent ON planners (stripe_intent);
--> statement-breakpoint
-- Une ligne du planner (tâche, article, prestataire, invités…) = une ligne en base : deux personnes peuvent écrire en même temps.
CREATE TABLE planner_items (
 planner_id TEXT NOT NULL,
 id TEXT NOT NULL,
 list TEXT NOT NULL,
 data TEXT NOT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 deleted_at TEXT,
 PRIMARY KEY (planner_id, id)
);
--> statement-breakpoint
-- Document rangé dans la fiche d'un prestataire (devis, contrat signé, facture). Le fichier est dans R2 (privé) : planner-files/<planner_id>/<id>.
CREATE TABLE planner_files (
 planner_id TEXT NOT NULL,
 id TEXT NOT NULL,
 item_id TEXT NOT NULL,
 kind TEXT NOT NULL,
 name TEXT NOT NULL,
 type TEXT NOT NULL,
 size INTEGER NOT NULL,
 created_at TEXT NOT NULL,
 deleted_at TEXT,
 PRIMARY KEY (planner_id, id)
);
