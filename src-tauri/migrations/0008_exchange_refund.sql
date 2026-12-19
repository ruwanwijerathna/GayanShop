-- Allow exchanges where the replacement goods are worth less than the returned goods,
-- refunding the difference from the cash drawer (recorded as a `pay_out` cash movement).

DROP TRIGGER trg_orders_seal_verify;

CREATE TRIGGER trg_orders_seal_verify BEFORE UPDATE OF status ON orders
WHEN (SELECT applying FROM sync_ctx WHERE id = 1) = 0 AND OLD.status = 'pending' AND NEW.status = 'completed' BEGIN
  SELECT RAISE(ABORT, 'seal: cash session must be open on this device')
  WHERE (SELECT status FROM cash_sessions WHERE id = NEW.cash_session_id AND device_id = NEW.device_id) IS NOT 'open';
  SELECT RAISE(ABORT, 'seal: cashier must be an active staff member')
  WHERE (SELECT is_active FROM v_staff_effective WHERE staff_id = NEW.staff_id) IS NOT 1;
  SELECT RAISE(ABORT, 'seal: line_count / item_count mismatch')
  WHERE NEW.line_count <> (SELECT COUNT(*) FROM order_items WHERE order_id = NEW.id)
     OR NEW.item_count <> (SELECT COALESCE(SUM(qty), 0) FROM order_items WHERE order_id = NEW.id);
  SELECT RAISE(ABORT, 'seal: header totals do not equal the sum of lines')
  WHERE NEW.gross_sales      <> (SELECT COALESCE(SUM(line_gross), 0) FROM order_items WHERE order_id = NEW.id)
     OR NEW.discount_total   <> (SELECT COALESCE(SUM(line_discount + order_discount_share), 0) FROM order_items WHERE order_id = NEW.id)
     OR NEW.net_sales        <> (SELECT COALESCE(SUM(line_net), 0) FROM order_items WHERE order_id = NEW.id)
     OR NEW.tax_total        <> (SELECT COALESCE(SUM(tax_amount), 0) FROM order_items WHERE order_id = NEW.id)
     OR NEW.cost_total       <> (SELECT COALESCE(SUM(cost_total), 0) FROM order_items WHERE order_id = NEW.id)
     OR NEW.quick_sale_net   <> (SELECT COALESCE(SUM(line_net), 0) FROM order_items WHERE order_id = NEW.id AND is_custom = 1)
     OR NEW.unknown_cost_net <> (SELECT COALESCE(SUM(line_net), 0) FROM order_items WHERE order_id = NEW.id AND cost_known = 0);
  SELECT RAISE(ABORT, 'seal: grand_total does not match lines + rounding (+ tax when exclusive)')
  WHERE NEW.grand_total <> (SELECT COALESCE(SUM(line_total), 0) FROM order_items WHERE order_id = NEW.id) + NEW.rounding
        + CASE WHEN (SELECT COALESCE(SUM(line_net), 0) FROM order_items WHERE order_id = NEW.id)
                  = (SELECT COALESCE(SUM(line_total), 0) FROM order_items WHERE order_id = NEW.id)
               THEN NEW.tax_total ELSE 0 END;
  SELECT RAISE(ABORT, 'seal: payments plus exchange credit must equal grand_total exactly; change only from cash tendered')
  WHERE MAX(0, NEW.grand_total - NEW.exchange_credit) <> (SELECT COALESCE(SUM(amount), 0) FROM order_payments WHERE order_id = NEW.id)
     OR NEW.change_due  <> (SELECT COALESCE(SUM(tendered - amount), 0) FROM order_payments WHERE order_id = NEW.id AND tendered IS NOT NULL);
  SELECT RAISE(ABORT, 'seal: stock slices must cover each tracked line exactly (qty, revenue, cost)')
  WHERE EXISTS (
    SELECT 1 FROM order_items oi JOIN products p ON p.id = oi.product_id
    WHERE oi.order_id = NEW.id AND p.track_stock = 1
      AND (oi.qty       <> -(SELECT COALESCE(SUM(qty_delta), 0)             FROM stock_movements m WHERE m.order_item_id = oi.id AND m.reason = 'sale')
        OR oi.line_net  <>  (SELECT COALESCE(SUM(revenue_net), 0)           FROM stock_movements m WHERE m.order_item_id = oi.id AND m.reason = 'sale')
        OR oi.cost_total <> (SELECT COALESCE(SUM(-qty_delta * unit_cost), 0) FROM stock_movements m WHERE m.order_item_id = oi.id AND m.reason = 'sale')));
  SELECT RAISE(ABORT, 'seal: price below list needs PRICE_OVERRIDE or an approver who holds it')
  WHERE EXISTS (
    SELECT 1 FROM order_items oi WHERE oi.order_id = NEW.id AND oi.price_overridden = 1
      AND ((SELECT perms FROM v_staff_effective WHERE staff_id = NEW.staff_id) & 4) = 0
      AND COALESCE((SELECT perms & 4 FROM v_staff_effective WHERE staff_id = oi.approved_by AND is_active = 1), 0) = 0);
  SELECT RAISE(ABORT, 'seal: discount above the cashier limit needs an approver whose limit covers it')
  WHERE EXISTS (
    SELECT 1 FROM order_items oi WHERE oi.order_id = NEW.id
      AND (oi.line_discount + oi.order_discount_share) * 10000
          > (SELECT max_discount_bp FROM v_staff_effective WHERE staff_id = NEW.staff_id) * oi.line_gross
      AND (oi.line_discount + oi.order_discount_share) * 10000
          > COALESCE((SELECT max_discount_bp FROM v_staff_effective
                      WHERE staff_id = COALESCE(oi.approved_by, NEW.approved_by) AND is_active = 1), -1) * oi.line_gross);
  SELECT RAISE(ABORT, 'seal: exchange credit and returned totals must equal the returned lines')
  WHERE NEW.exchange_credit  <> (SELECT COALESCE(SUM(line_total), 0)   FROM order_returns WHERE order_id = NEW.id)
     OR NEW.returned_items   <> (SELECT COALESCE(SUM(qty), 0)          FROM order_returns WHERE order_id = NEW.id)
     OR NEW.returned_gross   <> (SELECT COALESCE(SUM(line_gross), 0)   FROM order_returns WHERE order_id = NEW.id)
     OR NEW.returned_discount <> (SELECT COALESCE(SUM(line_discount), 0) FROM order_returns WHERE order_id = NEW.id)
     OR NEW.returned_net     <> (SELECT COALESCE(SUM(line_net), 0)     FROM order_returns WHERE order_id = NEW.id)
     OR NEW.returned_tax     <> (SELECT COALESCE(SUM(tax_amount), 0)   FROM order_returns WHERE order_id = NEW.id)
     OR NEW.returned_cost    <> (SELECT COALESCE(SUM(cost_total), 0)   FROM order_returns WHERE order_id = NEW.id);
  SELECT RAISE(ABORT, 'seal: only stock-tracked catalog lines of another completed order can be returned')
  WHERE EXISTS (
    SELECT 1 FROM order_returns r JOIN order_items oi ON oi.id = r.source_item_id JOIN orders so ON so.id = oi.order_id
    WHERE r.order_id = NEW.id
      AND (so.status <> 'completed' OR so.id = NEW.id OR oi.is_custom = 1
           OR COALESCE((SELECT track_stock FROM products p WHERE p.id = oi.product_id), 0) = 0));
  SELECT RAISE(ABORT, 'seal: returned lines must be valued at what the customer paid, prorated by unit, within the quantity sold')
  WHERE EXISTS (
    SELECT 1 FROM order_returns r JOIN order_items oi ON oi.id = r.source_item_id
    WHERE r.order_id = NEW.id
      AND (r.qty + (SELECT COALESCE(SUM(x.qty), 0) FROM order_returns x WHERE x.source_item_id = r.source_item_id AND x.order_id <> r.order_id) > oi.qty
           OR r.line_gross <> (oi.line_gross * ((SELECT COALESCE(SUM(x.qty), 0) FROM order_returns x WHERE x.source_item_id = r.source_item_id AND x.order_id <> r.order_id) + r.qty)) / oi.qty - (oi.line_gross * (SELECT COALESCE(SUM(x.qty), 0) FROM order_returns x WHERE x.source_item_id = r.source_item_id AND x.order_id <> r.order_id)) / oi.qty OR r.line_total <> (oi.line_total * ((SELECT COALESCE(SUM(x.qty), 0) FROM order_returns x WHERE x.source_item_id = r.source_item_id AND x.order_id <> r.order_id) + r.qty)) / oi.qty - (oi.line_total * (SELECT COALESCE(SUM(x.qty), 0) FROM order_returns x WHERE x.source_item_id = r.source_item_id AND x.order_id <> r.order_id)) / oi.qty
           OR r.line_net <> (oi.line_net * ((SELECT COALESCE(SUM(x.qty), 0) FROM order_returns x WHERE x.source_item_id = r.source_item_id AND x.order_id <> r.order_id) + r.qty)) / oi.qty - (oi.line_net * (SELECT COALESCE(SUM(x.qty), 0) FROM order_returns x WHERE x.source_item_id = r.source_item_id AND x.order_id <> r.order_id)) / oi.qty OR r.tax_amount <> (oi.tax_amount * ((SELECT COALESCE(SUM(x.qty), 0) FROM order_returns x WHERE x.source_item_id = r.source_item_id AND x.order_id <> r.order_id) + r.qty)) / oi.qty - (oi.tax_amount * (SELECT COALESCE(SUM(x.qty), 0) FROM order_returns x WHERE x.source_item_id = r.source_item_id AND x.order_id <> r.order_id)) / oi.qty
           OR r.line_discount <> r.line_gross - r.line_total));
  SELECT RAISE(ABORT, 'seal: return slices must restock exactly the returned qty, revenue and cost into the original layers')
  WHERE EXISTS (
    SELECT 1 FROM order_returns r WHERE r.order_id = NEW.id
      AND (r.qty        <>  (SELECT COALESCE(SUM(qty_delta), 0)              FROM stock_movements m WHERE m.order_item_id = r.source_item_id AND m.reason = 'return' AND m.ref_id = r.order_id)
        OR r.line_net   <> -(SELECT COALESCE(SUM(revenue_net), 0)            FROM stock_movements m WHERE m.order_item_id = r.source_item_id AND m.reason = 'return' AND m.ref_id = r.order_id)
        OR r.cost_total <>  (SELECT COALESCE(SUM(qty_delta * unit_cost), 0)  FROM stock_movements m WHERE m.order_item_id = r.source_item_id AND m.reason = 'return' AND m.ref_id = r.order_id)));
  SELECT RAISE(ABORT, 'seal: an exchange needs EXCHANGE_PROCESS or an approver who holds it')
  WHERE NEW.exchange_credit > 0
    AND COALESCE((SELECT perms & 64 FROM v_staff_effective WHERE staff_id = NEW.staff_id AND is_active = 1), 0) = 0
    AND COALESCE((SELECT perms & 64 FROM v_staff_effective WHERE staff_id = NEW.late_approved_by AND is_active = 1), 0) = 0;
  SELECT RAISE(ABORT, 'seal: an exchange after the window needs EXCHANGE_LATE (supervisor or owner)')
  WHERE EXISTS (
    SELECT 1 FROM order_returns r JOIN order_items oi ON oi.id = r.source_item_id JOIN orders so ON so.id = oi.order_id
    WHERE r.order_id = NEW.id
      AND julianday(NEW.business_date) - julianday(so.business_date)
          > COALESCE((SELECT json_extract(value, '$') FROM store_settings WHERE key = 'exchange.window_days'), 7))
    AND COALESCE((SELECT perms & 128 FROM v_staff_effective WHERE staff_id = NEW.staff_id AND is_active = 1), 0) = 0
    AND (NEW.late_approved_by IS NULL OR NEW.late_approved_by = NEW.staff_id
         OR COALESCE((SELECT perms & 128 FROM v_staff_effective WHERE staff_id = NEW.late_approved_by AND is_active = 1), 0) = 0);
END;
