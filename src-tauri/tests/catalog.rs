//! Block 1.1 — catalog behaviour: products CRUD with audit + outbox, in-store code generation, validation
//! failures, cost masking, the scanner lookup, Latin type-ahead search, and categories.

mod common;

use std::collections::BTreeMap;

use common::{BD, NOW, exec, open, scalar_i64};
use gayanshop_lib::auth::guard::Actor;
use gayanshop_lib::db::repo::WriteCtx;
use gayanshop_lib::db::repo::categories::{self, CategoryInput};
use gayanshop_lib::db::repo::products::{self, CodeChoice, ProductInput, ProductKind};
use gayanshop_lib::domain::receipt_no::is_valid_ean8;
use gayanshop_lib::error::AppError;
use serde_json::Value;
use sqlx::SqlitePool;

fn ctx() -> WriteCtx {
    WriteCtx {
        store_id: "s".into(),
        device_id: "dev1".into(),
        device_code: "T01".into(),
        now: NOW.into(),
        business_date: BD.into(),
    }
}

fn owner() -> Actor {
    Actor { staff_id: "owner".into(), approved_by: None }
}

fn input(name: &str, price: i64) -> ProductInput {
    ProductInput {
        kind: ProductKind::Standard,
        name: name.into(),
        name_si: None,
        sku: CodeChoice::None,
        barcode: CodeChoice::None,
        category_id: None,
        default_cost: Some(20_000),
        price,
        min_price: None,
        track_stock: true,
        allow_negative_stock: true,
        attributes: BTreeMap::new(),
        is_active: true,
    }
}

fn manual(v: &str) -> CodeChoice {
    CodeChoice::Manual { value: v.into() }
}

fn validation_code(e: AppError) -> String {
    match e {
        AppError::Validation { code, .. } => code,
        other => panic!("expected a validation error, got {other:?}"),
    }
}

async fn audit_rows(pool: &SqlitePool, action: &str) -> Vec<Value> {
    let rows: Vec<String> = sqlx::query_scalar("SELECT metadata FROM audit_logs WHERE action = ?1 ORDER BY device_seq")
        .bind(action)
        .fetch_all(pool)
        .await
        .unwrap();
    rows.iter().map(|m| serde_json::from_str(m).unwrap()).collect()
}

#[tokio::test]
async fn generated_codes_are_device_prefixed_sequential_and_valid() {
    let t = open().await;
    let mut a = input("Blue Bucket 10L", 45_000);
    a.sku = CodeChoice::Generate;
    a.barcode = CodeChoice::Generate;
    let a = products::create(&t.db, &ctx(), &owner(), &a, true).await.unwrap();
    assert_eq!(a.sku.as_deref(), Some("100001"));
    let a_barcode = a.barcode.clone().unwrap();
    // 8 digits: 2 + counter 1 + the SKU's sequence 00001 + EAN-8 check digit, never equal to a 6-digit SKU.
    assert_eq!(a_barcode, "21000010");
    assert!(is_valid_ean8(&a_barcode));

    let mut b = input("Red Bucket 10L", 45_000);
    b.sku = CodeChoice::Generate;
    let b = products::create(&t.db, &ctx(), &owner(), &b, true).await.unwrap();
    assert_eq!((b.sku.as_deref(), b.barcode.as_deref()), (Some("100002"), None));

    // A hand-typed code that happens to be the next number is skipped, never duplicated.
    let mut c = input("Green Bucket", 45_000);
    c.sku = manual("100003");
    products::create(&t.db, &ctx(), &owner(), &c, true).await.unwrap();
    let mut d = input("Yellow Bucket", 45_000);
    d.sku = CodeChoice::Generate;
    assert_eq!(products::create(&t.db, &ctx(), &owner(), &d, true).await.unwrap().sku.as_deref(), Some("100004"));

    // Losing the counter (reinstall/restore) never reissues a code already on a product.
    exec(t.pool(), "DELETE FROM sku_counters").await;
    let mut e = input("Black Bucket", 45_000);
    e.sku = CodeChoice::Generate;
    e.barcode = CodeChoice::Generate;
    let e = products::create(&t.db, &ctx(), &owner(), &e, true).await.unwrap();
    assert_eq!(e.sku.as_deref(), Some("100005"));
    assert!(e.barcode.unwrap().starts_with("2100005"));

    // Another counter uses its own digit (T02 → 2xxxxx), so offline counters never collide.
    let mut t02 = ctx();
    t02.device_code = "T02".into();
    let mut f = input("White Bucket", 45_000);
    f.sku = CodeChoice::Generate;
    assert_eq!(products::create(&t.db, &t02, &owner(), &f, true).await.unwrap().sku.as_deref(), Some("200001"));
}

