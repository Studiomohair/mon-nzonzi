-- Langue des emails (21/12/2026) : langue choisie sur le site (en, de, nl) par la personne qui utilise cette adresse.
-- Le français n'est pas enregistré. Lignes sans compte ni demande effacées par la tâche quotidienne (worker/followup.js).
CREATE TABLE mail_languages (
 email TEXT PRIMARY KEY NOT NULL,
 lang TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
