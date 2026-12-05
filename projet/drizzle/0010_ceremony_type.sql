-- Fiançailles et dot (05/12/2026). Une demande (et sa réservation) peut couvrir la dot, les fiançailles ou les deux,
-- avec le même nzonzi, pour un forfait unique.
-- ceremony_type : dot (par défaut, demandes existantes), fiancailles ou both.
-- ceremony_date : date de la cérémonie qui sert au calendrier des paiements (la dot pour « both », les fiançailles sinon).
-- engagement_date : date des fiançailles quand la demande couvre les deux (facultative dans la demande).
ALTER TABLE contact_requests ADD COLUMN ceremony_type TEXT NOT NULL DEFAULT 'dot';
--> statement-breakpoint
ALTER TABLE contact_requests ADD COLUMN engagement_date TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN ceremony_type TEXT NOT NULL DEFAULT 'dot';
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN engagement_date TEXT NOT NULL DEFAULT '';