#[tokio::test]
async fn invalid_input_is_rejected_with_specific_codes() {
    let t = open().await;
    let mut base = input("Blue Bucket", 45_000);
    base.sku = manual("bb-10");
    base.barcode = manual("4792024015103");
    let first = products::create(&t.db, &ctx(), &owner(), &base, true).await.unwrap();
    assert_eq!(first.sku.as_deref(), Some("BB-10"), "SKUs are stored upper-case");

    let cases: Vec<(ProductInput, &str)> = vec![
        (input("  ", 100), "PRODUCT_NAME_REQUIRED"),
        (input(&"x".repeat(81), 100), "PRODUCT_NAME_TOO_LONG"),
        (input("සබන්", 100), "PRODUCT_NAME_NOT_PRINTABLE"),
        (input("Soap", -1), "PRICE_INVALID"),
        (ProductInput { min_price: Some(200), ..input("Soap", 100) }, "MIN_PRICE_INVALID"),
        (ProductInput { default_cost: Some(-5), ..input("Soap", 100) }, "COST_INVALID"),
        (ProductInput { sku: manual("a@b"), ..input("Soap", 100) }, "SKU_INVALID"),
        (ProductInput { barcode: manual("4792024015108"), ..input("Soap", 100) }, "BARCODE_CHECK_DIGIT"),
        (ProductInput { barcode: manual("12"), ..input("Soap", 100) }, "BARCODE_INVALID"),
        (ProductInput { category_id: Some("nope".into()), ..input("Soap", 100) }, "CATEGORY_INVALID"),
        (
            ProductInput { attributes: BTreeMap::from([("size".into(), " ".into())]), ..input("Soap", 100) },
            "ATTRIBUTES_INVALID",
        ),
    ];
    for (bad, code) in cases {
        let err = products::create(&t.db, &ctx(), &owner(), &bad, true).await.unwrap_err();
        assert_eq!(validation_code(err), code);
    }
    assert_eq!(scalar_i64(t.pool(), "SELECT COUNT(*) FROM products").await, 1, "nothing partial was written");
    assert_eq!(scalar_i64(t.pool(), "SELECT COUNT(*) FROM audit_logs").await, 1);

    // Variants may share a manufacturer barcode or SKU (including spaces in SKU).
    let mut same_sku = ProductInput { sku: manual("bb 10"), ..input("Blue Bucket Red", 47_000) };
    same_sku.barcode = manual("4792024015110");
    let same_sku_saved = products::create(&t.db, &ctx(), &owner(), &same_sku, true).await.unwrap();
    assert_eq!(same_sku_saved.sku.as_deref(), Some("BB 10"));

    let mut dup_sku = ProductInput { sku: manual("bb 10"), ..input("Blue Bucket Green", 47_000) };
    dup_sku.barcode = manual("4792024015127");
    let dup_sku_saved = products::create(&t.db, &ctx(), &owner(), &dup_sku, true).await.unwrap();
    assert_eq!(dup_sku_saved.sku.as_deref(), Some("BB 10"));
    assert_eq!(products::lookup_code_matches(t.pool(), "s", "BB 10").await.unwrap().len(), 2);

    let twin = ProductInput { barcode: manual("4792024015103"), ..input("Blue Bucket Lime", 46_000) };
    let twin = products::create(&t.db, &ctx(), &owner(), &twin, true).await.unwrap();
    assert_eq!(twin.barcode.as_deref(), Some("4792024015103"));
    let parked = ProductInput { barcode: manual("4792024015103"), is_active: false, ..input("Old Bucket", 100) };
    let parked = products::create(&t.db, &ctx(), &owner(), &parked, true).await.unwrap();
    let reactivate = ProductInput { barcode: manual("4792024015103"), ..input("Old Bucket", 100) };
    assert!(products::update(&t.db, &ctx(), &owner(), &parked.id, &reactivate, true).await.unwrap().is_active);
}

