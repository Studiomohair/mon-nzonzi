-- Fiançailles et dot (05/12/2026). Une demande peut couvrir la dot, les fiançailles ou les deux, avec le même nzonzi (forfait unique).
-- contact_requests.ceremony_type : dot (par défaut, demandes existantes), fiancailles ou both.
-- contact_requests.ceremony_date : date de la dot (ou des fiançailles pour une demande « fiancailles ») ; engagement_date : date des fiançailles pour « both ».
-- bookings.ceremony_type : dot ou fiancailles. Pour « both », le forfait est partagé en deux réservations liées (même reference),
-- une par cérémonie, chacune avec sa date et ses paiements ; une réservation refusée garde le type de la demande.
ALTER TABLE contact_requests ADD COLUMN ceremony_type TEXT NOT NULL DEFAULT 'dot';
--> statement-breakpoint
ALTER TABLE contact_requests ADD COLUMN engagement_date TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN ceremony_type TEXT NOT NULL DEFAULT 'dot';
