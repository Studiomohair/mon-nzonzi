-- Planners : devise payée et affichée dans le budget (22/12/2026). eur par défaut, gbp pour les visiteurs du Royaume-Uni.
-- amount_cents et refunded_cents sont dans cette devise.
ALTER TABLE planners ADD COLUMN currency TEXT NOT NULL DEFAULT 'eur';