#[tokio::test]
async fn generated_in_store_barcodes_skip_ones_already_in_use() {
    let t = open().await;
    let mut a = input("Blue Bucket", 45_000);
    a.barcode = CodeChoice::Generate;
    let a = products::create(&t.db, &ctx(), &owner(), &a, true).await.unwrap();
    // Someone typed in the barcode the next sequence number would produce.
    let digit = gayanshop_lib::domain::receipt_no::device_digit("T01").unwrap();
    let taken = gayanshop_lib::domain::receipt_no::in_store_barcode(digit, 2).unwrap();
    let squatter = ProductInput { barcode: manual(&taken), ..input("Squatter", 100) };
    products::create(&t.db, &ctx(), &owner(), &squatter, true).await.unwrap();
    let mut b = input("Red Bucket", 45_000);
    b.barcode = CodeChoice::Generate;
    let b = products::create(&t.db, &ctx(), &owner(), &b, true).await.unwrap();
    assert_ne!(b.barcode.as_deref(), Some(taken.as_str()), "skipped the code in use");
    assert_ne!(a.barcode, b.barcode);
}

#[tokio::test]
async fn the_generator_never_reuses_a_number_from_an_older_13_digit_in_store_barcode() {
    let t = open().await;
    // A product from before the 8-digit format: 2 + counter 1 + 0000000007 + check.
    let old = ProductInput { barcode: manual("2100000000074"), ..input("Old Bucket", 100) };
    products::create(&t.db, &ctx(), &owner(), &old, true).await.unwrap();
    exec(t.pool(), "DELETE FROM sku_counters").await;
    let mut next = input("New Bucket", 45_000);
    next.sku = CodeChoice::Generate;
    next.barcode = CodeChoice::Generate;
    let next = products::create(&t.db, &ctx(), &owner(), &next, true).await.unwrap();
    assert_eq!(next.sku.as_deref(), Some("100008"));
    assert!(next.barcode.as_deref().is_some_and(|b| b.len() == 8 && b.starts_with("2100008")), "{next:?}");
}

