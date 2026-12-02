-- GayanShop POS - Combined Supabase Schema & Sync RPCs
-- Run this entire file once in Supabase Dashboard -> SQL Editor

-- ============================================================================
-- Migration: 20261109000100_pos_schema.sql
-- ============================================================================
-- GayanShop POS â€” cloud schema v1 (Block 3.1): the Postgres mirror of src-tauri/migrations (doc Â§4.3, Â§4.4).
--
-- Layout
--   * Business tables live in schema `pos`, which PostgREST does not expose. Devices never touch them directly:
--     they call the RPCs in `public` (sync_push / sync_pull / sync_health, Block 3.2), which run as the
--     NOLOGIN role `pos_sync`. That role has no BYPASSRLS, so every row the RPCs read or write still passes the
--     RLS policies below: store isolation holds at the table layer even if an RPC had a bug.
--   * Plain Postgres only. Claims are read from `request.jwt.claims` (what PostgREST sets from the verified JWT),
--     not from Supabase's `auth.jwt()`, so the same schema runs behind a bare PostgREST on the owner's own VPS.
--
-- Types (doc Â§4.4): ids uuid, timestamps timestamptz (millisecond precision on the wire), business dates date,
-- money and masks bigint, flags boolean. JSON-in-text columns (store_settings.value, products.attributes,
-- cash_sessions.denominations, audit_logs.metadata) stay `text` with a JSON validity check: jsonb would reorder
-- keys and drop whitespace, so a row pulled by another terminal would no longer be byte-identical to what its
-- origin wrote, and audit_logs.metadata feeds the audit hash chain.
--
-- Foreign keys mirror the SQLite schema exactly. sync_pull's parent closure walks these constraints, so the
-- ancestors it ships are precisely the ones a terminal's own foreign keys need.

CREATE SCHEMA IF NOT EXISTS pos;
REVOKE ALL ON SCHEMA pos FROM PUBLIC;

-- The role the sync RPCs run as (they are SECURITY DEFINER functions owned by it).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_sync') THEN
    CREATE ROLE pos_sync NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END $$;
GRANT pos_sync TO postgres;               -- so migrations can hand function ownership to it
GRANT USAGE ON SCHEMA pos TO pos_sync;

-- â•â•â•â•â•â•â•â•â• claims (portable: PostgREST sets request.jwt.claims from the verified JWT) â•â•â•â•â•â•â•â•â•
CREATE FUNCTION pos.claims() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
-- NULL unless the caller is a registered device identity (app_metadata is written only by the service role).
CREATE FUNCTION pos.claim_store_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN pos.claims() -> 'app_metadata' ->> 'role' = 'device'
              THEN (pos.claims() -> 'app_metadata' ->> 'store_id')::uuid END
$$;
CREATE FUNCTION pos.claim_device_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN pos.claims() -> 'app_metadata' ->> 'role' = 'device'
              THEN (pos.claims() -> 'app_metadata' ->> 'device_id')::uuid END
$$;

-- The device id stamped on rows the server itself changes (doc Â§6.3, barcode conflicts): never a real device,
-- so those rows come back to every terminal, their origin included.
CREATE FUNCTION pos.system_device() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT '00000000-0000-0000-0000-000000000000'::uuid
$$;

-- The terminal's timestamp format, exactly: `2026-11-08T09:30:00.000Z` (clock::iso). Clients compare
-- updated_at as text for last-write-wins, so the server must render timestamps back the same way.
CREATE FUNCTION pos.ts(t timestamptz) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(t AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

CREATE FUNCTION pos.is_json(t text) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  PERFORM t::jsonb;
  RETURN true;
EXCEPTION WHEN others THEN
  RETURN false;
END $$;

-- â•â•â•â•â•â•â•â•â• cursor: one store-wide ordering (doc Â§6.1, Â§6.2) â•â•â•â•â•â•â•â•â•
-- One global sequence. It is a safe pull cursor because sync_push takes pg_advisory_xact_lock per store, so
-- within a store server_seq assignment order equals commit order.
CREATE SEQUENCE pos.server_seq AS bigint;
GRANT USAGE ON SEQUENCE pos.server_seq TO pos_sync;

CREATE FUNCTION pos.stamp_server_seq() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.server_seq := nextval('pos.server_seq');
  NEW.server_received_at := now();
  RETURN NEW;
END $$;

CREATE FUNCTION pos.reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% are append-only', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;

-- â•â•â•â•â•â•â•â•â• tenancy â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.stores (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  owner_user_id uuid NOT NULL UNIQUE,                -- the owner's cloud account (auth.users.id); one store each
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pos.devices (
  id uuid PRIMARY KEY,                               -- the terminal's own device_id, adopted at registration
  store_id uuid NOT NULL REFERENCES pos.stores(id),
  code text NOT NULL CHECK (code ~ '^T0[1-9]$'),
  name text NOT NULL,
  auth_user_id uuid UNIQUE,                          -- the device identity (auth.users.id)
  app_version text,
  registered_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  last_audit_seq bigint NOT NULL DEFAULT 0,
  last_audit_hash text NOT NULL DEFAULT '0000000000000000000000000000000000000000000000000000000000000000',
  chain_broken_at timestamptz,                       -- set when a pushed audit row does not extend the chain
  chain_broken_seq bigint,
  UNIQUE (store_id, code)
);

-- Idempotency ledger (doc Â§4.4): a replayed op returns its first result.
CREATE TABLE pos.processed_ops (
  op_id uuid PRIMARY KEY,
  store_id uuid NOT NULL REFERENCES pos.stores(id),
  device_id uuid NOT NULL,
  table_name text NOT NULL,
  result text NOT NULL CHECK (result IN ('ok','rejected')),
  reason text,
  processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_processed_ops_device ON pos.processed_ops(device_id, processed_at);

-- â•â•â•â•â•â•â•â•â• settings â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.store_settings (
  key text NOT NULL,
  store_id uuid NOT NULL REFERENCES pos.stores(id),
  value text NOT NULL CHECK (pos.is_json(value)),
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  deleted_at timestamptz, version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, key)
);

-- â•â•â•â•â•â•â•â•â• RBAC â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.roles (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id),
  name text NOT NULL,
  permissions bigint NOT NULL DEFAULT 0,
  max_discount_bp bigint NOT NULL DEFAULT 0 CHECK (max_discount_bp BETWEEN 0 AND 10000),
  max_override_bp bigint NOT NULL DEFAULT 0 CHECK (max_override_bp BETWEEN 0 AND 10000),
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  deleted_at timestamptz, version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_roles_name ON pos.roles(store_id, name) WHERE deleted_at IS NULL;

CREATE TABLE pos.staff (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id),
  display_name text NOT NULL,
  role_id uuid NOT NULL REFERENCES pos.roles(id),
  pin_hash text NOT NULL,                            -- device identities only; never a dashboard role (Â§4.4)
  grant_mask bigint NOT NULL DEFAULT 0,
  deny_mask bigint NOT NULL DEFAULT 0,
  max_discount_bp bigint CHECK (max_discount_bp IS NULL OR max_discount_bp BETWEEN 0 AND 10000),
  ui_language text NOT NULL DEFAULT 'en' CHECK (ui_language IN ('en','si')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  deleted_at timestamptz, version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_staff_role ON pos.staff(role_id);

-- â•â•â•â•â•â•â•â•â• catalog â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.categories (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id),
  name text NOT NULL, parent_id uuid REFERENCES pos.categories(id),
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  deleted_at timestamptz, version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pos.products (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id),
  kind text NOT NULL DEFAULT 'standard' CHECK (kind IN ('standard','generic')),
  name text NOT NULL,
  name_si text,
  sku text, barcode text,
  category_id uuid REFERENCES pos.categories(id),
  default_cost bigint NOT NULL DEFAULT 0 CHECK (default_cost >= 0),
  price bigint NOT NULL CHECK (price >= 0),
  min_price bigint,
  track_stock boolean NOT NULL DEFAULT true,
  allow_negative_stock boolean NOT NULL DEFAULT true,
  tax_rate_bp bigint NOT NULL DEFAULT 0,
  attributes text NOT NULL DEFAULT '{}' CHECK (pos.is_json(attributes)),
  is_active boolean NOT NULL DEFAULT true,
  barcode_conflict boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  deleted_at timestamptz, version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now()
);
-- Live, active barcodes are unique; sync_push parks a colliding product as inactive + barcode_conflict (Â§6.3).
CREATE UNIQUE INDEX ux_products_barcode ON pos.products(store_id, barcode)
  WHERE barcode IS NOT NULL AND deleted_at IS NULL AND is_active;
CREATE UNIQUE INDEX ux_products_sku ON pos.products(store_id, sku)
  WHERE sku IS NOT NULL AND deleted_at IS NULL;

-- â•â•â•â•â•â•â•â•â• batches (cost layers) â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.batches (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id),
  code text NOT NULL, name text NOT NULL,
  supplier_name text, supplier_ref text,
  purchased_at timestamptz NOT NULL,
  received_at timestamptz, received_business_date date,
  total_cost bigint NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  extra_costs bigint NOT NULL DEFAULT 0 CHECK (extra_costs >= 0),
  allocation_method text NOT NULL CHECK (allocation_method IN ('manual','even_per_unit','by_retail_value')),
  allocation_variance bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','received','closed')),
  is_system boolean NOT NULL DEFAULT false,
  received_by uuid REFERENCES pos.staff(id),
  notes text,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  deleted_at timestamptz, version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'draft' OR (received_at IS NOT NULL AND received_business_date IS NOT NULL))
);
CREATE UNIQUE INDEX ux_batches_code ON pos.batches(store_id, code) WHERE deleted_at IS NULL;

CREATE TABLE pos.batch_items (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id),
  batch_id uuid NOT NULL REFERENCES pos.batches(id),
  product_id uuid NOT NULL REFERENCES pos.products(id),
  qty_received bigint NOT NULL CHECK (qty_received >= 0),
  unit_cost bigint NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  retail_price_at_intake bigint NOT NULL DEFAULT 0,
  manual_unit_cost bigint,
  added_after_receipt boolean NOT NULL DEFAULT false,
  note text,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  deleted_at timestamptz, version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (batch_id, product_id)
);
CREATE INDEX ix_batch_items_product ON pos.batch_items(product_id);

-- â•â•â•â•â•â•â•â•â• cash â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.cash_sessions (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id), device_id uuid NOT NULL,
  business_date date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  opened_by uuid NOT NULL REFERENCES pos.staff(id), opened_at timestamptz NOT NULL,
  opening_float bigint NOT NULL DEFAULT 0 CHECK (opening_float >= 0),
  closed_by uuid REFERENCES pos.staff(id), closed_at timestamptz,
  expected_cash bigint, counted_cash bigint, variance bigint,
  denominations text CHECK (denominations IS NULL OR pos.is_json(denominations)), close_note text,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  deleted_at timestamptz, version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_one_open_session ON pos.cash_sessions(device_id) WHERE status = 'open';

CREATE TABLE pos.cash_movements (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id), device_id uuid NOT NULL,
  cash_session_id uuid NOT NULL REFERENCES pos.cash_sessions(id),
  type text NOT NULL CHECK (type IN ('pay_in','pay_out','no_sale')),
  amount bigint NOT NULL CHECK (amount >= 0),
  reason text NOT NULL,
  staff_id uuid NOT NULL, approved_by uuid,
  business_date date NOT NULL,
  created_at timestamptz NOT NULL,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_cashmov_session ON pos.cash_movements(cash_session_id);

-- â•â•â•â•â•â•â•â•â• customers (id = UUIDv5(store_id, phone_e164)) â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.customers (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id),
  phone_e164 text CHECK (phone_e164 IS NULL OR phone_e164 ~ '^\+94[0-9]{9}$'),
  display_name text, note text,
  first_seen_at timestamptz NOT NULL,
  erased_at timestamptz,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  deleted_at timestamptz, version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now(),
  CHECK (erased_at IS NULL OR (phone_e164 IS NULL AND display_name IS NULL AND note IS NULL))
);
CREATE UNIQUE INDEX ux_customers_phone ON pos.customers(store_id, phone_e164)
  WHERE phone_e164 IS NOT NULL AND deleted_at IS NULL;

