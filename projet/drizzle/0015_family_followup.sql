-- Suivi des familles par email (09/12/2026). Voir worker/followup.js (partie « familles »).
-- origin_path : page d'où vient la famille quand elle crée son compte (fiche d'un nzonzi), pour la relance
--   « votre demande n'est pas encore partie » si le code de vérification n'est jamais saisi.
ALTER TABLE family_accounts ADD COLUMN origin_path TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
-- reminder_token_hash : empreinte du lien personnel envoyé dans le rappel d'avis (le lien de l'invitation reste valable).
ALTER TABLE reviews ADD COLUMN reminder_token_hash TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX reviews_reminder_token ON reviews (reminder_token_hash);