#[tokio::test]
async fn short_barcodes_go_to_every_listed_product_without_one_and_nothing_else() {
    let t = open().await;
    async fn make(t: &common::TestDb, i: ProductInput) -> products::Product {
        products::create(&t.db, &ctx(), &owner(), &i, true).await.unwrap()
    }
    let code = |seq: u32| gayanshop_lib::domain::receipt_no::in_store_barcode(1, seq).unwrap();
    // Sequence 1 is taken by a product that got both codes when it was created.
    let mut coded = input("Coded", 100);
    coded.sku = CodeChoice::Generate;
    coded.barcode = CodeChoice::Generate;
    let coded = make(&t, coded).await;
    assert_eq!(coded.barcode, Some(code(1)));
    let bare_a = make(&t, input("Bare A", 100)).await;
    let bare_b = make(&t, ProductInput { is_active: false, ..input("Bare B", 100) }).await;
    let maker = make(&t, ProductInput { barcode: manual("4792024015103"), ..input("Maker", 100) }).await;
    let generic = make(&t, ProductInput { kind: ProductKind::Generic, ..input("Plasticware", 25_000) }).await;
    let gone = make(&t, input("Gone", 100)).await;
    products::delete(&t.db, &ctx(), &owner(), &gone.id).await.unwrap();
    let audits_before = scalar_i64(t.pool(), "SELECT COUNT(*) FROM audit_logs").await;
    let products_queued = "SELECT COUNT(*) FROM sync_outbox WHERE table_name = 'products'";
    let outbox_before = scalar_i64(t.pool(), products_queued).await;

    let ids = vec![
        bare_a.id.clone(),
        coded.id.clone(),
        bare_b.id.clone(),
        maker.id.clone(),
        generic.id.clone(),
        gone.id.clone(),
        bare_a.id.clone(),
        "nope".to_owned(),
    ];
    let done = products::assign_in_store_barcodes(&t.db, &ctx(), &owner(), &ids).await.unwrap();
    let got: Vec<(String, String)> = done.assigned.iter().map(|a| (a.product_id.clone(), a.barcode.clone())).collect();
    assert_eq!(got, vec![(bare_a.id.clone(), code(2)), (bare_b.id.clone(), code(3))], "in listed order");
    assert_eq!(done.skipped, 5, "coded, maker, generic, deleted and unknown are left alone; the repeat is ignored");

    let stored = products::get(t.pool(), "s", &bare_b.id, true).await.unwrap();
    assert_eq!((stored.barcode, stored.version, stored.is_active), (Some(code(3)), 2, false));
    let untouched = products::get(t.pool(), "s", &maker.id, true).await.unwrap();
    assert_eq!((untouched.barcode.as_deref(), untouched.version), (Some("4792024015103"), 1));
    assert_eq!(scalar_i64(t.pool(), "SELECT COUNT(*) FROM audit_logs").await - audits_before, 2);
    assert_eq!(scalar_i64(t.pool(), products_queued).await - outbox_before, 2, "each coded product syncs");
    let audit = audit_rows(t.pool(), "PRODUCT_UPDATE").await;
    assert_eq!(audit[0]["changes"]["barcode"], serde_json::json!([null, code(2)]));
    assert_eq!(audit[0]["bulk"], true);

    // The counter moved past every number used, so the next generated SKU continues after sequence 3.
    let mut next = input("Next", 100);
    next.sku = CodeChoice::Generate;
    assert_eq!(make(&t, next).await.sku.as_deref(), Some("100004"));

    // Run again: everything listed already has a barcode now.
    let again =
        products::assign_in_store_barcodes(&t.db, &ctx(), &owner(), std::slice::from_ref(&bare_a.id)).await.unwrap();
    assert!(again.assigned.is_empty() && again.skipped == 1);
    let empty = products::assign_in_store_barcodes(&t.db, &ctx(), &owner(), &[]).await.unwrap_err();
    assert_eq!(validation_code(empty), "BARCODE_ASSIGN_EMPTY");
    let flood = vec!["x".to_owned(); products::ASSIGN_MAX + 1];
    let too_many = products::assign_in_store_barcodes(&t.db, &ctx(), &owner(), &flood).await.unwrap_err();
    assert_eq!(validation_code(too_many), "BARCODE_ASSIGN_TOO_MANY");
}

