-- Allow multiple products to share the same SKU (e.g. grouped by product attributes);
-- POS lookup disambiguates shared SKUs when needed, while barcodes identify each product.
DROP INDEX IF EXISTS ux_products_sku;
CREATE INDEX IF NOT EXISTS ix_products_sku ON products(store_id, sku)
  WHERE sku IS NOT NULL AND deleted_at IS NULL;
