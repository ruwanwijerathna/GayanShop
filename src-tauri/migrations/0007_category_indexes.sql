-- GayanShop POS: schema v4.6. Indexes for the per-category counts (doc §13.4). Local only: the cloud mirror
-- (supabase/migrations) has its own indexes, and no table or column changes, so sync is unaffected.
-- The Categories list counts each category's live products, and the expense categories list counts each
-- category's expenses, with one correlated subquery per category. Without these indexes, each subquery scanned
-- the whole products (or expenses) table: twenty categories at 100,000 products read two million rows.
CREATE INDEX IF NOT EXISTS ix_products_category ON products(category_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_expenses_category ON expenses(category_id) WHERE deleted_at IS NULL;