#[tokio::test]
async fn writes_are_audited_and_queued_for_sync() {
    let t = open().await;
    let p = t.pool();
    let created = products::create(&t.db, &ctx(), &owner(), &input("Blue Bucket", 45_000), true).await.unwrap();
    assert_eq!(scalar_i64(p, "SELECT COUNT(*) FROM sync_outbox WHERE table_name = 'products'").await, 1);
    let create_meta = audit_rows(p, "PRODUCT_CREATE").await;
    assert_eq!(create_meta.len(), 1);
    assert_eq!(create_meta[0]["price"], 45_000);
    assert_eq!(create_meta[0]["default_cost"], 20_000);

    let changed = ProductInput { price: 47_500, default_cost: Some(21_000), ..input("Blue Bucket", 0) };
    let updated = products::update(&t.db, &ctx(), &owner(), &created.id, &changed, true).await.unwrap();
    assert_eq!((updated.price, updated.version), (47_500, 2));
    let upd = audit_rows(p, "PRODUCT_UPDATE").await;
    assert_eq!(upd.len(), 1);
    assert_eq!(upd[0]["changes"]["price"], serde_json::json!([45_000, 47_500]), "price carries old → new");
    assert_eq!(upd[0]["changes"]["default_cost"], serde_json::json!([20_000, 21_000]), "cost carries old → new");
    assert!(upd[0]["changes"].get("name").is_none(), "only changed fields are listed");

    // Saving without changes writes no audit row and no outbox row.
    products::update(&t.db, &ctx(), &owner(), &created.id, &changed, true).await.unwrap();
    assert_eq!(audit_rows(p, "PRODUCT_UPDATE").await.len(), 1);
    assert_eq!(scalar_i64(p, "SELECT COUNT(*) FROM sync_outbox WHERE table_name = 'products'").await, 2);

    products::delete(&t.db, &ctx(), &owner(), &created.id).await.unwrap();
    assert_eq!(audit_rows(p, "PRODUCT_DELETE").await[0]["name"], "Blue Bucket");
    assert_eq!(scalar_i64(p, "SELECT COUNT(*) FROM sync_outbox WHERE table_name = 'products'").await, 3);
    assert!(products::list(p, "s", true).await.unwrap().is_empty());
    assert!(products::search(p, "s", "blue", 20).await.unwrap().is_empty());
    assert_eq!(
        products::get(p, "s", &created.id, true).await.unwrap_err(),
        AppError::not_found("product"),
        "deleted products are gone from reads"
    );
    // The audit chain is intact after the mixed writes.
    let chains = gayanshop_lib::audit::verify(p).await.unwrap();
    assert!(chains.iter().all(|c| c.ok));
}

#[tokio::test]
async fn cost_is_hidden_and_immutable_without_view_cost() {
    let t = open().await;
    let p = t.pool();
    // A creator without VIEW_COST can't set a cost: it is stored as 0 and returned masked.
    let created = products::create(&t.db, &ctx(), &owner(), &input("Mug", 25_000), false).await.unwrap();
    assert_eq!(created.default_cost, None);
    assert_eq!(products::get(p, "s", &created.id, true).await.unwrap().default_cost, Some(0));
    assert!(audit_rows(p, "PRODUCT_CREATE").await[0].get("default_cost").is_none());

    exec(p, &format!("UPDATE products SET default_cost = 12000 WHERE id = '{}'", created.id)).await;
    let attempt = ProductInput { default_cost: Some(1), price: 26_000, ..input("Mug", 0) };
    products::update(&t.db, &ctx(), &owner(), &created.id, &attempt, false).await.unwrap();
    assert_eq!(products::get(p, "s", &created.id, true).await.unwrap().default_cost, Some(12_000));
    let upd = audit_rows(p, "PRODUCT_UPDATE").await;
    assert!(upd[0]["changes"].get("default_cost").is_none());
    assert!(products::list(p, "s", false).await.unwrap().iter().all(|x| x.default_cost.is_none()));
}