-- â•â•â•â•â•â•â•â•â• orders: only sealed orders reach the cloud; the one later change is completed â†’ voided â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.orders (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id), device_id uuid NOT NULL,
  cash_session_id uuid NOT NULL REFERENCES pos.cash_sessions(id),
  receipt_no text NOT NULL,
  checkout_token text NOT NULL,
  type text NOT NULL DEFAULT 'sale' CHECK (type IN ('sale')),
  status text NOT NULL CHECK (status IN ('completed','voided')),
  staff_id uuid NOT NULL REFERENCES pos.staff(id),
  approved_by uuid REFERENCES pos.staff(id),
  customer_id uuid REFERENCES pos.customers(id),
  line_count bigint NOT NULL CHECK (line_count > 0),
  item_count bigint NOT NULL CHECK (item_count > 0),
  gross_sales bigint NOT NULL CHECK (gross_sales >= 0),
  discount_total bigint NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
  net_sales bigint NOT NULL CHECK (net_sales >= 0),
  tax_total bigint NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
  rounding bigint NOT NULL DEFAULT 0,
  grand_total bigint NOT NULL CHECK (grand_total >= 0),
  paid_total bigint NOT NULL CHECK (paid_total >= 0),
  change_due bigint NOT NULL DEFAULT 0 CHECK (change_due >= 0),
  cost_total bigint NOT NULL DEFAULT 0,
  quick_sale_net bigint NOT NULL DEFAULT 0,
  unknown_cost_net bigint NOT NULL DEFAULT 0,
  business_date date NOT NULL,
  completed_at timestamptz NOT NULL,
  voided_at timestamptz, voided_by uuid REFERENCES pos.staff(id), void_approved_by uuid REFERENCES pos.staff(id),
  void_reason text CHECK (void_reason IN ('WRONG_ITEM','WRONG_PRICE','WRONG_QTY','DUPLICATE_SCAN','CUSTOMER_CANCELLED','OTHER')),
  void_note text,
  note text,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'voided') = (voided_at IS NOT NULL AND voided_by IS NOT NULL AND void_reason IS NOT NULL)),
  CHECK (void_reason IS DISTINCT FROM 'OTHER' OR length(trim(coalesce(void_note, ''))) > 0),
  CHECK (paid_total = grand_total)
);
CREATE UNIQUE INDEX ux_orders_receipt ON pos.orders(store_id, receipt_no);
CREATE UNIQUE INDEX ux_orders_checkout_token ON pos.orders(checkout_token);
CREATE INDEX ix_orders_bdate ON pos.orders(store_id, business_date, device_id);

-- STRUCTURAL: completed â†’ voided is the only change, made by the device that made the sale, and nothing that
-- was sold, to whom, by whom, for how much or when may change with it.
CREATE FUNCTION pos.orders_state_machine() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (OLD.status = 'completed' AND NEW.status = 'voided'
      AND NEW.id = OLD.id AND NEW.store_id = OLD.store_id AND NEW.device_id = OLD.device_id
      AND NEW.cash_session_id = OLD.cash_session_id
      AND NEW.receipt_no = OLD.receipt_no AND NEW.checkout_token = OLD.checkout_token
      AND NEW.staff_id = OLD.staff_id AND NEW.approved_by IS NOT DISTINCT FROM OLD.approved_by
      AND NEW.customer_id IS NOT DISTINCT FROM OLD.customer_id
      AND NEW.line_count = OLD.line_count AND NEW.item_count = OLD.item_count
      AND NEW.gross_sales = OLD.gross_sales AND NEW.discount_total = OLD.discount_total
      AND NEW.net_sales = OLD.net_sales AND NEW.tax_total = OLD.tax_total AND NEW.rounding = OLD.rounding
      AND NEW.grand_total = OLD.grand_total AND NEW.paid_total = OLD.paid_total AND NEW.change_due = OLD.change_due
      AND NEW.cost_total = OLD.cost_total AND NEW.quick_sale_net = OLD.quick_sale_net
      AND NEW.unknown_cost_net = OLD.unknown_cost_net
      AND NEW.business_date = OLD.business_date AND NEW.completed_at = OLD.completed_at
      AND NEW.updated_by_device = OLD.device_id) THEN
    RAISE EXCEPTION 'orders: illegal state transition or mutation of a sold order' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TABLE pos.order_items (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id), device_id uuid NOT NULL,
  order_id uuid NOT NULL REFERENCES pos.orders(id),
  line_no bigint NOT NULL,
  product_id uuid REFERENCES pos.products(id),
  is_custom boolean NOT NULL DEFAULT false,
  custom_key text,
  batch_id uuid REFERENCES pos.batches(id),
  name text NOT NULL, barcode text,
  list_price bigint NOT NULL CHECK (list_price >= 0), unit_price bigint NOT NULL CHECK (unit_price >= 0),
  qty bigint NOT NULL CHECK (qty > 0),
  line_gross bigint NOT NULL,
  line_discount bigint NOT NULL DEFAULT 0,
  order_discount_share bigint NOT NULL DEFAULT 0,
  tax_rate_bp bigint NOT NULL DEFAULT 0,
  tax_amount bigint NOT NULL DEFAULT 0,
  line_total bigint NOT NULL,
  line_net bigint NOT NULL,
  cost_total bigint NOT NULL DEFAULT 0 CHECK (cost_total >= 0),
  cost_known boolean NOT NULL DEFAULT true,
  price_overridden boolean NOT NULL DEFAULT false, override_reason text, approved_by uuid REFERENCES pos.staff(id),
  created_at timestamptz NOT NULL,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((is_custom AND product_id IS NULL AND custom_key IS NOT NULL) OR (NOT is_custom AND product_id IS NOT NULL)),
  CHECK (line_gross = unit_price * qty),
  CHECK (line_total = line_gross - line_discount - order_discount_share),
  CHECK (line_discount >= 0 AND order_discount_share >= 0 AND line_total >= 0 AND line_net >= 0),
  CHECK (price_overridden = (unit_price < list_price)),
  UNIQUE (order_id, line_no)
);
CREATE INDEX ix_items_product ON pos.order_items(product_id);

CREATE TABLE pos.order_payments (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id), device_id uuid NOT NULL,
  order_id uuid NOT NULL REFERENCES pos.orders(id),
  method text NOT NULL CHECK (method IN ('cash','card','bank_transfer','qr','other')),
  amount bigint NOT NULL CHECK (amount >= 0),
  tendered bigint,
  reference text,
  created_at timestamptz NOT NULL,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now(),
  CHECK (tendered IS NULL OR (method = 'cash' AND tendered >= amount))
);
CREATE INDEX ix_payments_order ON pos.order_payments(order_id);

-- â•â•â•â•â•â•â•â•â• stock ledger (append-only) â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.stock_movements (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id), device_id uuid NOT NULL,
  product_id uuid NOT NULL REFERENCES pos.products(id),
  batch_item_id uuid NOT NULL REFERENCES pos.batch_items(id),
  qty_delta bigint NOT NULL CHECK (qty_delta <> 0),
  reason text NOT NULL CHECK (reason IN ('batch_intake','batch_reopen','sale','void',
                                         'damage','count_correction','adjustment')),
  ref_type text, ref_id text,
  order_item_id uuid REFERENCES pos.order_items(id),
  unit_cost bigint NOT NULL CHECK (unit_cost >= 0),
  revenue_net bigint,
  business_date date NOT NULL,
  staff_id uuid, approved_by uuid, note text,
  created_at timestamptz NOT NULL,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((reason IN ('sale','void')) = (order_item_id IS NOT NULL)),
  CHECK (reason <> 'sale' OR (qty_delta < 0 AND revenue_net >= 0)),
  CHECK (reason <> 'void' OR (qty_delta > 0 AND revenue_net <= 0))
);
CREATE INDEX ix_mov_product ON pos.stock_movements(product_id);
CREATE INDEX ix_mov_layer ON pos.stock_movements(batch_item_id);
CREATE INDEX ix_mov_order_item ON pos.stock_movements(order_item_id) WHERE order_item_id IS NOT NULL;

-- STRUCTURAL: a received batch's layer costs and quantities are locked (doc Â§3.1).
CREATE FUNCTION pos.batch_item_cost_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.unit_cost <> OLD.unit_cost OR NEW.qty_received <> OLD.qty_received)
     AND (SELECT status FROM pos.batches WHERE id = OLD.batch_id) <> 'draft' THEN
    RAISE EXCEPTION 'batch item cost/qty locked after receive' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- STRUCTURAL: a closed cash session never reopens.
CREATE FUNCTION pos.cash_session_no_reopen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'closed' AND NEW.status <> 'closed' THEN
    RAISE EXCEPTION 'a closed cash session cannot be reopened' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- â•â•â•â•â•â•â•â•â• expenses â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.expense_categories (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id), name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  deleted_at timestamptz, version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE pos.expenses (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id),
  category_id uuid NOT NULL REFERENCES pos.expense_categories(id),
  amount bigint NOT NULL CHECK (amount > 0),
  business_date date NOT NULL,
  payment_method text NOT NULL CHECK (payment_method IN ('cash','card','bank_transfer','qr','other')),
  paid_from_drawer boolean NOT NULL DEFAULT false,
  cash_session_id uuid REFERENCES pos.cash_sessions(id),
  payee text, note text,
  recorded_by uuid NOT NULL REFERENCES pos.staff(id),
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  deleted_at timestamptz, version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now()
);

-- â•â•â•â•â•â•â•â•â• quick sale promotion (id = UUIDv5(store_id, custom_key)) â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.quick_sale_links (
  id uuid PRIMARY KEY,
  store_id uuid NOT NULL REFERENCES pos.stores(id),
  custom_key text NOT NULL, display_name text NOT NULL,
  action text NOT NULL CHECK (action IN ('promoted','ignored')),
  product_id uuid REFERENCES pos.products(id), batch_id uuid REFERENCES pos.batches(id),
  decided_by uuid NOT NULL, decided_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, updated_by_device uuid NOT NULL,
  deleted_at timestamptz, version bigint NOT NULL DEFAULT 1,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now(),
  CHECK (action = 'ignored' OR product_id IS NOT NULL)
);
CREATE UNIQUE INDEX ux_qsl_key ON pos.quick_sale_links(store_id, custom_key) WHERE deleted_at IS NULL;

-- â•â•â•â•â•â•â•â•â• audit (append-only, per-device hash chain; hash inputs stay text, byte for byte) â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.audit_logs (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id), device_id uuid NOT NULL,
  device_seq bigint NOT NULL CHECK (device_seq >= 1),
  staff_id uuid, approved_by uuid,
  action text NOT NULL,
  entity_type text, entity_id text,
  metadata text NOT NULL DEFAULT '{}' CHECK (pos.is_json(metadata)),
  business_date date NOT NULL,
  prev_hash text NOT NULL, hash text NOT NULL,
  created_at timestamptz NOT NULL,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (device_id, device_seq)
);

-- â•â•â•â•â•â•â•â•â• the synced-table catalogue (sync_push / sync_pull read it) â•â•â•â•â•â•â•â•â•
-- kind: 'insert_only' (same id â‡’ no-op), 'order' (insert, then only the void transition), 'lww' (whole-row
-- last-write-wins by (updated_at, updated_by_device)). apply_order is parents-first.
CREATE TABLE pos.synced_tables (
  name text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('insert_only','order','lww')),
  pk text[] NOT NULL,
  apply_order int NOT NULL UNIQUE
);
INSERT INTO pos.synced_tables (name, kind, pk, apply_order) VALUES
  ('store_settings',     'lww',         '{store_id,key}', 1),
  ('roles',              'lww',         '{id}',  2),
  ('staff',              'lww',         '{id}',  3),
  ('categories',         'lww',         '{id}',  4),
  ('products',           'lww',         '{id}',  5),
  ('batches',            'lww',         '{id}',  6),
  ('batch_items',        'lww',         '{id}',  7),
  ('cash_sessions',      'lww',         '{id}',  8),
  ('cash_movements',     'insert_only', '{id}',  9),
  ('customers',          'lww',         '{id}', 10),
  ('orders',             'order',       '{id}', 11),
  ('order_items',        'insert_only', '{id}', 12),
  ('order_payments',     'insert_only', '{id}', 13),
  ('stock_movements',    'insert_only', '{id}', 14),
  ('expense_categories', 'lww',         '{id}', 15),
  ('expenses',           'lww',         '{id}', 16),
  ('quick_sale_links',   'lww',         '{id}', 17),
  ('audit_logs',         'insert_only', '{id}', 18);

