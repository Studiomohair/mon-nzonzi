-- Planner homme offert avec une réservation (22/12/2026) : référence de la demande acceptée par le nzonzi (contact_requests.reference), '' sinon.
-- La référence reste après « Supprimer mon planner » : une même réservation n'offre jamais deux fois le même planner.
ALTER TABLE planners ADD COLUMN booking_ref TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE UNIQUE INDEX planners_booking ON planners (booking_ref, kind) WHERE booking_ref != '';
