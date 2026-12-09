-- Photos des nzonzi (09/12/2026). Les fichiers sont dans R2 (binding BUCKET), voir worker/index.js.
-- photo_at : date du dernier envoi de photo par le nzonzi (brouillon privé profile-photos/<id>), NULL sans photo.
-- published_photo : version de la photo publiée après validation (published-photos/<id>/<version>), NULL sans photo publique.
ALTER TABLE nzozi_profiles ADD COLUMN photo_at TEXT;
--> statement-breakpoint
ALTER TABLE nzozi_profiles ADD COLUMN published_photo TEXT;