-- â•â•â•â•â•â•â•â•â• per-table plumbing: cursor stamp and index, structural triggers, RLS, privileges â•â•â•â•â•â•â•â•â•
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT name, kind FROM pos.synced_tables LOOP
    EXECUTE format('CREATE TRIGGER trg_%1$s_server_seq BEFORE INSERT OR UPDATE ON pos.%1$I
                    FOR EACH ROW EXECUTE FUNCTION pos.stamp_server_seq()', t.name);
    EXECUTE format('CREATE INDEX ix_%1$s_cursor ON pos.%1$I (store_id, server_seq)', t.name);
    EXECUTE format('ALTER TABLE pos.%I ENABLE ROW LEVEL SECURITY', t.name);
    EXECUTE format('CREATE POLICY %1$s_select ON pos.%1$I FOR SELECT TO pos_sync
                    USING (store_id = pos.claim_store_id())', t.name);
    EXECUTE format('CREATE POLICY %1$s_insert ON pos.%1$I FOR INSERT TO pos_sync
                    WITH CHECK (store_id = pos.claim_store_id())', t.name);
    IF t.kind = 'insert_only' THEN
      -- No UPDATE or DELETE policy, no UPDATE or DELETE grant, and a trigger for any other writer (doc Â§4.4).
      EXECUTE format('CREATE TRIGGER trg_%1$s_append_only BEFORE UPDATE OR DELETE ON pos.%1$I
                      FOR EACH ROW EXECUTE FUNCTION pos.reject_change()', t.name);
      EXECUTE format('GRANT SELECT, INSERT ON pos.%I TO pos_sync', t.name);
    ELSE
      EXECUTE format('CREATE POLICY %1$s_update ON pos.%1$I FOR UPDATE TO pos_sync
                      USING (store_id = pos.claim_store_id()) WITH CHECK (store_id = pos.claim_store_id())', t.name);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON pos.%I TO pos_sync', t.name);
    END IF;
  END LOOP;
END $$;

-- Orders: UPDATE only for the void transition; never DELETE.
CREATE TRIGGER trg_orders_state_machine BEFORE UPDATE ON pos.orders
  FOR EACH ROW EXECUTE FUNCTION pos.orders_state_machine();
CREATE TRIGGER trg_orders_no_delete BEFORE DELETE ON pos.orders
  FOR EACH ROW EXECUTE FUNCTION pos.reject_change();
CREATE TRIGGER trg_batch_item_cost_lock BEFORE UPDATE OF unit_cost, qty_received ON pos.batch_items
  FOR EACH ROW EXECUTE FUNCTION pos.batch_item_cost_lock();
CREATE TRIGGER trg_cash_session_no_reopen BEFORE UPDATE OF status ON pos.cash_sessions
  FOR EACH ROW EXECUTE FUNCTION pos.cash_session_no_reopen();

-- Tenancy tables: a device sees its own store; the RPCs update its own device row (last seen, audit chain).
ALTER TABLE pos.stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.processed_ops ENABLE ROW LEVEL SECURITY;
CREATE POLICY stores_select ON pos.stores FOR SELECT TO pos_sync USING (id = pos.claim_store_id());
CREATE POLICY devices_select ON pos.devices FOR SELECT TO pos_sync USING (store_id = pos.claim_store_id());
CREATE POLICY devices_update ON pos.devices FOR UPDATE TO pos_sync
  USING (id = pos.claim_device_id() AND store_id = pos.claim_store_id())
  WITH CHECK (id = pos.claim_device_id() AND store_id = pos.claim_store_id());
CREATE POLICY processed_ops_select ON pos.processed_ops FOR SELECT TO pos_sync
  USING (store_id = pos.claim_store_id());
CREATE POLICY processed_ops_insert ON pos.processed_ops FOR INSERT TO pos_sync
  WITH CHECK (store_id = pos.claim_store_id() AND device_id = pos.claim_device_id());
ALTER TABLE pos.synced_tables ENABLE ROW LEVEL SECURITY;
CREATE POLICY synced_tables_select ON pos.synced_tables FOR SELECT TO pos_sync USING (true);
GRANT SELECT ON pos.stores, pos.synced_tables TO pos_sync;
GRANT SELECT, UPDATE (last_seen_at, app_version, last_audit_seq, last_audit_hash, chain_broken_at, chain_broken_seq)
  ON pos.devices TO pos_sync;
GRANT SELECT, INSERT ON pos.processed_ops TO pos_sync;

-- â•â•â•â•â•â•â•â•â• derived read models: views, never stored (doc Â§4.4) â•â•â•â•â•â•â•â•â•
-- security_invoker: a view reads with the caller's rights, so RLS on the base tables still applies.
CREATE VIEW pos.stock_levels WITH (security_invoker = true) AS
SELECT store_id, product_id, SUM(qty_delta)::bigint AS on_hand
FROM pos.stock_movements GROUP BY store_id, product_id;

CREATE VIEW pos.batch_item_stock WITH (security_invoker = true) AS
SELECT bi.store_id, bi.id AS batch_item_id, bi.batch_id, bi.product_id,
  COALESCE(SUM(m.qty_delta) FILTER (WHERE m.reason IN ('batch_intake','batch_reopen')), 0)::bigint AS received_qty,
  COALESCE(SUM(m.qty_delta), 0)::bigint AS on_hand,
  COALESCE(SUM(-m.qty_delta) FILTER (WHERE m.reason IN ('sale','void')), 0)::bigint AS sold_qty,
  COALESCE(SUM(m.revenue_net) FILTER (WHERE m.reason IN ('sale','void')), 0)::bigint AS sold_revenue,
  COALESCE(SUM(-m.qty_delta * m.unit_cost) FILTER (WHERE m.reason IN ('sale','void')), 0)::bigint AS sold_cost,
  COALESCE(SUM(-m.qty_delta) FILTER (WHERE m.reason IN ('damage','count_correction','adjustment')), 0)::bigint
    AS written_off_qty,
  COALESCE(SUM(-m.qty_delta * m.unit_cost) FILTER (WHERE m.reason IN ('damage','count_correction','adjustment')), 0)::bigint
    AS written_off_cost
FROM pos.batch_items bi JOIN pos.stock_movements m ON m.batch_item_id = bi.id
GROUP BY bi.store_id, bi.id, bi.batch_id, bi.product_id;

CREATE VIEW pos.daily_sales_summary WITH (security_invoker = true) AS
SELECT store_id, business_date, device_id,
  COUNT(*) FILTER (WHERE status = 'completed')::bigint AS sales_count,
  COUNT(*) FILTER (WHERE status = 'voided')::bigint AS void_count,
  COALESCE(SUM(grand_total) FILTER (WHERE status = 'voided'), 0)::bigint AS void_value,
  COALESCE(SUM(gross_sales) FILTER (WHERE status = 'completed'), 0)::bigint AS gross_sales,
  COALESCE(SUM(discount_total) FILTER (WHERE status = 'completed'), 0)::bigint AS discounts,
  COALESCE(SUM(net_sales) FILTER (WHERE status = 'completed'), 0)::bigint AS net_sales,
  COALESCE(SUM(tax_total) FILTER (WHERE status = 'completed'), 0)::bigint AS tax_total,
  COALESCE(SUM(cost_total) FILTER (WHERE status = 'completed'), 0)::bigint AS cogs,
  COALESCE(SUM(quick_sale_net) FILTER (WHERE status = 'completed'), 0)::bigint AS quick_sale_net,
  COALESCE(SUM(unknown_cost_net) FILTER (WHERE status = 'completed'), 0)::bigint AS unknown_cost_net,
  COUNT(*) FILTER (WHERE status = 'completed' AND customer_id IS NOT NULL)::bigint AS customer_orders
FROM pos.orders GROUP BY store_id, business_date, device_id;

CREATE VIEW pos.daily_payment_summary WITH (security_invoker = true) AS
SELECT o.store_id, o.business_date, o.device_id, p.method,
  SUM(p.amount)::bigint AS amount, COUNT(*)::bigint AS txn_count
FROM pos.order_payments p JOIN pos.orders o ON o.id = p.order_id AND o.status = 'completed'
GROUP BY o.store_id, o.business_date, o.device_id, p.method;

CREATE VIEW pos.customer_stats WITH (security_invoker = true) AS
SELECT o.store_id, o.customer_id, COUNT(*)::bigint AS visit_count,
  SUM(o.grand_total)::bigint AS total_spend, SUM(o.net_sales)::bigint AS total_net,
  MIN(o.business_date) AS first_visit_date, MAX(o.business_date) AS last_visit_date
FROM pos.orders o WHERE o.status = 'completed' AND o.customer_id IS NOT NULL
GROUP BY o.store_id, o.customer_id;

GRANT SELECT ON pos.stock_levels, pos.batch_item_stock, pos.daily_sales_summary, pos.daily_payment_summary,
  pos.customer_stats TO pos_sync;

-- â•â•â•â•â•â•â•â•â• API roles: nothing in pos is reachable directly â•â•â•â•â•â•â•â•â•
-- Devices only get EXECUTE on the sync RPCs in public (Block 3.2). Supabase's default grants on new objects
-- are revoked here and for the future.
REVOKE ALL ON ALL TABLES IN SCHEMA pos FROM anon, authenticated, PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA pos FROM anon, authenticated, PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pos FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION pos.claims(), pos.claim_store_id(), pos.claim_device_id(), pos.system_device(),
  pos.ts(timestamptz), pos.is_json(text) TO pos_sync;
ALTER DEFAULT PRIVILEGES IN SCHEMA pos REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA pos REVOKE ALL ON SEQUENCES FROM anon, authenticated, PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA pos REVOKE ALL ON FUNCTIONS FROM anon, authenticated, PUBLIC;

-- ============================================================================
-- Migration: 20261109000200_sync_rpcs.sql
-- ============================================================================
-- GayanShop POS â€” sync RPCs (Block 3.2, doc Â§6). Plain Postgres functions with JSON in and out, served by
-- PostgREST at POST /rest/v1/rpc/sync_push | sync_pull | sync_health. They run SECURITY DEFINER as pos_sync,
-- which has no BYPASSRLS: every read and write still passes the store-isolation policies of Block 3.1.
--
-- Wire format: a row is the terminal's SQLite row as JSON (json_object over every column): integers as
-- numbers, flags as 0/1, timestamps as `YYYY-MM-DDTHH:MM:SS.mmmZ`, dates as `YYYY-MM-DD`, NULL as null.
-- sync_pull renders rows back exactly that way, so a row pushed by T01 reaches T02 byte for byte.

-- â•â•â•â•â•â•â•â•â• catalogue helpers â•â•â•â•â•â•â•â•â•
-- Business columns of a synced table, in table order (the server's own cursor columns excluded).
CREATE FUNCTION pos.cols(tbl text) RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT array_agg(a.attname::text ORDER BY a.attnum)
  FROM pg_attribute a
  WHERE a.attrelid = format('pos.%I', tbl)::regclass AND a.attnum > 0 AND NOT a.attisdropped
    AND a.attname NOT IN ('server_seq', 'server_received_at')
$$;

-- The SQL expression that renders row `x` of a synced table in the terminal's wire format.
CREATE FUNCTION pos.wire_expr(tbl text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('(to_jsonb(x) - ''server_seq'' - ''server_received_at'')%s',
    COALESCE(string_agg(
      CASE format_type(a.atttypid, a.atttypmod)
        WHEN 'boolean' THEN format(' || jsonb_build_object(%L, x.%I::int)', a.attname, a.attname)
        WHEN 'timestamp with time zone' THEN format(' || jsonb_build_object(%L, pos.ts(x.%I))', a.attname, a.attname)
      END, '' ORDER BY a.attnum), ''))
  FROM pg_attribute a
  WHERE a.attrelid = format('pos.%I', tbl)::regclass AND a.attnum > 0 AND NOT a.attisdropped
    AND a.attname NOT IN ('server_seq', 'server_received_at')
    AND format_type(a.atttypid, a.atttypmod) IN ('boolean', 'timestamp with time zone')
$$;

-- "Not this device's own write" (doc Â§6.2): mutable tables and orders by updated_by_device, insert-only
-- tables by device_id. Rows the server changed carry the SYSTEM device, so they always come back.
CREATE FUNCTION pos.not_own_expr(tbl text, kind text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN kind = 'insert_only' THEN 'x.device_id <> $4' ELSE 'x.updated_by_device <> $4' END
$$;

-- A rejection: the op is recorded as rejected and its reason returned to the terminal (which marks it dead).
CREATE FUNCTION pos.reject(code text, detail text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '%', code || COALESCE(': ' || detail, '') USING ERRCODE = 'P0001';
END $$;

CREATE FUNCTION pos.require_device() RETURNS TABLE (store_id uuid, device_id uuid) LANGUAGE plpgsql STABLE AS $$
BEGIN
  store_id := pos.claim_store_id();
  device_id := pos.claim_device_id();
  IF store_id IS NULL OR device_id IS NULL THEN
    RAISE EXCEPTION 'NOT_A_DEVICE' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pos.devices d WHERE d.id = require_device.device_id
                 AND d.store_id = require_device.store_id) THEN
    RAISE EXCEPTION 'DEVICE_NOT_REGISTERED' USING ERRCODE = '42501';
  END IF;
  RETURN NEXT;
END $$;

-- â•â•â•â•â•â•â•â•â• merge rules (doc Â§6.3) â•â•â•â•â•â•â•â•â•
CREATE FUNCTION pos.is_newer(new_at timestamptz, new_dev uuid, old_at timestamptz, old_dev uuid)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT new_at > old_at OR (new_at = old_at AND new_dev > old_dev)
$$;

-- Whole-row last-write-wins upsert; a stale write is a no-op.
CREATE FUNCTION pos.upsert_lww(tbl text, pk text[], r jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE cols text[] := pos.cols(tbl);
BEGIN
  EXECUTE format(
    'INSERT INTO pos.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::pos.%1$I, $1)
     ON CONFLICT (%3$s) DO UPDATE SET (%2$s) = ROW(%4$s)
     WHERE pos.is_newer(EXCLUDED.updated_at, EXCLUDED.updated_by_device, %1$I.updated_at, %1$I.updated_by_device)',
    tbl,
    (SELECT string_agg(quote_ident(c), ', ') FROM unnest(cols) c),
    (SELECT string_agg(quote_ident(c), ', ') FROM unnest(pk) c),
    (SELECT string_agg('EXCLUDED.' || quote_ident(c), ', ') FROM unnest(cols) c))
  USING r;
END $$;

CREATE FUNCTION pos.insert_ignore(tbl text, r jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE cols text := (SELECT string_agg(quote_ident(c), ', ') FROM unnest(pos.cols(tbl)) c);
        n int;
BEGIN
  EXECUTE format('INSERT INTO pos.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::pos.%1$I, $1)
                  ON CONFLICT (id) DO NOTHING', tbl, cols) USING r;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

-- Whether the store has an active Owner (doc Â§3.5).
CREATE FUNCTION pos.has_active_owner(p_store uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM pos.staff s JOIN pos.roles r ON r.id = s.role_id
    WHERE s.store_id = p_store AND s.deleted_at IS NULL AND s.is_active
      AND r.is_system AND r.name = 'Owner' AND r.deleted_at IS NULL)
$$;

-- Apply one upsert. Raises P0001 'CODE: detail' to reject it.
CREATE FUNCTION pos.apply_row(p_store uuid, p_dev uuid, tbl text, r jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  meta pos.synced_tables;
  cur jsonb;
  inc_at timestamptz;
  inc_dev uuid;
  bad_status_change boolean;
  rank_old int;
  rank_new int;
  is_new_audit boolean;
  had_owner boolean;
  d pos.devices;
BEGIN
  SELECT * INTO meta FROM pos.synced_tables WHERE name = tbl;
  IF NOT FOUND THEN PERFORM pos.reject('UNKNOWN_TABLE', tbl); END IF;
  IF jsonb_typeof(r) IS DISTINCT FROM 'object' THEN PERFORM pos.reject('BAD_ROW'); END IF;
  IF (r ->> 'store_id')::uuid IS DISTINCT FROM p_store THEN PERFORM pos.reject('STORE_MISMATCH'); END IF;

  IF meta.kind = 'insert_only' THEN
    IF (r ->> 'device_id')::uuid IS DISTINCT FROM p_dev THEN PERFORM pos.reject('DEVICE_MISMATCH'); END IF;
    is_new_audit := pos.insert_ignore(tbl, r) AND tbl = 'audit_logs';
    -- The audit chain (Â§6.3): a row that does not extend this device's chain is still stored â€” losing audit
    -- rows would be worse â€” but the device is flagged.
    IF is_new_audit THEN
      SELECT * INTO d FROM pos.devices WHERE id = p_dev FOR UPDATE;
      IF (r ->> 'device_seq')::bigint <> d.last_audit_seq + 1 OR (r ->> 'prev_hash') <> d.last_audit_hash THEN
        UPDATE pos.devices SET chain_broken_at = COALESCE(chain_broken_at, now()),
                               chain_broken_seq = COALESCE(chain_broken_seq, (r ->> 'device_seq')::bigint)
        WHERE id = p_dev;
      END IF;
      IF (r ->> 'device_seq')::bigint > d.last_audit_seq THEN
        UPDATE pos.devices SET last_audit_seq = (r ->> 'device_seq')::bigint, last_audit_hash = r ->> 'hash'
        WHERE id = p_dev;
      END IF;
    END IF;
    RETURN;
  END IF;

  IF (r ->> 'updated_by_device')::uuid IS DISTINCT FROM p_dev THEN PERFORM pos.reject('DEVICE_MISMATCH'); END IF;

  IF meta.kind = 'order' THEN
    -- Orders: sealed rows only; inserted once; the only later change is completed â†’ voided by the selling
    -- device (the state-machine trigger re-checks every immutable field).
    IF (r ->> 'device_id')::uuid IS DISTINCT FROM p_dev THEN PERFORM pos.reject('DEVICE_MISMATCH'); END IF;
    IF r ->> 'status' NOT IN ('completed', 'voided') THEN PERFORM pos.reject('ORDER_NOT_SEALED', r ->> 'status'); END IF;
    SELECT to_jsonb(o) INTO cur FROM pos.orders o WHERE o.id = (r ->> 'id')::uuid;
    IF cur IS NULL THEN
      PERFORM pos.insert_ignore('orders', r);
    ELSIF cur ->> 'status' = 'completed' AND r ->> 'status' = 'voided' THEN
      BEGIN
        EXECUTE format('UPDATE pos.orders o SET (%1$s) = (SELECT %1$s FROM jsonb_populate_record(NULL::pos.orders, $1))
                        WHERE o.id = $2',
          (SELECT string_agg(quote_ident(c), ', ') FROM unnest(pos.cols('orders')) c))
        USING r, (r ->> 'id')::uuid;
      EXCEPTION WHEN check_violation THEN
        PERFORM pos.reject('ORDER_IMMUTABLE', SQLERRM);
      END;
    END IF;
    -- Same status again, or a completed snapshot after the void: nothing to change.
    RETURN;
  END IF;

  -- Last-write-wins tables.
  inc_at := (r ->> 'updated_at')::timestamptz;
  inc_dev := (r ->> 'updated_by_device')::uuid;
  EXECUTE format('SELECT to_jsonb(x) FROM pos.%I x WHERE %s', tbl,
    CASE WHEN tbl = 'store_settings' THEN 'x.store_id = ($1 ->> ''store_id'')::uuid AND x.key = $1 ->> ''key'''
         ELSE 'x.id = ($1 ->> ''id'')::uuid' END)
  INTO cur USING r;
  IF cur IS NOT NULL AND NOT pos.is_newer(inc_at, inc_dev, (cur ->> 'updated_at')::timestamptz,
                                          (cur ->> 'updated_by_device')::uuid) THEN
    RETURN;                                          -- stale: the newer row stays
  END IF;

  IF tbl = 'batches' AND cur IS NOT NULL THEN
    -- Status moves forward only (draft â†’ received â†’ closed), except an audited reopen of a received batch
    -- that has no movement besides its intake (doc Â§6.3).
    rank_old := array_position(ARRAY['draft','received','closed'], cur ->> 'status');
    rank_new := array_position(ARRAY['draft','received','closed'], r ->> 'status');
    IF rank_new < rank_old THEN
      bad_status_change := NOT (cur ->> 'status' = 'received' AND r ->> 'status' = 'draft')
        OR EXISTS (SELECT 1 FROM pos.stock_movements m JOIN pos.batch_items bi ON bi.id = m.batch_item_id
                   WHERE bi.batch_id = (r ->> 'id')::uuid AND m.reason NOT IN ('batch_intake','batch_reopen'));
      IF bad_status_change THEN
        PERFORM pos.reject('BATCH_STATUS_BACKWARDS', (cur ->> 'status') || ' â†’ ' || (r ->> 'status'));
      END IF;
    END IF;
  ELSIF tbl = 'batch_items' AND cur IS NOT NULL THEN
    IF ((r ->> 'unit_cost')::bigint <> (cur ->> 'unit_cost')::bigint
        OR (r ->> 'qty_received')::bigint <> (cur ->> 'qty_received')::bigint)
       AND (SELECT b.status FROM pos.batches b WHERE b.id = (cur ->> 'batch_id')::uuid) <> 'draft' THEN
      PERFORM pos.reject('COST_LOCKED', 'batch item cost/qty locked after receive');
    END IF;
  ELSIF tbl = 'customers' AND cur IS NOT NULL THEN
    -- An erasure wins over any concurrent edit.
    IF cur ->> 'erased_at' IS NOT NULL AND r ->> 'erased_at' IS NULL THEN
      RETURN;
    END IF;
  ELSIF tbl = 'products' THEN
    -- Two counters registered the same barcode offline: never a rejection (a sale must not fail over it).
    -- Park the incoming product as inactive + barcode_conflict, stamped by SYSTEM so it returns to its
    -- origin too; the owner resolves it in "Barcode conflicts".
    IF (r ->> 'is_active')::int = 1 AND r ->> 'barcode' IS NOT NULL AND r ->> 'deleted_at' IS NULL
       AND EXISTS (SELECT 1 FROM pos.products p
                   WHERE p.store_id = p_store AND p.barcode = r ->> 'barcode' AND p.id <> (r ->> 'id')::uuid
                     AND p.is_active AND p.deleted_at IS NULL) THEN
      r := r || jsonb_build_object(
        'is_active', 0, 'barcode_conflict', 1, 'updated_by_device', pos.system_device(),
        'updated_at', pos.ts(GREATEST(date_trunc('milliseconds', now()),
                                      inc_at + interval '1 millisecond',
                                      COALESCE((cur ->> 'updated_at')::timestamptz, inc_at) + interval '1 millisecond')));
    END IF;
  END IF;

  -- The owner invariant (Â§6.3): a change that leaves the store without an active Owner is rejected. Only a
  -- change that removes the last one counts; while a store is first being seeded there is none yet.
  had_owner := tbl IN ('staff', 'roles') AND pos.has_active_owner(p_store);
  BEGIN
    PERFORM pos.upsert_lww(tbl, meta.pk, r);
  EXCEPTION WHEN check_violation THEN
    PERFORM pos.reject(CASE WHEN tbl = 'batch_items' THEN 'COST_LOCKED'
                            WHEN tbl = 'cash_sessions' THEN 'SESSION_CLOSED' ELSE 'CHECK' END, SQLERRM);
  END;
  IF had_owner AND NOT pos.has_active_owner(p_store) THEN
    PERFORM pos.reject('OWNER_INVARIANT', 'the store must keep an active Owner');
  END IF;
END $$;

-- â•â•â•â•â•â•â•â•â• sync_push (doc Â§6.1) â•â•â•â•â•â•â•â•â•
-- ops: [{op_id, table, op: 'upsert', row}], parents before children. One transaction, serialised per store by
-- an advisory lock so server_seq assignment order equals commit order. Each op runs in its own subtransaction:
--   ok        applied (or a replay of an op already processed, or a stale write)
--   rejected  violates a merge rule or invariant; recorded, so a replay is rejected the same way
--   retry     a parent it references is not in the cloud yet; not recorded, the terminal sends it again
CREATE FUNCTION public.sync_push(device_id uuid, ops jsonb, app_version text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, pg_temp AS $$
#variable_conflict use_column
DECLARE
  me record;
  op jsonb;
  v_op_id uuid;
  prior pos.processed_ops;
  results jsonb := '[]'::jsonb;
  reason text;
BEGIN
  SELECT * INTO me FROM pos.require_device();
  IF sync_push.device_id IS DISTINCT FROM me.device_id THEN
    RAISE EXCEPTION 'DEVICE_MISMATCH' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(ops) IS DISTINCT FROM 'array' OR jsonb_array_length(ops) > 500 THEN
    RAISE EXCEPTION 'BAD_BATCH' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(me.store_id::text));

  FOR op IN SELECT value FROM jsonb_array_elements(ops) LOOP
    BEGIN
      v_op_id := (op ->> 'op_id')::uuid;
    EXCEPTION WHEN others THEN
      results := results || jsonb_build_array(jsonb_build_object('op_id', op -> 'op_id', 'status', 'rejected',
                                                                 'reason', 'BAD_OP_ID'));
      CONTINUE;
    END;
    SELECT * INTO prior FROM pos.processed_ops WHERE op_id = v_op_id;
    IF FOUND THEN
      results := results || jsonb_build_array(jsonb_build_object('op_id', v_op_id, 'status', prior.result,
                                                                 'reason', prior.reason));
      CONTINUE;
    END IF;
    BEGIN
      IF op ->> 'op' IS DISTINCT FROM 'upsert' THEN PERFORM pos.reject('UNSUPPORTED_OP', op ->> 'op'); END IF;
      PERFORM pos.apply_row(me.store_id, me.device_id, op ->> 'table', op -> 'row');
      INSERT INTO pos.processed_ops (op_id, store_id, device_id, table_name, result)
      VALUES (v_op_id, me.store_id, me.device_id, COALESCE(op ->> 'table', '?'), 'ok');
      results := results || jsonb_build_array(jsonb_build_object('op_id', v_op_id, 'status', 'ok'));
    EXCEPTION
      WHEN foreign_key_violation THEN
        results := results || jsonb_build_array(jsonb_build_object('op_id', v_op_id, 'status', 'retry',
                                                                   'reason', 'PARENT_MISSING: ' || SQLERRM));
      WHEN others THEN
        reason := left(CASE WHEN SQLSTATE = 'P0001' THEN SQLERRM ELSE SQLSTATE || ': ' || SQLERRM END, 500);
        INSERT INTO pos.processed_ops (op_id, store_id, device_id, table_name, result, reason)
        VALUES (v_op_id, me.store_id, me.device_id, COALESCE(op ->> 'table', '?'), 'rejected', reason);
        results := results || jsonb_build_array(jsonb_build_object('op_id', v_op_id, 'status', 'rejected',
                                                                   'reason', reason));
    END;
  END LOOP;

  UPDATE pos.devices d SET last_seen_at = now(), app_version = COALESCE(sync_push.app_version, d.app_version)
  WHERE d.id = me.device_id;
  RETURN jsonb_build_object('results', results);
END $$;

-- â•â•â•â•â•â•â•â•â• sync_pull (doc Â§6.2) â•â•â•â•â•â•â•â•â•
-- Rows of the caller's store with server_seq > cursor, in server_seq order, without this device's own
-- writes (unless include_own, used by bootstrap). Every page also carries each row's ancestors with
-- server_seq > cursor, following the foreign keys, so a terminal can apply any page whatever its limit.
-- Returns {rows: [{seq, table, row}], cursor, has_more, watermark}: cursor is where the next call starts, and
-- watermark the store's newest server_seq when the page was taken (bootstrap shows progress against it).
CREATE FUNCTION public.sync_pull(cursor bigint DEFAULT 0, max_rows int DEFAULT 500, include_own boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, pg_temp AS $$
DECLARE
  me record;
  lim int := LEAST(GREATEST(COALESCE(max_rows, 500), 1), 2000);
  since bigint := GREATEST(COALESCE(cursor, 0), 0);
  watermark bigint := 0;
  m bigint;
  t record;
  fk record;
  n int;
  added int;
  has_more boolean;
  next_cursor bigint;
  out_rows jsonb := '[]'::jsonb;
  page jsonb;
  own_dev uuid;
BEGIN
  SELECT * INTO me FROM pos.require_device();
  -- With include_own no row is "own": compare against a device id no row carries.
  own_dev := CASE WHEN include_own THEN '00000000-0000-0000-0000-000000000001'::uuid ELSE me.device_id END;

  -- The watermark first: every row at or below it is committed (sync_push serialises a store's writers), so
  -- when this page is the last one the cursor can safely jump to it, past this device's own rows.
  FOR t IN SELECT name FROM pos.synced_tables LOOP
    EXECUTE format('SELECT COALESCE(MAX(server_seq), 0) FROM pos.%I WHERE store_id = $1', t.name)
    INTO m USING me.store_id;
    watermark := GREATEST(watermark, m);
  END LOOP;

  CREATE TEMP TABLE IF NOT EXISTS _pull (tbl text, id text, seq bigint, PRIMARY KEY (tbl, id)) ON COMMIT DROP;
  TRUNCATE _pull;
  FOR t IN SELECT name, kind FROM pos.synced_tables LOOP
    EXECUTE format(
      'INSERT INTO _pull (tbl, id, seq)
       SELECT %1$L, %3$s, x.server_seq FROM pos.%1$I x
       WHERE x.store_id = $1 AND x.server_seq > $2 AND x.server_seq <= $5 AND %2$s
       ORDER BY x.server_seq LIMIT $3 + 1',
      t.name, pos.not_own_expr(t.name, t.kind), CASE WHEN t.name = 'store_settings' THEN 'x.key' ELSE 'x.id::text' END)
    USING me.store_id, since, lim, own_dev, watermark;
  END LOOP;
  SELECT count(*) INTO n FROM _pull;
  has_more := n > lim;
  IF has_more THEN
    DELETE FROM _pull WHERE seq > (SELECT seq FROM _pull ORDER BY seq OFFSET lim - 1 LIMIT 1);
    SELECT MAX(seq) INTO next_cursor FROM _pull;
  ELSE
    next_cursor := GREATEST(since, watermark);
  END IF;

  -- Parent closure: add ancestors (server_seq > cursor, not own) until nothing new is found.
  LOOP
    added := 0;
    FOR fk IN
      SELECT ch.relname AS child, pa.relname AS parent, ca.attname AS child_col, pa_att.attname AS parent_col
      FROM pg_constraint c
      JOIN pg_class ch ON ch.oid = c.conrelid
      JOIN pg_class pa ON pa.oid = c.confrelid
      JOIN pg_attribute ca ON ca.attrelid = c.conrelid AND ca.attnum = c.conkey[1]
      JOIN pg_attribute pa_att ON pa_att.attrelid = c.confrelid AND pa_att.attnum = c.confkey[1]
      JOIN pos.synced_tables sc ON sc.name = ch.relname
      JOIN pos.synced_tables sp ON sp.name = pa.relname
      WHERE c.contype = 'f' AND c.connamespace = 'pos'::regnamespace AND array_length(c.conkey, 1) = 1
    LOOP
      EXECUTE format(
        'INSERT INTO _pull (tbl, id, seq)
         SELECT DISTINCT %2$L, x.id::text, x.server_seq
         FROM _pull u JOIN pos.%1$I c ON u.tbl = %1$L AND c.id::text = u.id
         JOIN pos.%2$I x ON x.%4$I = c.%3$I
         WHERE x.store_id = $1 AND x.server_seq > $2 AND %5$s
         ON CONFLICT DO NOTHING',
        fk.child, fk.parent, fk.child_col, fk.parent_col,
        pos.not_own_expr(fk.parent, (SELECT kind FROM pos.synced_tables WHERE name = fk.parent)))
      USING me.store_id, since, lim, own_dev;
      GET DIAGNOSTICS n = ROW_COUNT;
      added := added + n;
    END LOOP;
    EXIT WHEN added = 0;
  END LOOP;

  FOR t IN SELECT DISTINCT tbl FROM _pull LOOP
    EXECUTE format(
      'SELECT COALESCE(jsonb_agg(jsonb_build_object(''seq'', x.server_seq, ''table'', %1$L, ''row'', %2$s)), ''[]'')
       FROM pos.%1$I x JOIN _pull u ON u.tbl = %1$L AND u.id = %3$s
       WHERE x.store_id = $1',
      t.tbl, pos.wire_expr(t.tbl), CASE WHEN t.tbl = 'store_settings' THEN 'x.key' ELSE 'x.id::text' END)
    INTO page USING me.store_id;
    out_rows := out_rows || page;
  END LOOP;
  SELECT COALESCE(jsonb_agg(e ORDER BY (e ->> 'seq')::bigint), '[]') INTO out_rows FROM jsonb_array_elements(out_rows) e;

  RETURN jsonb_build_object('rows', out_rows, 'cursor', next_cursor, 'has_more', has_more, 'watermark', watermark);
END $$;

-- â•â•â•â•â•â•â•â•â• sync_health: the worker's reachability probe â•â•â•â•â•â•â•â•â•
CREATE FUNCTION public.sync_health() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, pg_temp AS $$
DECLARE me record; d pos.devices;
BEGIN
  SELECT * INTO me FROM pos.require_device();
  SELECT * INTO d FROM pos.devices WHERE id = me.device_id;
  RETURN jsonb_build_object('ok', true, 'server_time', pos.ts(now()), 'store_id', me.store_id,
    'device_id', me.device_id, 'device_code', d.code,
    'chain_broken', COALESCE((SELECT jsonb_agg(jsonb_build_object('device_code', x.code, 'at', pos.ts(x.chain_broken_at),
                                                                   'seq', x.chain_broken_seq) ORDER BY x.code)
                              FROM pos.devices x WHERE x.store_id = me.store_id AND x.chain_broken_at IS NOT NULL),
                             '[]'::jsonb));
END $$;

-- â•â•â•â•â•â•â•â•â• ownership and privileges â•â•â•â•â•â•â•â•â•
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'pos.cols(text)', 'pos.wire_expr(text)', 'pos.not_own_expr(text,text)', 'pos.reject(text,text)',
    'pos.require_device()', 'pos.is_newer(timestamptz,uuid,timestamptz,uuid)', 'pos.upsert_lww(text,text[],jsonb)',
    'pos.insert_ignore(text,jsonb)', 'pos.has_active_owner(uuid)', 'pos.apply_row(uuid,uuid,text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pos_sync', f);
  END LOOP;
END $$;
-- A new owner needs CREATE on the function's schema at the moment of the transfer, and only then.
GRANT CREATE ON SCHEMA public TO pos_sync;
ALTER FUNCTION public.sync_push(uuid, jsonb, text) OWNER TO pos_sync;
ALTER FUNCTION public.sync_pull(bigint, int, boolean) OWNER TO pos_sync;
ALTER FUNCTION public.sync_health() OWNER TO pos_sync;
REVOKE CREATE ON SCHEMA public FROM pos_sync;
REVOKE ALL ON FUNCTION public.sync_push(uuid, jsonb, text), public.sync_pull(bigint, int, boolean),
  public.sync_health() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_push(uuid, jsonb, text), public.sync_pull(bigint, int, boolean),
  public.sync_health() TO authenticated;
-- The catalogue lookups in sync_pull's closure read pg_catalog, which every role may read.

-- ============================================================================
-- Migration: 20261109000300_device_registration.sql
-- ============================================================================
-- GayanShop POS â€” device registration (Block 3.3, doc Â§1.3, Â§8 Phase 3, decisions #18â€“#19).
-- The register-device edge function calls these with the service role, after it has verified the owner's
-- sign-in. A counter's ids are adopted, never reassigned: the first counter brings the store_id, device_id
-- and device code it generated offline at first run; a joining counter brings its own new device_id and gets
-- the next free code. One owner account owns one store.

-- Returns {store_id, store_name, device_id, device_code, auth_user_id}; auth_user_id is set when this device was
-- registered before (re-registration keeps its row and code and replaces its identity's credentials).
CREATE FUNCTION public.admin_claim_device(
  p_owner uuid, p_store_id uuid, p_store_name text, p_device_id uuid, p_device_code text, p_device_name text,
  p_app_version text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, pg_temp AS $$
DECLARE
  st pos.stores;
  dev pos.devices;
  v_code text;
BEGIN
  IF p_owner IS NULL OR p_device_id IS NULL THEN
    RAISE EXCEPTION 'BAD_REQUEST' USING ERRCODE = '22023';
  END IF;
  IF p_store_id IS NOT NULL THEN
    -- Adopt: the counter already holds a store (created offline at first run).
    SELECT * INTO st FROM pos.stores WHERE id = p_store_id FOR UPDATE;
    IF FOUND AND st.owner_user_id <> p_owner THEN
      RAISE EXCEPTION 'STORE_OWNED_BY_ANOTHER_ACCOUNT' USING ERRCODE = '42501';
    END IF;
    IF NOT FOUND THEN
      IF EXISTS (SELECT 1 FROM pos.stores WHERE owner_user_id = p_owner) THEN
        RAISE EXCEPTION 'ACCOUNT_OWNS_ANOTHER_STORE' USING ERRCODE = '42501';
      END IF;
      IF length(trim(COALESCE(p_store_name, ''))) = 0 THEN
        RAISE EXCEPTION 'BAD_REQUEST' USING ERRCODE = '22023';
      END IF;
      INSERT INTO pos.stores (id, name, owner_user_id) VALUES (p_store_id, trim(p_store_name), p_owner)
      RETURNING * INTO st;
    END IF;
  ELSE
    -- Join: a new counter joins the store this account owns.
    SELECT * INTO st FROM pos.stores WHERE owner_user_id = p_owner FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NO_STORE_FOR_ACCOUNT' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  SELECT * INTO dev FROM pos.devices WHERE id = p_device_id FOR UPDATE;
  IF FOUND THEN
    IF dev.store_id <> st.id THEN
      RAISE EXCEPTION 'DEVICE_IN_ANOTHER_STORE' USING ERRCODE = '42501';
    END IF;
    IF p_device_code IS NOT NULL AND p_device_code <> dev.code THEN
      RAISE EXCEPTION 'DEVICE_CODE_MISMATCH' USING ERRCODE = '23505';
    END IF;
    UPDATE pos.devices SET name = COALESCE(NULLIF(trim(p_device_name), ''), name),
                           app_version = COALESCE(p_app_version, app_version)
    WHERE id = p_device_id RETURNING * INTO dev;
  ELSE
    IF p_device_code IS NOT NULL THEN
      v_code := upper(trim(p_device_code));
      IF EXISTS (SELECT 1 FROM pos.devices d WHERE d.store_id = st.id AND d.code = v_code) THEN
        RAISE EXCEPTION 'DEVICE_CODE_TAKEN' USING ERRCODE = '23505';
      END IF;
    ELSE
      SELECT c INTO v_code FROM unnest(ARRAY['T01','T02','T03','T04','T05','T06','T07','T08','T09']) c
      WHERE c NOT IN (SELECT d.code FROM pos.devices d WHERE d.store_id = st.id) ORDER BY c LIMIT 1;
      IF v_code IS NULL THEN
        RAISE EXCEPTION 'NO_FREE_DEVICE_CODE' USING ERRCODE = '23505';
      END IF;
    END IF;
    INSERT INTO pos.devices (id, store_id, code, name, app_version)
    VALUES (p_device_id, st.id, v_code, COALESCE(NULLIF(trim(p_device_name), ''), 'Counter ' || v_code), p_app_version)
    RETURNING * INTO dev;
  END IF;

  RETURN jsonb_build_object('store_id', st.id, 'store_name', st.name, 'device_id', dev.id, 'device_code', dev.code,
                            'auth_user_id', dev.auth_user_id);
END $$;

-- Bind the device identity (auth.users.id) created by the edge function to the device row.
CREATE FUNCTION public.admin_bind_device(p_device_id uuid, p_auth_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, pg_temp AS $$
BEGIN
  UPDATE pos.devices SET auth_user_id = p_auth_user, registered_at = now() WHERE id = p_device_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DEVICE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.admin_claim_device(uuid, uuid, text, uuid, text, text, text),
  public.admin_bind_device(uuid, uuid) FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.admin_claim_device(uuid, uuid, text, uuid, text, text, text),
      public.admin_bind_device(uuid, uuid) TO service_role;
  END IF;
END $$;

-- ============================================================================
-- Migration: 20261109000400_erasure_wins.sql
-- ============================================================================
-- GayanShop POS â€” fix for Block 3.2 (found by the Block 3.4 client tests): an erasure wins over any concurrent
-- edit, whichever is newer (doc Â§6.3). sync_push already refused to re-populate an erased customer, but an
-- erasure older than the cloud's copy was dropped as a stale write, so the customer's phone and name stayed
-- in the cloud and on other counters. A pushed erasure now always applies.

-- The whole-row upsert without the last-write-wins guard (an erasure only).
CREATE FUNCTION pos.upsert_force(tbl text, pk text[], r jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE cols text[] := pos.cols(tbl);
BEGIN
  EXECUTE format(
    'INSERT INTO pos.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::pos.%1$I, $1)
     ON CONFLICT (%3$s) DO UPDATE SET (%2$s) = ROW(%4$s)',
    tbl,
    (SELECT string_agg(quote_ident(c), ', ') FROM unnest(cols) c),
    (SELECT string_agg(quote_ident(c), ', ') FROM unnest(pk) c),
    (SELECT string_agg('EXCLUDED.' || quote_ident(c), ', ') FROM unnest(cols) c))
  USING r;
END $$;
REVOKE ALL ON FUNCTION pos.upsert_force(text, text[], jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pos.upsert_force(text, text[], jsonb) TO pos_sync;

-- Apply one upsert. Raises P0001 'CODE: detail' to reject it.
CREATE OR REPLACE FUNCTION pos.apply_row(p_store uuid, p_dev uuid, tbl text, r jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  meta pos.synced_tables;
  cur jsonb;
  inc_at timestamptz;
  inc_dev uuid;
  bad_status_change boolean;
  rank_old int;
  rank_new int;
  is_new_audit boolean;
  had_owner boolean;
  erasing boolean;
  d pos.devices;
BEGIN
  SELECT * INTO meta FROM pos.synced_tables WHERE name = tbl;
  IF NOT FOUND THEN PERFORM pos.reject('UNKNOWN_TABLE', tbl); END IF;
  IF jsonb_typeof(r) IS DISTINCT FROM 'object' THEN PERFORM pos.reject('BAD_ROW'); END IF;
  IF (r ->> 'store_id')::uuid IS DISTINCT FROM p_store THEN PERFORM pos.reject('STORE_MISMATCH'); END IF;

  IF meta.kind = 'insert_only' THEN
    IF (r ->> 'device_id')::uuid IS DISTINCT FROM p_dev THEN PERFORM pos.reject('DEVICE_MISMATCH'); END IF;
    is_new_audit := pos.insert_ignore(tbl, r) AND tbl = 'audit_logs';
    -- The audit chain (Â§6.3): a row that does not extend this device's chain is still stored â€” losing audit
    -- rows would be worse â€” but the device is flagged.
    IF is_new_audit THEN
      SELECT * INTO d FROM pos.devices WHERE id = p_dev FOR UPDATE;
      IF (r ->> 'device_seq')::bigint <> d.last_audit_seq + 1 OR (r ->> 'prev_hash') <> d.last_audit_hash THEN
        UPDATE pos.devices SET chain_broken_at = COALESCE(chain_broken_at, now()),
                               chain_broken_seq = COALESCE(chain_broken_seq, (r ->> 'device_seq')::bigint)
        WHERE id = p_dev;
      END IF;
      IF (r ->> 'device_seq')::bigint > d.last_audit_seq THEN
        UPDATE pos.devices SET last_audit_seq = (r ->> 'device_seq')::bigint, last_audit_hash = r ->> 'hash'
        WHERE id = p_dev;
      END IF;
    END IF;
    RETURN;
  END IF;

  IF (r ->> 'updated_by_device')::uuid IS DISTINCT FROM p_dev THEN PERFORM pos.reject('DEVICE_MISMATCH'); END IF;

  IF meta.kind = 'order' THEN
    -- Orders: sealed rows only; inserted once; the only later change is completed â†’ voided by the selling
    -- device (the state-machine trigger re-checks every immutable field).
    IF (r ->> 'device_id')::uuid IS DISTINCT FROM p_dev THEN PERFORM pos.reject('DEVICE_MISMATCH'); END IF;
    IF r ->> 'status' NOT IN ('completed', 'voided') THEN PERFORM pos.reject('ORDER_NOT_SEALED', r ->> 'status'); END IF;
    SELECT to_jsonb(o) INTO cur FROM pos.orders o WHERE o.id = (r ->> 'id')::uuid;
    IF cur IS NULL THEN
      PERFORM pos.insert_ignore('orders', r);
    ELSIF cur ->> 'status' = 'completed' AND r ->> 'status' = 'voided' THEN
      BEGIN
        EXECUTE format('UPDATE pos.orders o SET (%1$s) = (SELECT %1$s FROM jsonb_populate_record(NULL::pos.orders, $1))
                        WHERE o.id = $2',
          (SELECT string_agg(quote_ident(c), ', ') FROM unnest(pos.cols('orders')) c))
        USING r, (r ->> 'id')::uuid;
      EXCEPTION WHEN check_violation THEN
        PERFORM pos.reject('ORDER_IMMUTABLE', SQLERRM);
      END;
    END IF;
    -- Same status again, or a completed snapshot after the void: nothing to change.
    RETURN;
  END IF;

  -- Last-write-wins tables.
  inc_at := (r ->> 'updated_at')::timestamptz;
  inc_dev := (r ->> 'updated_by_device')::uuid;
  EXECUTE format('SELECT to_jsonb(x) FROM pos.%I x WHERE %s', tbl,
    CASE WHEN tbl = 'store_settings' THEN 'x.store_id = ($1 ->> ''store_id'')::uuid AND x.key = $1 ->> ''key'''
         ELSE 'x.id = ($1 ->> ''id'')::uuid' END)
  INTO cur USING r;
  -- An erasure wins over any concurrent edit, whichever is newer (Â§6.3).
  erasing := tbl = 'customers' AND cur IS NOT NULL AND r ->> 'erased_at' IS NOT NULL AND cur ->> 'erased_at' IS NULL;
  IF NOT erasing AND cur IS NOT NULL AND NOT pos.is_newer(inc_at, inc_dev, (cur ->> 'updated_at')::timestamptz,
                                                        (cur ->> 'updated_by_device')::uuid) THEN
    RETURN;                                          -- stale: the newer row stays
  END IF;

  IF tbl = 'batches' AND cur IS NOT NULL THEN
    -- Status moves forward only (draft â†’ received â†’ closed), except an audited reopen of a received batch
    -- that has no movement besides its intake (doc Â§6.3).
    rank_old := array_position(ARRAY['draft','received','closed'], cur ->> 'status');
    rank_new := array_position(ARRAY['draft','received','closed'], r ->> 'status');
    IF rank_new < rank_old THEN
      bad_status_change := NOT (cur ->> 'status' = 'received' AND r ->> 'status' = 'draft')
        OR EXISTS (SELECT 1 FROM pos.stock_movements m JOIN pos.batch_items bi ON bi.id = m.batch_item_id
                   WHERE bi.batch_id = (r ->> 'id')::uuid AND m.reason NOT IN ('batch_intake','batch_reopen'));
      IF bad_status_change THEN
        PERFORM pos.reject('BATCH_STATUS_BACKWARDS', (cur ->> 'status') || ' â†’ ' || (r ->> 'status'));
      END IF;
    END IF;
  ELSIF tbl = 'batch_items' AND cur IS NOT NULL THEN
    IF ((r ->> 'unit_cost')::bigint <> (cur ->> 'unit_cost')::bigint
        OR (r ->> 'qty_received')::bigint <> (cur ->> 'qty_received')::bigint)
       AND (SELECT b.status FROM pos.batches b WHERE b.id = (cur ->> 'batch_id')::uuid) <> 'draft' THEN
      PERFORM pos.reject('COST_LOCKED', 'batch item cost/qty locked after receive');
    END IF;
  ELSIF tbl = 'customers' AND cur IS NOT NULL THEN
    -- An erasure wins over any concurrent edit.
    IF cur ->> 'erased_at' IS NOT NULL AND r ->> 'erased_at' IS NULL THEN
      RETURN;
    END IF;
  ELSIF tbl = 'products' THEN
    -- Two counters registered the same barcode offline: never a rejection (a sale must not fail over it).
    -- Park the incoming product as inactive + barcode_conflict, stamped by SYSTEM so it returns to its
    -- origin too; the owner resolves it in "Barcode conflicts".
    IF (r ->> 'is_active')::int = 1 AND r ->> 'barcode' IS NOT NULL AND r ->> 'deleted_at' IS NULL
       AND EXISTS (SELECT 1 FROM pos.products p
                   WHERE p.store_id = p_store AND p.barcode = r ->> 'barcode' AND p.id <> (r ->> 'id')::uuid
                     AND p.is_active AND p.deleted_at IS NULL) THEN
      r := r || jsonb_build_object(
        'is_active', 0, 'barcode_conflict', 1, 'updated_by_device', pos.system_device(),
        'updated_at', pos.ts(GREATEST(date_trunc('milliseconds', now()),
                                      inc_at + interval '1 millisecond',
                                      COALESCE((cur ->> 'updated_at')::timestamptz, inc_at) + interval '1 millisecond')));
    END IF;
  END IF;

  -- The owner invariant (Â§6.3): a change that leaves the store without an active Owner is rejected. Only a
  -- change that removes the last one counts; while a store is first being seeded there is none yet.
  had_owner := tbl IN ('staff', 'roles') AND pos.has_active_owner(p_store);
  BEGIN
    IF erasing THEN
      PERFORM pos.upsert_force(tbl, meta.pk, r);
    ELSE
      PERFORM pos.upsert_lww(tbl, meta.pk, r);
    END IF;
  EXCEPTION WHEN check_violation THEN
    PERFORM pos.reject(CASE WHEN tbl = 'batch_items' THEN 'COST_LOCKED'
                            WHEN tbl = 'cash_sessions' THEN 'SESSION_CLOSED' ELSE 'CHECK' END, SQLERRM);
  END;
  IF had_owner AND NOT pos.has_active_owner(p_store) THEN
    PERFORM pos.reject('OWNER_INVARIANT', 'the store must keep an active Owner');
  END IF;
END $$;

-- ============================================================================
-- Migration: 20261109000500_chaos_fixes.sql
-- ============================================================================
-- GayanShop POS â€” Block 3.6: fixes the chaos suite found against the real stack.
--
-- 1. A row written twice by one device within the same millisecond (an ad-hoc purchase creates its batch and
--    receives it in one transaction) reached sync_push as two snapshots with the same (updated_at,
--    updated_by_device); last-write-wins kept the first and dropped the second as stale. One device's changes
--    always arrive in order, so on a timestamp tie the later snapshot from the same device wins.
CREATE OR REPLACE FUNCTION pos.is_newer(new_at timestamptz, new_dev uuid, old_at timestamptz, old_dev uuid)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT new_at > old_at OR (new_at = old_at AND new_dev >= old_dev)
$$;

-- 2. A checkout token dedupes retries of one cart on one counter; the cloud made it unique across every
--    store, so two stores that happened to share a token could not both keep their order. Scoped per store.
DROP INDEX pos.ux_orders_checkout_token;
CREATE UNIQUE INDEX ux_orders_checkout_token ON pos.orders(store_id, checkout_token);

-- 3. Found while scripting the concurrent-owner-demotion test: a refused change
-- must not leave the counter that made it disagreeing with the cloud. When sync_push rejects a change to a
-- mutable row (an owner demotion that would leave no Owner, a cost change on a received layer, â€¦), the cloud's
-- current row is re-stamped with a new server_seq, so every counter, the refusing one included, pulls the
-- authoritative version; the terminal lets it replace the local change the cloud refused (its op is dead and
-- shown in Settings â†’ Sync). Doc Â§6.3.

CREATE FUNCTION pos.resend_current(p_store uuid, tbl text, r jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE kind text;
BEGIN
  SELECT st.kind INTO kind FROM pos.synced_tables st WHERE st.name = tbl;
  IF kind IS DISTINCT FROM 'lww' OR jsonb_typeof(r) IS DISTINCT FROM 'object' THEN
    RETURN;
  END IF;
  IF tbl = 'store_settings' THEN
    UPDATE pos.store_settings SET version = version WHERE store_id = p_store AND key = r ->> 'key';
  ELSE
    EXECUTE format('UPDATE pos.%I SET version = version WHERE store_id = $1 AND id = ($2 ->> ''id'')::uuid', tbl)
    USING p_store, r;
  END IF;
EXCEPTION WHEN others THEN
  -- Re-sending is a courtesy; it never turns a rejection into an error.
  RETURN;
END $$;
REVOKE ALL ON FUNCTION pos.resend_current(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pos.resend_current(uuid, text, jsonb) TO pos_sync;

CREATE OR REPLACE FUNCTION public.sync_push(device_id uuid, ops jsonb, app_version text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pos, pg_temp AS $$
#variable_conflict use_column
DECLARE
  me record;
  op jsonb;
  v_op_id uuid;
  prior pos.processed_ops;
  results jsonb := '[]'::jsonb;
  reason text;
BEGIN
  SELECT * INTO me FROM pos.require_device();
  IF sync_push.device_id IS DISTINCT FROM me.device_id THEN
    RAISE EXCEPTION 'DEVICE_MISMATCH' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(ops) IS DISTINCT FROM 'array' OR jsonb_array_length(ops) > 500 THEN
    RAISE EXCEPTION 'BAD_BATCH' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(me.store_id::text));

  FOR op IN SELECT value FROM jsonb_array_elements(ops) LOOP
    BEGIN
      v_op_id := (op ->> 'op_id')::uuid;
    EXCEPTION WHEN others THEN
      results := results || jsonb_build_array(jsonb_build_object('op_id', op -> 'op_id', 'status', 'rejected',
                                                                 'reason', 'BAD_OP_ID'));
      CONTINUE;
    END;
    SELECT * INTO prior FROM pos.processed_ops WHERE op_id = v_op_id;
    IF FOUND THEN
      results := results || jsonb_build_array(jsonb_build_object('op_id', v_op_id, 'status', prior.result,
                                                                 'reason', prior.reason));
      CONTINUE;
    END IF;
    BEGIN
      IF op ->> 'op' IS DISTINCT FROM 'upsert' THEN PERFORM pos.reject('UNSUPPORTED_OP', op ->> 'op'); END IF;
      PERFORM pos.apply_row(me.store_id, me.device_id, op ->> 'table', op -> 'row');
      INSERT INTO pos.processed_ops (op_id, store_id, device_id, table_name, result)
      VALUES (v_op_id, me.store_id, me.device_id, COALESCE(op ->> 'table', '?'), 'ok');
      results := results || jsonb_build_array(jsonb_build_object('op_id', v_op_id, 'status', 'ok'));
    EXCEPTION
      WHEN foreign_key_violation THEN
        results := results || jsonb_build_array(jsonb_build_object('op_id', v_op_id, 'status', 'retry',
                                                                   'reason', 'PARENT_MISSING: ' || SQLERRM));
      WHEN others THEN
        reason := left(CASE WHEN SQLSTATE = 'P0001' THEN SQLERRM ELSE SQLSTATE || ': ' || SQLERRM END, 500);
        INSERT INTO pos.processed_ops (op_id, store_id, device_id, table_name, result, reason)
        VALUES (v_op_id, me.store_id, me.device_id, COALESCE(op ->> 'table', '?'), 'rejected', reason);
        PERFORM pos.resend_current(me.store_id, op ->> 'table', op -> 'row');
        results := results || jsonb_build_array(jsonb_build_object('op_id', v_op_id, 'status', 'rejected',
                                                                   'reason', reason));
    END;
  END LOOP;

  UPDATE pos.devices d SET last_seen_at = now(), app_version = COALESCE(sync_push.app_version, d.app_version)
  WHERE d.id = me.device_id;
  RETURN jsonb_build_object('results', results);
END $$;

-- ============================================================================
-- Migration: 20261110000100_health_audit_head.sql
-- ============================================================================
-- GayanShop POS â€” Block 4.1: sync_health also reports the calling device's audit chain head as the cloud
-- knows it (devices.last_audit_seq / last_audit_hash). A counter restoring a backup online pulls its own
-- post-backup rows back, then checks that its chain ends exactly where the cloud's does before it writes
-- another audit row (doc Â§8 Phase 4, restore recovery step 3).
CREATE OR REPLACE FUNCTION public.sync_health() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pos, pg_temp AS $$
DECLARE me record; d pos.devices;
BEGIN
  SELECT * INTO me FROM pos.require_device();
  SELECT * INTO d FROM pos.devices WHERE id = me.device_id;
  RETURN jsonb_build_object('ok', true, 'server_time', pos.ts(now()), 'store_id', me.store_id,
    'device_id', me.device_id, 'device_code', d.code,
    'last_audit_seq', d.last_audit_seq, 'last_audit_hash', d.last_audit_hash,
    'chain_broken', COALESCE((SELECT jsonb_agg(jsonb_build_object('device_code', x.code, 'at', pos.ts(x.chain_broken_at),
                                                                   'seq', x.chain_broken_seq) ORDER BY x.code)
                              FROM pos.devices x WHERE x.store_id = me.store_id AND x.chain_broken_at IS NOT NULL),
                             '[]'::jsonb));
END $$;

-- ============================================================================
-- Migration: 20261118000100_salesperson.sql
-- ============================================================================
-- Mirror of SQLite migration 0004 (who made the sale): staff.staff_no and orders.sold_by.
-- staff_no is only indexed, not unique, here: two counters could each hand out the next free number while
-- offline, and a unique violation would wedge a terminal's push queue. The owner fixes a clash in Staff.
ALTER TABLE pos.staff ADD COLUMN staff_no integer CHECK (staff_no IS NULL OR staff_no > 0);
CREATE INDEX ix_staff_no ON pos.staff(store_id, staff_no) WHERE staff_no IS NOT NULL;
ALTER TABLE pos.orders ADD COLUMN sold_by uuid REFERENCES pos.staff(id);

CREATE OR REPLACE FUNCTION pos.orders_state_machine() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (OLD.status = 'completed' AND NEW.status = 'voided'
      AND NEW.id = OLD.id AND NEW.store_id = OLD.store_id AND NEW.device_id = OLD.device_id
      AND NEW.cash_session_id = OLD.cash_session_id
      AND NEW.receipt_no = OLD.receipt_no AND NEW.checkout_token = OLD.checkout_token
      AND NEW.staff_id = OLD.staff_id AND NEW.sold_by IS NOT DISTINCT FROM OLD.sold_by
      AND NEW.approved_by IS NOT DISTINCT FROM OLD.approved_by
      AND NEW.customer_id IS NOT DISTINCT FROM OLD.customer_id
      AND NEW.line_count = OLD.line_count AND NEW.item_count = OLD.item_count
      AND NEW.gross_sales = OLD.gross_sales AND NEW.discount_total = OLD.discount_total
      AND NEW.net_sales = OLD.net_sales AND NEW.tax_total = OLD.tax_total AND NEW.rounding = OLD.rounding
      AND NEW.grand_total = OLD.grand_total AND NEW.paid_total = OLD.paid_total AND NEW.change_due = OLD.change_due
      AND NEW.cost_total = OLD.cost_total AND NEW.quick_sale_net = OLD.quick_sale_net
      AND NEW.unknown_cost_net = OLD.unknown_cost_net
      AND NEW.business_date = OLD.business_date AND NEW.completed_at = OLD.completed_at
      AND NEW.updated_by_device = OLD.device_id) THEN
    RAISE EXCEPTION 'orders: illegal state transition or mutation of a sold order' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- ============================================================================
-- Migration: 20261120000100_exchanges.sql
-- ============================================================================
-- Mirror of SQLite migration 0005 (item-for-item exchanges, decision #26): an exchange is an ordinary sale of the
-- replacement goods (`orders.exchange_credit > 0`) plus insert-only `order_returns` rows naming the returned lines
-- of earlier orders. Returned goods come back as `return` stock movements mirroring the original sale slices.
-- `paid_total = grand_total` still holds: the credit counts as paid; payments cover `grand_total âˆ’ exchange_credit`.
-- There is never a cash refund or a credit note. Older terminals that push orders without the new columns get
-- the defaults (0 / NULL), so this migration is safe to deploy before every counter is updated.

-- â•â•â•â•â•â•â•â•â• orders: the exchange header â•â•â•â•â•â•â•â•â•
ALTER TABLE pos.orders
  ADD COLUMN exchange_credit bigint NOT NULL DEFAULT 0 CHECK (exchange_credit >= 0),
  ADD COLUMN returned_items bigint NOT NULL DEFAULT 0 CHECK (returned_items >= 0),
  ADD COLUMN returned_gross bigint NOT NULL DEFAULT 0 CHECK (returned_gross >= 0),
  ADD COLUMN returned_discount bigint NOT NULL DEFAULT 0 CHECK (returned_discount >= 0),
  ADD COLUMN returned_net bigint NOT NULL DEFAULT 0 CHECK (returned_net >= 0),
  ADD COLUMN returned_tax bigint NOT NULL DEFAULT 0 CHECK (returned_tax >= 0),
  ADD COLUMN returned_cost bigint NOT NULL DEFAULT 0 CHECK (returned_cost >= 0),
  ADD COLUMN late_approved_by uuid REFERENCES pos.staff(id),   -- EXCHANGE_PROCESS / EXCHANGE_LATE approver
  ADD CONSTRAINT orders_exchange_credit_within_total CHECK (exchange_credit <= grand_total);
CREATE INDEX ix_orders_exchange ON pos.orders(store_id, business_date) WHERE exchange_credit > 0;

-- A terminal that predates exchanges pushes order rows without the new columns, which arrive as NULL. This
-- trigger runs before every other BEFORE trigger on the table (name order) and turns them into the defaults (an
-- insert) or leaves them as they were (the void transition), so a counter that has not been updated yet keeps
-- syncing. An updated counter always sends every column.
CREATE FUNCTION pos.orders_exchange_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.exchange_credit := COALESCE(NEW.exchange_credit, 0);
    NEW.returned_items := COALESCE(NEW.returned_items, 0);
    NEW.returned_gross := COALESCE(NEW.returned_gross, 0);
    NEW.returned_discount := COALESCE(NEW.returned_discount, 0);
    NEW.returned_net := COALESCE(NEW.returned_net, 0);
    NEW.returned_tax := COALESCE(NEW.returned_tax, 0);
    NEW.returned_cost := COALESCE(NEW.returned_cost, 0);
  ELSE
    NEW.exchange_credit := COALESCE(NEW.exchange_credit, OLD.exchange_credit);
    NEW.returned_items := COALESCE(NEW.returned_items, OLD.returned_items);
    NEW.returned_gross := COALESCE(NEW.returned_gross, OLD.returned_gross);
    NEW.returned_discount := COALESCE(NEW.returned_discount, OLD.returned_discount);
    NEW.returned_net := COALESCE(NEW.returned_net, OLD.returned_net);
    NEW.returned_tax := COALESCE(NEW.returned_tax, OLD.returned_tax);
    NEW.returned_cost := COALESCE(NEW.returned_cost, OLD.returned_cost);
    NEW.late_approved_by := COALESCE(NEW.late_approved_by, OLD.late_approved_by);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_orders_0_exchange_defaults BEFORE INSERT OR UPDATE ON pos.orders
  FOR EACH ROW EXECUTE FUNCTION pos.orders_exchange_defaults();

-- STRUCTURAL: completed â†’ voided stays the only change; the exchange columns are as immutable as the totals.
CREATE OR REPLACE FUNCTION pos.orders_state_machine() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (OLD.status = 'completed' AND NEW.status = 'voided'
      AND NEW.id = OLD.id AND NEW.store_id = OLD.store_id AND NEW.device_id = OLD.device_id
      AND NEW.cash_session_id = OLD.cash_session_id
      AND NEW.receipt_no = OLD.receipt_no AND NEW.checkout_token = OLD.checkout_token
      AND NEW.staff_id = OLD.staff_id AND NEW.sold_by IS NOT DISTINCT FROM OLD.sold_by
      AND NEW.approved_by IS NOT DISTINCT FROM OLD.approved_by
      AND NEW.late_approved_by IS NOT DISTINCT FROM OLD.late_approved_by
      AND NEW.customer_id IS NOT DISTINCT FROM OLD.customer_id
      AND NEW.line_count = OLD.line_count AND NEW.item_count = OLD.item_count
      AND NEW.gross_sales = OLD.gross_sales AND NEW.discount_total = OLD.discount_total
      AND NEW.net_sales = OLD.net_sales AND NEW.tax_total = OLD.tax_total AND NEW.rounding = OLD.rounding
      AND NEW.grand_total = OLD.grand_total AND NEW.paid_total = OLD.paid_total AND NEW.change_due = OLD.change_due
      AND NEW.exchange_credit = OLD.exchange_credit AND NEW.returned_items = OLD.returned_items
      AND NEW.returned_gross = OLD.returned_gross AND NEW.returned_discount = OLD.returned_discount
      AND NEW.returned_net = OLD.returned_net AND NEW.returned_tax = OLD.returned_tax
      AND NEW.returned_cost = OLD.returned_cost
      AND NEW.cost_total = OLD.cost_total AND NEW.quick_sale_net = OLD.quick_sale_net
      AND NEW.unknown_cost_net = OLD.unknown_cost_net
      AND NEW.business_date = OLD.business_date AND NEW.completed_at = OLD.completed_at
      AND NEW.updated_by_device = OLD.device_id) THEN
    RAISE EXCEPTION 'orders: illegal state transition or mutation of a sold order' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- â•â•â•â•â•â•â•â•â• order_returns (append-only) â•â•â•â•â•â•â•â•â•
CREATE TABLE pos.order_returns (
  id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES pos.stores(id), device_id uuid NOT NULL,
  order_id uuid NOT NULL REFERENCES pos.orders(id),              -- the exchange (replacement) order
  source_item_id uuid NOT NULL REFERENCES pos.order_items(id),   -- the returned line of an earlier order
  qty bigint NOT NULL CHECK (qty > 0),
  line_gross bigint NOT NULL CHECK (line_gross >= 0),
  line_discount bigint NOT NULL CHECK (line_discount >= 0),
  line_total bigint NOT NULL CHECK (line_total >= 0),            -- credited: what the customer paid for these units
  line_net bigint NOT NULL CHECK (line_net >= 0),
  tax_amount bigint NOT NULL CHECK (tax_amount >= 0),
  cost_total bigint NOT NULL CHECK (cost_total >= 0),
  created_at timestamptz NOT NULL,
  server_seq bigint NOT NULL, server_received_at timestamptz NOT NULL DEFAULT now(),
  CHECK (line_total = line_gross - line_discount),
  UNIQUE (order_id, source_item_id)
);
CREATE INDEX ix_returns_source ON pos.order_returns(source_item_id);

-- Registered after the payments so a pull applies the exchange order, its payments, then its returns.
INSERT INTO pos.synced_tables (name, kind, pk, apply_order) VALUES ('order_returns', 'insert_only', '{id}', 19);

-- The same per-table plumbing the schema migration gives every synced table (insert_only branch).
CREATE TRIGGER trg_order_returns_server_seq BEFORE INSERT OR UPDATE ON pos.order_returns
  FOR EACH ROW EXECUTE FUNCTION pos.stamp_server_seq();
CREATE INDEX ix_order_returns_cursor ON pos.order_returns (store_id, server_seq);
ALTER TABLE pos.order_returns ENABLE ROW LEVEL SECURITY;
CREATE POLICY order_returns_select ON pos.order_returns FOR SELECT TO pos_sync
  USING (store_id = pos.claim_store_id());
CREATE POLICY order_returns_insert ON pos.order_returns FOR INSERT TO pos_sync
  WITH CHECK (store_id = pos.claim_store_id());
CREATE TRIGGER trg_order_returns_append_only BEFORE UPDATE OR DELETE ON pos.order_returns
  FOR EACH ROW EXECUTE FUNCTION pos.reject_change();
REVOKE ALL ON pos.order_returns FROM anon, authenticated, PUBLIC;
GRANT SELECT, INSERT ON pos.order_returns TO pos_sync;

-- â•â•â•â•â•â•â•â•â• stock_movements: the 'return' reason â•â•â•â•â•â•â•â•â•
-- Three checks name the reasons: the reason list, and the tie between sale/void and order_item_id. Dropped by
-- definition (their generated names are not stable) and recreated with 'return' alongside 'sale' and 'void'.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'pos.stock_movements'::regclass AND contype = 'c'
             AND (pg_get_constraintdef(oid) LIKE '%batch_intake%'
                  OR pg_get_constraintdef(oid) LIKE '%order_item_id IS NOT NULL%') LOOP
    EXECUTE format('ALTER TABLE pos.stock_movements DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE pos.stock_movements
  ADD CONSTRAINT stock_movements_reason_check CHECK (reason IN ('batch_intake','batch_reopen','sale','void','return',
                                                                 'damage','count_correction','adjustment')),
  ADD CONSTRAINT stock_movements_order_item_tie CHECK ((reason IN ('sale','void','return')) = (order_item_id IS NOT NULL)),
  -- A return puts goods back: positive quantity, revenue reversed (â‰¤ 0), and it names the exchange order.
  ADD CONSTRAINT stock_movements_return_shape CHECK (reason <> 'return'
    OR (qty_delta > 0 AND revenue_net <= 0 AND ref_id IS NOT NULL));

-- â•â•â•â•â•â•â•â•â• derived views: sold figures and sales are net of returns â•â•â•â•â•â•â•â•â•
CREATE OR REPLACE VIEW pos.batch_item_stock WITH (security_invoker = true) AS
SELECT bi.store_id, bi.id AS batch_item_id, bi.batch_id, bi.product_id,
  COALESCE(SUM(m.qty_delta) FILTER (WHERE m.reason IN ('batch_intake','batch_reopen')), 0)::bigint AS received_qty,
  COALESCE(SUM(m.qty_delta), 0)::bigint AS on_hand,
  COALESCE(SUM(-m.qty_delta) FILTER (WHERE m.reason IN ('sale','void','return')), 0)::bigint AS sold_qty,
  COALESCE(SUM(m.revenue_net) FILTER (WHERE m.reason IN ('sale','void','return')), 0)::bigint AS sold_revenue,
  COALESCE(SUM(-m.qty_delta * m.unit_cost) FILTER (WHERE m.reason IN ('sale','void','return')), 0)::bigint AS sold_cost,
  COALESCE(SUM(-m.qty_delta) FILTER (WHERE m.reason IN ('damage','count_correction','adjustment')), 0)::bigint
    AS written_off_qty,
  COALESCE(SUM(-m.qty_delta * m.unit_cost) FILTER (WHERE m.reason IN ('damage','count_correction','adjustment')), 0)::bigint
    AS written_off_cost
FROM pos.batch_items bi JOIN pos.stock_movements m ON m.batch_item_id = bi.id
GROUP BY bi.store_id, bi.id, bi.batch_id, bi.product_id;

-- Existing columns keep their names and types (their sums now net out returned goods); the exchange figures are
-- appended.
CREATE OR REPLACE VIEW pos.daily_sales_summary WITH (security_invoker = true) AS
SELECT store_id, business_date, device_id,
  COUNT(*) FILTER (WHERE status = 'completed')::bigint AS sales_count,
  COUNT(*) FILTER (WHERE status = 'voided')::bigint AS void_count,
  COALESCE(SUM(grand_total) FILTER (WHERE status = 'voided'), 0)::bigint AS void_value,
  COALESCE(SUM(gross_sales - returned_gross) FILTER (WHERE status = 'completed'), 0)::bigint AS gross_sales,
  COALESCE(SUM(discount_total - returned_discount) FILTER (WHERE status = 'completed'), 0)::bigint AS discounts,
  COALESCE(SUM(net_sales - returned_net) FILTER (WHERE status = 'completed'), 0)::bigint AS net_sales,
  COALESCE(SUM(tax_total - returned_tax) FILTER (WHERE status = 'completed'), 0)::bigint AS tax_total,
  COALESCE(SUM(cost_total - returned_cost) FILTER (WHERE status = 'completed'), 0)::bigint AS cogs,
  COALESCE(SUM(quick_sale_net) FILTER (WHERE status = 'completed'), 0)::bigint AS quick_sale_net,
  COALESCE(SUM(unknown_cost_net) FILTER (WHERE status = 'completed'), 0)::bigint AS unknown_cost_net,
  COUNT(*) FILTER (WHERE status = 'completed' AND customer_id IS NOT NULL)::bigint AS customer_orders,
  COUNT(*) FILTER (WHERE status = 'completed' AND exchange_credit > 0)::bigint AS exchange_count,
  COALESCE(SUM(exchange_credit) FILTER (WHERE status = 'completed'), 0)::bigint AS exchange_credit,
  COALESCE(SUM(returned_items) FILTER (WHERE status = 'completed'), 0)::bigint AS returned_items
FROM pos.orders GROUP BY store_id, business_date, device_id;

CREATE OR REPLACE VIEW pos.customer_stats WITH (security_invoker = true) AS
SELECT o.store_id, o.customer_id, COUNT(*)::bigint AS visit_count,
  SUM(o.grand_total - o.exchange_credit)::bigint AS total_spend, SUM(o.net_sales - o.returned_net)::bigint AS total_net,
  MIN(o.business_date) AS first_visit_date, MAX(o.business_date) AS last_visit_date
FROM pos.orders o WHERE o.status = 'completed' AND o.customer_id IS NOT NULL
GROUP BY o.store_id, o.customer_id;

-- ============================================================================
-- Shared SKU support (matches local SQLite migration 0006)
-- ============================================================================
DROP INDEX IF EXISTS pos.ux_products_sku;
CREATE INDEX IF NOT EXISTS ix_products_sku ON pos.products(store_id, sku) WHERE sku IS NOT NULL AND deleted_at IS NULL;