#[tokio::test]
async fn scanner_lookup_prefers_barcode_then_sku_and_ignores_inactive() {
    let t = open().await;
    let p = t.pool();
    let a = ProductInput { sku: manual("100200"), barcode: manual("4792024015103"), ..input("Blue Bucket", 45_000) };
    let a = products::create(&t.db, &ctx(), &owner(), &a, true).await.unwrap();
    // A product whose *barcode* equals another product's SKU wins the scan (barcode first, doc §7.4).
    let b = ProductInput { barcode: manual("100200"), ..input("Odd Label", 1_000) };
    let b = products::create(&t.db, &ctx(), &owner(), &b, true).await.unwrap();

    let ids = |hits: Vec<_>| {
        hits.into_iter().map(|h: gayanshop_lib::db::repo::products::ProductSummary| h.id).collect::<Vec<_>>()
    };
    assert_eq!(ids(products::lookup_code_matches(p, "s", "4792024015103").await.unwrap()), vec![a.id.clone()]);
    assert_eq!(ids(products::lookup_code_matches(p, "s", " 100200 ").await.unwrap()), vec![b.id.clone()]);
    assert!(products::lookup_code_matches(p, "s", "999999").await.unwrap().is_empty());
    assert!(products::lookup_code_matches(p, "s", "").await.unwrap().is_empty());

    exec(p, &format!("UPDATE products SET is_active = 0 WHERE id = '{}'", b.id)).await;
    assert_eq!(
        ids(products::lookup_code_matches(p, "s", "100200").await.unwrap()),
        vec![a.id.clone()],
        "falls back to SKU"
    );
    exec(p, &format!("UPDATE products SET is_active = 0 WHERE id = '{}'", a.id)).await;
    assert!(products::lookup_code_matches(p, "s", "100200").await.unwrap().is_empty());
}

#[tokio::test]
async fn a_shared_barcode_returns_every_active_variant_by_name() {
    let t = open().await;
    let p = t.pool();
    let shared = "4792024015103";
    let mut made = Vec::new();
    for name in ["Lime Soap", "apple Soap", "Mint Soap"] {
        let v = ProductInput { barcode: manual(shared), ..input(name, 10_000) };
        made.push(products::create(&t.db, &ctx(), &owner(), &v, true).await.unwrap());
    }
    let names = |hits: Vec<gayanshop_lib::db::repo::products::ProductSummary>| {
        hits.into_iter().map(|h| h.name).collect::<Vec<_>>()
    };
    assert_eq!(
        names(products::lookup_code_matches(p, "s", shared).await.unwrap()),
        ["apple Soap", "Lime Soap", "Mint Soap"],
        "all variants, case-insensitive name order"
    );
    // Deactivating one drops it from the scan; deleting another too.
    exec(p, &format!("UPDATE products SET is_active = 0 WHERE id = '{}'", made[0].id)).await;
    assert_eq!(products::lookup_code_matches(p, "s", shared).await.unwrap().len(), 2);
    // The till's type-ahead puts every exact-code match first.
    let hits = products::search(p, "s", shared, 20).await.unwrap();
    assert_eq!(hits.iter().take(2).map(|h| h.name.as_str()).collect::<Vec<_>>(), ["apple Soap", "Mint Soap"]);
}

#[tokio::test]
async fn latin_type_ahead_search() {
    let t = open().await;
    let p = t.pool();
    let bucket = ProductInput { sku: manual("104523"), ..input("Blue Bucket 10L", 45_000) };
    let bucket = products::create(&t.db, &ctx(), &owner(), &bucket, true).await.unwrap();
    products::create(&t.db, &ctx(), &owner(), &input("Black Sandal", 150_000), true).await.unwrap();
    products::create(&t.db, &ctx(), &owner(), &input("Blue Basin", 30_000), true).await.unwrap();

    let names = |hits: Vec<products::ProductSummary>| hits.into_iter().map(|h| h.name).collect::<Vec<_>>();
    assert_eq!(names(products::search(p, "s", "blu buc", 20).await.unwrap()), vec!["Blue Bucket 10L"]);
    assert_eq!(products::search(p, "s", "BL", 20).await.unwrap().len(), 3, "case-insensitive prefix");
    assert_eq!(products::search(p, "s", "bl", 2).await.unwrap().len(), 2, "limit is honoured");
    // An exact code is listed first, even when it also matches by prefix.
    assert_eq!(products::search(p, "s", "104523", 20).await.unwrap()[0].id, bucket.id);
    // FTS syntax in the input is neutralised, not executed or rejected.
    for raw in ["\"", "blue OR", "name:blue", "*", "NEAR(", "bl* AND -x"] {
        products::search(p, "s", raw, 20).await.unwrap();
    }
    assert!(products::search(p, "s", "   ", 20).await.unwrap().is_empty());
    // Renames are re-indexed by the FTS triggers.
    let renamed = ProductInput { sku: manual("104523"), ..input("Navy Pail 10L", 45_000) };
    products::update(&t.db, &ctx(), &owner(), &bucket.id, &renamed, true).await.unwrap();
    assert!(products::search(p, "s", "bucket", 20).await.unwrap().is_empty());
    assert_eq!(names(products::search(p, "s", "pail", 20).await.unwrap()), vec!["Navy Pail 10L"]);
}

