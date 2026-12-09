-- Suivi des nzonzi par email (09/12/2026). Voir worker/followup.js.
-- followup_mails : un email de suivi déjà envoyé (une ligne par email, jamais renvoyé).
--   kind : signup-1, signup-2 (profil pas encore envoyé), request-24, request-72 (famille sans réponse),
--          ceremony-7, ceremony-1 (rappel avant la cérémonie), digest (résumé du lundi pour l'équipe).
--   ref : identifiant du compte nzonzi, de la demande, de la réservation, ou date du lundi pour le résumé.
CREATE TABLE followup_mails (
 kind TEXT NOT NULL,
 ref TEXT NOT NULL,
 sent_at TEXT NOT NULL,
 PRIMARY KEY (kind, ref)
);
--> statement-breakpoint
-- Motif du dernier refus d'un profil par l'équipe (envoyé au nzonzi par email).
ALTER TABLE nzozi_profiles ADD COLUMN reject_reason TEXT NOT NULL DEFAULT '';