#[tokio::test]
async fn categories_lifecycle() {
    let t = open().await;
    let p = t.pool();
    let cat = |name: &str, parent: Option<&str>| CategoryInput { name: name.into(), parent_id: parent.map(Into::into) };
    let home = categories::create(&t.db, &ctx(), &cat("Home", None)).await.unwrap();
    let kitchen = categories::create(&t.db, &ctx(), &cat(" Kitchen ", Some(&home.id))).await.unwrap();
    assert_eq!(kitchen.name, "Kitchen");

    let err = categories::create(&t.db, &ctx(), &cat("kitchen", Some(&home.id))).await.unwrap_err();
    assert_eq!(validation_code(err), "CATEGORY_NAME_TAKEN");
    // The same name under a different parent is fine.
    categories::create(&t.db, &ctx(), &cat("Kitchen", None)).await.unwrap();
    let err = categories::create(&t.db, &ctx(), &cat("", None)).await.unwrap_err();
    assert_eq!(validation_code(err), "CATEGORY_NAME_INVALID");
    let err = categories::update(&t.db, &ctx(), &home.id, &cat("Home", Some(&kitchen.id))).await.unwrap_err();
    assert_eq!(validation_code(err), "CATEGORY_CYCLE");
    let err = categories::update(&t.db, &ctx(), &home.id, &cat("Home", Some(&home.id))).await.unwrap_err();
    assert_eq!(validation_code(err), "CATEGORY_CYCLE");

    let product = ProductInput { category_id: Some(kitchen.id.clone()), ..input("Ladle", 9_000) };
    let product = products::create(&t.db, &ctx(), &owner(), &product, true).await.unwrap();
    let listed = categories::list(p, "s").await.unwrap();
    assert_eq!(listed.iter().find(|c| c.id == kitchen.id).unwrap().product_count, 1);

    for (id, why) in [(&kitchen.id, "has a product"), (&home.id, "has a sub-category")] {
        let err = categories::delete(&t.db, &ctx(), id).await.unwrap_err();
        assert_eq!(validation_code(err), "CATEGORY_IN_USE", "{why}");
    }
    products::delete(&t.db, &ctx(), &owner(), &product.id).await.unwrap();
    categories::delete(&t.db, &ctx(), &kitchen.id).await.unwrap();
    categories::delete(&t.db, &ctx(), &home.id).await.unwrap();
    assert_eq!(categories::list(p, "s").await.unwrap().len(), 1);
    assert_eq!(scalar_i64(p, "SELECT COUNT(*) FROM sync_outbox WHERE table_name = 'categories'").await, 5);
    let err = categories::update(&t.db, &ctx(), &home.id, &cat("Home", None)).await.unwrap_err();
    assert_eq!(err, AppError::not_found("category"));
}

#[tokio::test]
async fn import_batch_creates_updates_and_deletes_all() {
    let t = open().await;
    let p = t.pool();
    exec(
        p,
        "INSERT INTO batches (id, store_id, code, name, purchased_at, allocation_method, status, is_system, received_at, received_business_date, created_at, updated_at, updated_by_device)
         VALUES ('adj', 's', 'ADJUSTMENTS', 'Adjustments', '2026-11-08', 'manual', 'received', 1, '2026-11-08T10:00:00Z', '2026-11-08', '2026-11-08T10:00:00Z', '2026-11-08T10:00:00Z', 'dev1')",
    )
    .await;

    let rows = vec![
        products::ImportProductRow {
            line: 2,
            input: ProductInput {
                sku: CodeChoice::Manual { value: "SKU-1".to_owned() },
                barcode: CodeChoice::Manual { value: "4792024015103".to_owned() },
                ..input("Soap", 15_000)
            },
            category_name: Some("Toiletries".to_owned()),
            quantity: 10,
        },
        products::ImportProductRow {
            line: 3,
            input: ProductInput {
                sku: CodeChoice::Manual { value: "SKU-2".to_owned() },
                barcode: CodeChoice::None,
                ..input("Brush", 25_000)
            },
            category_name: Some("Toiletries".to_owned()),
            quantity: 5,
        },
        // Invalid SKU punctuation: should fail its savepoint without rolling back rows 2 and 3.
        products::ImportProductRow {
            line: 4,
            input: ProductInput {
                sku: CodeChoice::Manual { value: "BAD/SKU".to_owned() },
                barcode: CodeChoice::None,
                ..input("Broken", 10_000)
            },
            category_name: None,
            quantity: 1,
        },
    ];

    let res =
        products::import_batch(&t.db, &ctx(), &owner(), &rows, "Opening stock (import)", true, true).await.unwrap();
    assert_eq!((res.created, res.updated, res.failed.len()), (2, 0, 1));
    assert_eq!(res.failed[0].line, 4);

    let list = products::list(p, "s", true).await.unwrap();
    assert_eq!(list.len(), 2);
    let soap = list.iter().find(|x| x.name == "Soap").unwrap();
    assert_eq!(soap.on_hand, 10);
    assert!(soap.category_id.is_some());

    // Re-importing Soap updates price and adjusts stock delta (10 -> 14).
    let update_rows = vec![products::ImportProductRow {
        line: 2,
        input: ProductInput {
            sku: CodeChoice::Manual { value: "SKU-1".to_owned() },
            barcode: CodeChoice::Manual { value: "4792024015103".to_owned() },
            ..input("Soap", 18_000)
        },
        category_name: Some("Toiletries".to_owned()),
        quantity: 14,
    }];
    let res2 = products::import_batch(&t.db, &ctx(), &owner(), &update_rows, "Opening stock (import)", true, true)
        .await
        .unwrap();
    assert_eq!((res2.created, res2.updated, res2.failed.len()), (0, 1, 0));
    let soap2 = products::get(p, "s", &soap.id, true).await.unwrap();
    assert_eq!((soap2.price, soap2.on_hand), (18_000, 14));

    let deleted = products::delete_all(&t.db, &ctx(), &owner()).await.unwrap();
    assert_eq!(deleted, 2);
    assert!(products::list(p, "s", true).await.unwrap().is_empty());

    // Two products with the same SKU ("B") but distinct barcodes must both be created, not merged.
    let shared_sku_rows = vec![
        products::ImportProductRow {
            line: 2,
            input: ProductInput {
                sku: CodeChoice::Manual { value: "B".to_owned() },
                barcode: CodeChoice::Manual { value: "21003011".to_owned() },
                ..input("B", 45_000)
            },
            category_name: None,
            quantity: 16,
        },
        products::ImportProductRow {
            line: 3,
            input: ProductInput {
                sku: CodeChoice::Manual { value: "B".to_owned() },
                barcode: CodeChoice::Manual { value: "21003028".to_owned() },
                ..input("B", 69_500)
            },
            category_name: None,
            quantity: 6,
        },
    ];
    let res3 = products::import_batch(&t.db, &ctx(), &owner(), &shared_sku_rows, "Opening stock (import)", true, true)
        .await
        .unwrap();
    assert_eq!((res3.created, res3.updated, res3.failed.len()), (2, 0, 0));
    assert_eq!(products::list(p, "s", true).await.unwrap().len(), 2);
}
