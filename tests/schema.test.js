import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import fs from "node:fs";

// Runs the real migrations (schema.sql, then 002_registration_payments.sql) in Postgres (PGlite) with small
// stand-ins for what Supabase provides: auth schema + auth.uid(), anon/authenticated roles, the realtime
// publication, and the storage schema (buckets, objects with RLS, foldername()).
const read = (f) => fs.readFileSync(new URL("../supabase/migrations/" + f, import.meta.url), "utf8");
const STUBS = `
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create role anon nologin; create role authenticated nologin;
  grant usage on schema public, auth to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
  create publication supabase_realtime;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid default auth.uid(), created_at timestamptz default now());
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  grant usage on schema storage to anon, authenticated;
  grant all on storage.objects to anon, authenticated;
`;

let db;
const ids = {};

const asUser = async (key) => {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${ids[key] ?? ""}', false); set role ${key ? "authenticated" : "anon"};`);
};
const asSuper = () => db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
const fails = async (p, code) => { await expect(p).rejects.toThrow(code); };

const mkUser = async (name, admin = false) => {
  const r = await db.query("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [`${name}@example.com`, JSON.stringify({ full_name: name })]);
  ids[name] = r.rows[0].id;
  if (admin) await db.exec(`update public.profiles set role = 'admin' where id = '${ids[name]}'`);
};
let evCount = 0;
/** A fresh event with its own ticket prefix, so tests do not depend on today's date or on each other. */
const mkEvent = async ({ capacity = 10, fee = 100, deadlineDays = 5, open = true } = {}) => {
  await asSuper();
  const prefix = "T" + String(++evCount).padStart(3, "0");
  const r = await db.query(
    `insert into public.events (title, event_date, capacity, ticket_prefix, registration_fee, registration_deadline, registration_open)
     values ($1, now() + interval '30 days', $2, $3, $4, now() + ($5 || ' days')::interval, $6) returning id`,
    ["Test " + prefix, capacity, prefix, fee, String(deadlineDays), open]);
  return r.rows[0].id;
};
const rcpt = (user) => `${ids[user]}/${randomUUID()}.jpg`;
const defaults = (user, ev, o = {}) => ({
  name: "Juan Dela Cruz", x: "@" + user + "_x", email: user + "@example.com", fb: "fb.com/TeenfreshPH", phone: "09171234567", notes: null, agreed: true,
  payment_id: null, sender: "Juan D.", amount: 100, ref: String(Math.floor(1e12 + Math.random() * 9e12)), receipt: rcpt(user), kit: null, qty: 1, ...o,
});
const submit = async (user, ev, o = {}) => {
  const a = defaults(user, ev, o);
  const r = await db.query("select public.submit_registration($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) as r",
    [ev, a.name, a.x, a.email, a.fb, a.phone, a.notes, a.agreed, a.payment_id, a.payment_id ? null : a.sender, a.payment_id ? null : a.amount, a.payment_id ? null : a.ref, a.payment_id ? null : a.receipt, a.kit, a.qty]);
  return r.rows[0].r;
};
const review = async (admin, paymentId, decision, reason = null, override = false, due = null) => {
  await asUser(admin);
  return (await db.query("select public.review_payment($1,$2,$3,$4,$5) as r", [paymentId, decision, reason, override, due])).rows[0].r;
};
const row = async (sql, params) => { await asSuper(); return (await db.query(sql, params)).rows[0]; };

beforeAll(async () => {
  db = new PGlite();
  await db.exec(STUBS);
  await db.exec(read("schema.sql"));
  await db.exec(read("002_registration_payments.sql"));
  await db.exec(read("003_kits.sql"));
  await db.exec(read("004_change_log.sql"));
  await db.exec(read("005_underpayment_top_up.sql"));
  await db.exec(read("006_one_kit_per_form.sql"));
  await db.exec(read("007_free_reference_number.sql"));
  await db.exec(read("008_banner_coming_soon.sql"));
  await db.exec(read("009_upload_limit_10mb.sql"));
  await db.exec(read("010_products.sql"));
  await db.exec(read("011_orders.sql"));
  await db.exec(read("012_order_emails.sql"));
  await db.exec(read("013_order_email_templates.sql"));
  await db.exec(read("014_product_info.sql"));
  await db.exec(read("015_shop_gcash_qr.sql"));
  await db.exec(read("016_shop_pesos.sql"));
  await db.exec(read("017_product_info_images.sql"));
  await db.exec(read("018_order_shipping_payment.sql"));
  await db.exec(read("019_order_tracking.sql"));
  await db.exec(read("020_preferred_courier.sql"));
  await db.exec(read("021_product_categories.sql"));
  await db.exec(read("022_courier_locked_after_fee.sql"));
  await db.exec(read("023_couriers.sql"));
  await db.exec(read("024_underpaid_balance.sql"));
  await db.exec(read("025_universal_change_log.sql"));
  await db.exec(read("026_notifications_realtime.sql"));
  await db.exec(read("027_payment_references.sql"));
  await db.exec(read("028_admin_delete_orders.sql"));
  await db.exec(read("029_product_variations.sql"));
  await db.exec(read("030_variation_layers.sql"));
  await db.exec(read("031_variation_stock.sql"));
  await db.exec(read("032_slugs.sql"));
  await db.exec(read("033_event_tagline.sql"));
  await db.exec(read("034_home_settings.sql"));
  await db.exec(read("035_product_stock.sql"));
  await db.exec(read("036_preorder_period.sql"));
  await db.exec(read("037_home_hero_text.sql"));
  await db.exec(read("039_service_prices.sql"));
  await db.exec(read("039_service_prices.sql"));   // safe to run twice
  for (const k of ["alice", "bob", "carol", "dave", "erin", "frank", "gina", "hank", "ivy", "jack", "kim", "lee", "max", "ned"]) await mkUser(k);
  await mkUser("admin", true);
});

describe("accounts", () => {
  it("creates an attendee profile for every new auth user, and users cannot change their role", async () => {
    await asUser("alice");
    await db.exec("update public.profiles set full_name = 'Alice B', role = 'admin' where id = auth.uid()");
    expect(await row("select role, full_name from public.profiles where id = $1", [ids.alice])).toEqual({ role: "attendee", full_name: "Alice B" });
  });
});

describe("seed and migration", () => {
  it("seeds ODD PLATINUM with the reference details", async () => {
    const e = await row("select * from public.events where title = 'IVEMON: ODD PLATINUM Cupsleeve Event'");
    expect(e).toMatchObject({ subtitle: "IVE's Kim Gaeul Cupsleeve Event hosted by Teenfresh", venue: "Psicom Blue Club", venue_address: "6 Yale St., Cubao, Quezon City, Philippines, 1109", payment_account_number: "09XXXXXXXXX", payment_account_name: "BR**N CA**O S." });
    expect(Number(e.registration_fee)).toBe(100);
    expect(e.hashtags).toEqual(["#IVEMON_OP", "#Teenfresh", "#IVE", "#Gaeul"]);
    expect(e.kit_inclusions).toEqual(["(1) Cupsleeve", "(1) Trading Card", "(2) Mezastar Tags"]);
    expect(e.contact_links.map((l) => l.label)).toEqual(["Facebook", "X", "Instagram", "TikTok", "Gmail"]);
    expect(e.terms_html).toContain("<strong>NO CANCELLATION</strong>");
    expect(e.terms_html).toContain("<strong>1 Form = 1 Entry per person only</strong>");
    expect((e.terms_html.match(/<li>/g) || []).length).toBe(10);
    expect(new Date(e.registration_deadline).toISOString()).toBe("2026-09-30T15:59:59.000Z"); // end of day, Asia/Manila
    expect(new Date(e.event_date).toISOString()).toBe("2026-10-04T06:00:00.000Z");            // 2:00 PM Manila
  });
  it("the older event kept its data: terms copied to HTML, banner moved to the banner slot, all email templates present", async () => {
    const e = await row("select id, terms_html from public.events where ticket_prefix = 'IVEMON'");
    expect(e.terms_html).toContain("<ol><li>Strictly NO CANCELLATION");
    expect((await row("select slot, external_url from public.event_images where event_id = $1", [e.id]))).toEqual({ slot: "banner", external_url: "/banners/ivemon.png" });
    await asSuper();
    const kinds = (await db.query("select kind from public.email_templates where event_id = $1 order by kind", [e.id])).rows.map((r) => r.kind);
    expect(kinds).toEqual(["acknowledgment", "confirmation", "payment_rejected", "payment_underpaid"]);
  });
  it("every new event gets the four default templates, with the event title merged in, not hard-coded", async () => {
    const ev = await mkEvent();
    const t = (await db.query("select kind, subject, html_body from public.email_templates where event_id = $1", [ev])).rows;
    expect(t).toHaveLength(4);
    const c = t.find((x) => x.kind === "confirmation");
    expect(c.subject).toBe("Confirmation email - {{Event Title}}");
    expect(c.html_body).toContain("{{Terms}}");
    expect(c.html_body).toContain("{{Banner}}");
    expect(c.html_body).not.toContain("IVEMON");
  });
});

describe("submit_registration", () => {
  it("creates a pending registration and a pending payment: no ticket yet", async () => {
    const ev = await mkEvent();
    await asUser("alice");
    const r = await submit("alice", ev, { x: "@Alice_X", fb: "https://m.facebook.com/alice.fb", phone: "+639171234567" });
    expect(r.status).toBe("pending_verification");
    expect(r.ticket_number).toBeNull();
    await asSuper();
    const reg = (await db.query("select * from public.registrations where id = $1", [r.registration_id])).rows[0];
    expect(reg).toMatchObject({ x_username: "Alice_X", facebook_url: "https://www.facebook.com/alice.fb", contact_number: "+639171234567", ticket_number: null, status: "pending_verification" });
    expect(reg.terms_accepted_at).not.toBeNull();
    const pay = (await db.query("select * from public.payments where id = $1", [r.payment_id])).rows[0];
    expect(pay).toMatchObject({ status: "pending", method: "gcash", sender_name: "Juan D." });
    expect(Number(pay.amount_paid)).toBe(100);
    expect(reg.payment_id).toBe(pay.id);
  });

  it("normalises the contact number, Facebook link, X username and reference number", async () => {
    const ev = await mkEvent();
    await asUser("bob");
    const r = await submit("bob", ev, { x: "@@bob_x", fb: "FB.com/Bob.Profile", phone: "0917 123-4567", ref: "1234 5678 9012 3" });
    await asSuper();
    expect((await db.query("select x_username, facebook_url, contact_number from public.registrations where id = $1", [r.registration_id])).rows[0])
      .toEqual({ x_username: "bob_x", facebook_url: "https://www.facebook.com/Bob.Profile", contact_number: "+639171234567" });
    expect((await db.query("select reference_number from public.payments where id = $1", [r.payment_id])).rows[0].reference_number).toBe("1234567890123");
  });

  it("validates every field on the server", async () => {
    const ev = await mkEvent();
    await asUser("carol");
    await fails(submit("carol", ev, { agreed: false }), "TERMS_NOT_ACCEPTED");
    await fails(submit("carol", ev, { name: " " }), "INVALID_NAME");
    await fails(submit("carol", ev, { x: "not valid!" }), "INVALID_X_USERNAME");
    await fails(submit("carol", ev, { email: "nope" }), "INVALID_EMAIL");
    await fails(submit("carol", ev, { fb: "twitter.com/x" }), "INVALID_FACEBOOK");
    await fails(submit("carol", ev, { fb: "https://evil.com/facebook.com/x" }), "INVALID_FACEBOOK");
    await fails(submit("carol", ev, { phone: "12345" }), "INVALID_CONTACT");
    await fails(submit("carol", ev, { notes: "x".repeat(501) }), "INVALID_NOTES");
    await fails(submit("carol", ev, { sender: "" }), "INVALID_SENDER");
    await fails(submit("carol", ev, { amount: 99.99 }), "AMOUNT_TOO_LOW");
    await fails(submit("carol", ev, { ref: "   " }), "INVALID_REFERENCE");
    await fails(submit("carol", ev, { ref: "a".repeat(65) }), "INVALID_REFERENCE");
    await fails(submit("carol", ev, { receipt: "carol/receipt.jpg" }), "INVALID_RECEIPT");
    await fails(submit("carol", ev, { receipt: `${ids.bob}/${randomUUID()}.jpg` }), "INVALID_RECEIPT");   // someone else's folder
    await fails(submit("carol", ev, { receipt: `${ids.carol}/${randomUUID()}.exe` }), "INVALID_RECEIPT");
    await fails(submit("carol", ev, { receipt: `${ids.carol}/../${ids.bob}/${randomUUID()}.jpg` }), "INVALID_RECEIPT");
    await fails(submit("carol", "00000000-0000-0000-0000-000000000000"), "EVENT_NOT_FOUND");
    await asUser(null);
    await expect(db.query("select public.submit_registration($1,'a','b','c@d.ef','fb.com/x','09171234567',null,true)", [ev])).rejects.toThrow(/permission denied|AUTH_REQUIRED/);
  });

  it("one active entry per X username per event (case-insensitive), and the same username can enter another event", async () => {
    const ev = await mkEvent(), ev2 = await mkEvent();
    await asUser("dave");
    await submit("dave", ev, { x: "Dup_User" });
    await fails(submit("dave", ev, { x: "dup_user" }), "ALREADY_REGISTERED");
    await asUser("erin");
    await fails(submit("erin", ev, { x: "DUP_USER" }), "ALREADY_REGISTERED");
    await asUser("erin");
    await submit("erin", ev2, { x: "DUP_USER" });
  });

  it("a user may submit several forms for different people", async () => {
    const ev = await mkEvent();
    await asUser("frank");
    await submit("frank", ev, { x: "friend_one" });
    await submit("frank", ev, { x: "friend_two" });
    await asSuper();
    expect(Number((await db.query("select count(*) from public.registrations where event_id = $1 and user_id = $2", [ev, ids.frank])).rows[0].count)).toBe(2);
  });

  it("refuses a reference number that was used before, even from another user", async () => {
    const ev = await mkEvent();
    await asUser("gina"); await submit("gina", ev, { x: "gina_x", ref: "5550001112223" });
    await asUser("hank"); await fails(submit("hank", ev, { x: "hank_x", ref: "5550001112223" }), "DUPLICATE_REFERENCE");
  });

  it("is blocked after the deadline, when closed by the admin, and when the event has started", async () => {
    const late = await mkEvent({ deadlineDays: -1 }), closed = await mkEvent({ open: false });
    const past = (await db.query("insert into public.events (title, event_date, capacity, ticket_prefix) values ('Past', now() - interval '1 day', 5, 'PAST') returning id")).rows[0].id;
    await asUser("ivy");
    await fails(submit("ivy", late), "REGISTRATION_CLOSED");
    await fails(submit("ivy", closed), "REGISTRATION_CLOSED");
    await fails(submit("ivy", past), "REGISTRATION_CLOSED");
  });
});

describe("capacity", () => {
  it("pending forms hold a slot; rejection releases it; the public counter follows", async () => {
    const ev = await mkEvent({ capacity: 2 });
    await asUser("alice"); const a = await submit("alice", ev, { x: "cap_a" });
    await asUser("bob");   await submit("bob", ev, { x: "cap_b" });
    await asUser("carol"); await fails(submit("carol", ev, { x: "cap_c" }), "SOLD_OUT");
    await asUser(null);
    expect(Number((await db.query("select slots_left from public.event_availability where event_id = $1", [ev])).rows[0].slots_left)).toBe(0);
    await review("admin", a.payment_id, "rejected", "Receipt unreadable");
    await asUser(null);
    expect(Number((await db.query("select slots_left from public.event_availability where event_id = $1", [ev])).rows[0].slots_left)).toBe(1);
    await asUser("carol"); await submit("carol", ev, { x: "cap_c" });
  });
});

describe("shared payments", () => {
  it("a payment covers forms until its balance is used up: two forms on 200 PHP, the third is refused, other users cannot use it", async () => {
    const ev = await mkEvent();
    await asUser("dave");
    const first = await submit("dave", ev, { x: "share_1", amount: 200 });
    const second = await submit("dave", ev, { x: "share_2", payment_id: first.payment_id });
    expect(second.payment_id).toBe(first.payment_id);
    await fails(submit("dave", ev, { x: "share_3", payment_id: first.payment_id }), "PAYMENT_BALANCE_TOO_LOW");
    await asUser("erin");
    await fails(submit("erin", ev, { x: "share_4", payment_id: first.payment_id }), "INVALID_PAYMENT");
  });
  it("a cancelled form frees its share of the payment", async () => {
    const ev = await mkEvent();
    await asUser("frank");
    const a = await submit("frank", ev, { x: "cov_1", amount: 100 });
    await asSuper();
    await db.query("update public.registrations set status = 'cancelled' where id = $1", [a.registration_id]);
    await asUser("frank");
    await submit("frank", ev, { x: "cov_2", payment_id: a.payment_id });
  });
});

describe("review_payment", () => {
  it("is admin only", async () => {
    const ev = await mkEvent();
    await asUser("gina"); const a = await submit("gina", ev, { x: "rv_1" });
    await asUser("gina");
    await fails(db.query("select public.review_payment($1,'verified')", [a.payment_id]), "FORBIDDEN");
  });

  it("verifying confirms every linked form, assigns sequential tickets and a verified payment confirms later forms at once", async () => {
    const ev = await mkEvent();
    await asUser("hank");
    const a = await submit("hank", ev, { x: "ver_1", amount: 300 });
    const b = await submit("hank", ev, { x: "ver_2", payment_id: a.payment_id });
    const out = await review("admin", a.payment_id, "verified");
    expect(out.ticket_numbers).toEqual([expect.stringMatching(/^T\d{3}-\d{6}$/), expect.stringMatching(/^T\d{3}-\d{6}$/)]);
    expect(out.registration_ids.sort()).toEqual([a.registration_id, b.registration_id].sort());
    await asSuper();
    const regs = (await db.query("select status, ticket_number from public.registrations where payment_id = $1 order by created_at", [a.payment_id])).rows;
    expect(regs.every((r) => r.status === "confirmed" && r.ticket_number)).toBe(true);
    expect(new Set(regs.map((r) => r.ticket_number)).size).toBe(2);
    expect((await db.query("select status, reviewed_at from public.payments where id = $1", [a.payment_id])).rows[0].status).toBe("verified");
    await asUser("hank");
    const c = await submit("hank", ev, { x: "ver_3", payment_id: a.payment_id });   // coverage 3: the third form joins a verified payment
    expect(c.status).toBe("confirmed");
    expect(c.ticket_number).toMatch(/^T\d{3}-\d{6}$/);
    await asUser("admin");
    await fails(db.query("select public.review_payment($1,'verified')", [a.payment_id]), "ALREADY_REVIEWED");
  });

  it("refuses to verify an amount below the forms' total unless the admin overrides with a reason", async () => {
    const ev = await mkEvent();
    await asUser("ivy"); const a = await submit("ivy", ev, { x: "ovr_1" });
    await asSuper(); await db.query("update public.payments set amount_paid = 80 where id = $1", [a.payment_id]);   // the money received is short of the 100 ordered
    await fails(review("admin", a.payment_id, "verified"), "INSUFFICIENT_AMOUNT");
    await fails(review("admin", a.payment_id, "verified", null, true), "OVERRIDE_REASON_REQUIRED");
    const out = await review("admin", a.payment_id, "verified", "Paid the rest in cash", true);
    expect(out.registration_ids).toHaveLength(1);
    expect((await row("select review_note from public.payments where id = $1", [a.payment_id])).review_note).toBe("Paid the rest in cash");
  });

  it("underpaid keeps the form pending and its slot; the owner resubmits and the admin can verify", async () => {
    const ev = await mkEvent({ capacity: 3 });
    await asUser("jack"); const a = await submit("jack", ev, { x: "und_1" });
    await asUser("admin");
    await fails(db.query("select public.review_payment($1,'underpaid')", [a.payment_id]), "AMOUNT_DUE_REQUIRED");
    await review("admin", a.payment_id, "underpaid", "Transaction fee was deducted", false, 5);
    let p = await row("select * from public.payments where id = $1", [a.payment_id]);
    expect(p).toMatchObject({ status: "underpaid", review_note: "Transaction fee was deducted" });
    expect(Number(p.amount_due)).toBe(5);
    expect((await row("select status from public.registrations where id = $1", [a.registration_id])).status).toBe("pending_verification");
    const oldRef = p.reference_number, oldReceipt = p.receipt_path;

    await asUser("kim");   // someone else cannot resubmit it
    await fails(db.query("select public.resubmit_payment($1,'x y',105,'9990001112223',$2)", [a.payment_id, rcpt("kim")]), "INVALID_PAYMENT");
    await asUser("jack");
    // only the missing 5 is needed (not the full fee again), and it is added to what was paid before
    await fails(db.query("select public.resubmit_payment($1,'Juan D.',4.99,'9990001112223',$2)", [a.payment_id, rcpt("jack")]), "AMOUNT_TOO_LOW");
    await db.query("select public.resubmit_payment($1,'Juan D.',5,'9990001112223',$2)", [a.payment_id, rcpt("jack")]);
    p = await row("select * from public.payments where id = $1", [a.payment_id]);
    expect(p).toMatchObject({ status: "pending", reference_number: "9990001112223", amount_due: null, review_note: null, resubmission_count: 1 });
    expect(Number(p.amount_paid)).toBe(105);                    // 100 paid before + 5 now
    expect(p.amount_history.map(Number)).toEqual([100]);        // the earlier total is kept for the admin
    expect(p.reference_history).toEqual([oldRef]);
    expect(p.receipt_history).toEqual([oldReceipt]);
    await review("admin", a.payment_id, "verified");
  });

  it("rejecting requires a reason, releases the slot, and the owner can resubmit while a slot is free", async () => {
    const ev = await mkEvent({ capacity: 1 });
    await asUser("kim"); const a = await submit("kim", ev, { x: "rej_1" });
    await asUser("admin");
    await fails(db.query("select public.review_payment($1,'rejected')", [a.payment_id]), "REASON_REQUIRED");
    await review("admin", a.payment_id, "rejected", "Reference number does not match");
    expect((await row("select status from public.registrations where id = $1", [a.registration_id])).status).toBe("rejected");

    await asUser("lee"); const taken = await submit("lee", ev, { x: "rej_2" });   // someone else takes the freed slot
    await asUser("kim");
    await fails(db.query("select public.resubmit_payment($1,'Juan D.',100,'8880001112223',$2)", [a.payment_id, rcpt("kim")]), "SOLD_OUT");
    await asUser("admin");
    await review("admin", taken.payment_id, "rejected", "Fake receipt");
    await asUser("kim");
    await db.query("select public.resubmit_payment($1,'Juan D.',100,'8880001112223',$2)", [a.payment_id, rcpt("kim")]);
    expect((await row("select status from public.registrations where id = $1", [a.registration_id])).status).toBe("pending_verification");
    expect((await row("select status from public.payments where id = $1", [a.payment_id])).status).toBe("pending");
  });
});

describe("free events", () => {
  it("need no payment: the form is confirmed with a ticket straight away", async () => {
    const ev = await mkEvent({ fee: 0 });
    await asUser("max");
    const r = await submit("max", ev, { x: "free_1", sender: null, amount: null, ref: null, receipt: null });
    expect(r.status).toBe("confirmed");
    expect(r.ticket_number).toMatch(/^T\d{3}-\d{6}$/);
    expect(r.payment_id).toBeNull();
  });
});

describe("check-in only accepts confirmed tickets", () => {
  it("pending forms have no ticket and cannot be checked in; confirmed ones can; duplicates and cancelled are flagged", async () => {
    const ev = await mkEvent();
    await asUser("ned"); const a = await submit("ned", ev, { x: "chk_1" });
    await asUser("admin");
    expect((await db.query("select public.check_in_attendee('T999-000000') as r")).rows[0].r).toMatchObject({ result: "invalid", reason: "not_found" });
    await fails(db.query("select * from public.mark_attendance($1, true)", [a.registration_id]), "NOT_FOUND");
    const out = await review("admin", a.payment_id, "verified");
    const ticket = out.ticket_numbers[0];
    await asUser("admin");
    expect((await db.query("select public.check_in_attendee($1, true, true) as r", [ticket.toLowerCase()])).rows[0].r).toMatchObject({ result: "success", name: "Juan Dela Cruz", kit_claimed: true });
    expect((await db.query("select public.check_in_attendee($1) as r", [ticket])).rows[0].r).toMatchObject({ result: "duplicate" });
    await asSuper(); await db.query("update public.registrations set status = 'cancelled' where id = $1", [a.registration_id]);
    await asUser("admin");
    expect((await db.query("select public.check_in_attendee($1) as r", [ticket])).rows[0].r).toMatchObject({ result: "invalid", reason: "cancelled" });
    await asUser("alice");
    await fails(db.query("select public.check_in_attendee($1)", [ticket]), "FORBIDDEN");
  });
});

describe("row level security", () => {
  it("attendees see only their own registrations and payments, and cannot write to either", async () => {
    const ev = await mkEvent();
    await asUser("alice"); const a = await submit("alice", ev, { x: "rls_a" });
    await asUser("bob");   const b = await submit("bob", ev, { x: "rls_b" });
    await asUser("alice");
    expect((await db.query("select id from public.payments")).rows.map((r) => r.id)).toContain(a.payment_id);
    expect((await db.query("select id from public.payments")).rows.map((r) => r.id)).not.toContain(b.payment_id);
    expect((await db.query("select id from public.registrations where event_id = $1", [ev])).rows).toHaveLength(1);
    await expect(db.exec(`insert into public.payments (event_id, user_id, sender_name, amount_paid, reference_number) values ('${ev}', '${ids.alice}', 'x', 1, '12345678')`)).rejects.toThrow(/row-level security/);
    await db.exec("update public.payments set status = 'verified', amount_paid = 99999");                       // no update policy: 0 rows
    await db.exec("update public.registrations set status = 'confirmed', ticket_number = 'HACK-1'");
    await asSuper();
    expect((await db.query("select status from public.payments where id = $1", [a.payment_id])).rows[0].status).toBe("pending");
    expect((await db.query("select status, ticket_number from public.registrations where id = $1", [a.registration_id])).rows[0]).toEqual({ status: "pending_verification", ticket_number: null });
    await asUser(null);
    expect((await db.query("select * from public.payments")).rows).toHaveLength(0);
    expect((await db.query("select * from public.registrations")).rows).toHaveLength(0);
    await asUser("admin");
    expect((await db.query("select id from public.payments where event_id = $1", [ev])).rows).toHaveLength(2);
  });
  it("events and image slots are public to read, admin-only to write", async () => {
    await asUser(null);
    expect((await db.query("select id from public.events")).rows.length).toBeGreaterThan(1);
    expect((await db.query("select * from public.event_images")).rows.length).toBeGreaterThan(0);
    await asUser("alice");
    await expect(db.exec(`insert into public.event_images (event_id, slot, storage_path) select id, 'poster', 'x/p.png' from public.events limit 1`)).rejects.toThrow(/row-level security/);
    await asUser("admin");
    await db.exec(`insert into public.event_images (event_id, slot, storage_path) select id, 'poster', 'x/p.png' from public.events limit 1`);
    await expect(db.exec(`insert into public.event_images (event_id, slot) select id, 'poster' from public.events limit 1`)).rejects.toThrow();   // needs a source
  });
  it("keeps templates, email logs and attendance logs admin-only", async () => {
    for (const who of ["alice", null]) {
      await asUser(who);
      for (const t of ["email_templates", "email_logs", "attendance_logs", "registration_changes"]) expect((await db.query(`select * from public.${t}`)).rows.length, `${who} reads ${t}`).toBe(0);
    }
    await asUser("admin");
    expect((await db.query("select * from public.email_templates")).rows.length).toBeGreaterThan(4);
  });
});

describe("storage policies", () => {
  const put = (bucket, name) => db.query("insert into storage.objects (bucket_id, name) values ($1, $2)", [bucket, name]);
  it("people upload receipts only into their own folder and read only their own files; admins read all", async () => {
    await asUser("alice");
    await put("payment-receipts", `${ids.alice}/${randomUUID()}.jpg`);
    await expect(put("payment-receipts", `${ids.bob}/${randomUUID()}.jpg`)).rejects.toThrow(/row-level security/);
    await expect(put("payment-receipts", `loose-${randomUUID()}.jpg`)).rejects.toThrow(/row-level security/);
    expect((await db.query("select name from storage.objects where bucket_id = 'payment-receipts'")).rows).toHaveLength(1);
    await asUser("bob");
    await put("payment-receipts", `${ids.bob}/${randomUUID()}.png`);
    expect((await db.query("select name from storage.objects where bucket_id = 'payment-receipts'")).rows.every((r) => r.name.startsWith(ids.bob))).toBe(true);
    await asUser(null);
    expect((await db.query("select name from storage.objects where bucket_id = 'payment-receipts'")).rows).toHaveLength(0);
    await asUser("admin");
    expect((await db.query("select name from storage.objects where bucket_id = 'payment-receipts'")).rows.length).toBeGreaterThanOrEqual(2);
  });
  it("only admins can delete receipts, and uploads are rate limited to 20 per hour", async () => {
    await asUser("carol");
    await put("payment-receipts", `${ids.carol}/${randomUUID()}.jpg`);
    await db.exec(`delete from storage.objects where bucket_id = 'payment-receipts' and name like '${ids.carol}/%'`);   // 0 rows: no policy
    expect((await db.query(`select count(*) from storage.objects where name like '${ids.carol}/%'`)).rows[0].count).toBe(1);
    for (let i = 0; i < 19; i++) await put("payment-receipts", `${ids.carol}/${randomUUID()}.jpg`);
    await expect(put("payment-receipts", `${ids.carol}/${randomUUID()}.jpg`)).rejects.toThrow(/row-level security/);
  });
  it("event media: anyone can read, only admins can upload", async () => {
    await asUser("admin"); await put("event-media", "e1/poster-1.png");
    await asUser("alice"); await expect(put("event-media", "e1/evil.png")).rejects.toThrow(/row-level security/);
    await asUser(null); expect((await db.query("select name from storage.objects where bucket_id = 'event-media'")).rows).toHaveLength(1);
  });
  it("the buckets are configured: receipts private, 10 MB, no executables", async () => {
    await asSuper();
    const b = Object.fromEntries((await db.query("select * from storage.buckets")).rows.map((r) => [r.id, r]));
    expect(b["payment-receipts"]).toMatchObject({ public: false, file_size_limit: 10485760 });
    expect(b["payment-receipts"].allowed_mime_types.sort()).toEqual(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
    expect(b["event-media"]).toMatchObject({ public: true, file_size_limit: 10485760 });
    expect(b["event-media"].allowed_mime_types).not.toContain("application/pdf");
  });
});

/* ======================================================================= kits, quantity and amount per kit */
const mkKit = async (ev, { name = "Standard kit", price = 100, max = 5, active = true, description = null } = {}) => {
  await asSuper();
  return (await db.query("insert into public.event_kits (event_id, name, description, unit_price, max_per_order, active) values ($1,$2,$3,$4,$5,$6) returning id", [ev, name, description, price, max, active])).rows[0].id;
};
const regRow = async (id) => row("select kit_id, kit_name, kit_quantity, kit_unit_price, total_amount, status from public.registrations where id = $1", [id]);

describe("kits: choosing a kit, a quantity, and paying quantity x price", () => {
  it("the amount to pay is quantity x the kit's price, worked out by the database", async () => {
    const ev = await mkEvent({ fee: 0 });                 // the flat fee is ignored once kits exist
    const standard = await mkKit(ev, { name: "Standard kit", price: 100, max: 5, description: "Cupsleeve + card" });
    const deluxe = await mkKit(ev, { name: "Deluxe kit", price: 250, max: 2 });
    await asUser("alice");
    const a = await submit("alice", ev, { x: "kit_a", kit: standard, qty: 3, amount: 300 });
    expect(a.status).toBe("pending_verification");
    expect(await regRow(a.registration_id)).toMatchObject({ kit_id: standard, kit_name: "Standard kit", kit_quantity: 3, status: "pending_verification" });
    expect(Number((await regRow(a.registration_id)).kit_unit_price)).toBe(100);
    expect(Number((await regRow(a.registration_id)).total_amount)).toBe(300);
    expect(a).toMatchObject({ kit_name: "Standard kit", kit_quantity: 3 }); expect(Number(a.total_amount)).toBe(300);
    await asUser("bob");
    const b = await submit("bob", ev, { x: "kit_b", kit: deluxe, qty: 2, amount: 500.5 });   // paying more than needed is allowed
    expect(Number((await regRow(b.registration_id)).total_amount)).toBe(500);
  });

  it("refuses an amount below quantity x price, a missing, foreign, switched-off or unknown kit, and a bad quantity", async () => {
    const ev = await mkEvent({ fee: 0 }), other = await mkEvent({ fee: 0 });
    const kit = await mkKit(ev, { price: 100, max: 3 });
    const foreign = await mkKit(other), off = await mkKit(ev, { name: "Retired kit", active: false });
    await asUser("carol");
    await fails(submit("carol", ev, { kit, qty: 2, amount: 199.99 }), "AMOUNT_TOO_LOW");       // 2 x 100 needs 200
    await fails(submit("carol", ev, { kit: null, qty: 1 }), "INVALID_KIT");                      // an event with kits needs a choice
    await fails(submit("carol", ev, { kit: foreign, qty: 1 }), "INVALID_KIT");                   // a kit of another event
    await fails(submit("carol", ev, { kit: off, qty: 1 }), "INVALID_KIT");                       // switched off
    await fails(submit("carol", ev, { kit: "00000000-0000-0000-0000-000000000000", qty: 1 }), "INVALID_KIT");
    await fails(submit("carol", ev, { kit, qty: 0 }), "INVALID_QUANTITY");
    await fails(submit("carol", ev, { kit, qty: -2 }), "INVALID_QUANTITY");
    await fails(submit("carol", ev, { kit, qty: 4 }), "INVALID_QUANTITY");                       // above max_per_order (3)
    await submit("carol", ev, { kit, qty: 3, amount: 300 });                                      // exactly the max is fine
  });

  it("what was ordered is kept on the registration: later price changes or a deleted kit never rewrite it", async () => {
    const ev = await mkEvent({ fee: 0 });
    const kit = await mkKit(ev, { name: "Standard kit", price: 100 });
    await asUser("dave"); const a = await submit("dave", ev, { x: "snap_a", kit, qty: 2, amount: 200 });
    await asSuper();
    await db.query("update public.event_kits set unit_price = 400, name = 'Premium kit' where id = $1", [kit]);
    expect(Number((await regRow(a.registration_id)).total_amount)).toBe(200);                     // unchanged
    // the admin can still verify it: the expected amount is the 200 that was ordered, not the new price
    const out = await review("admin", a.payment_id, "verified");
    expect(out.registration_ids).toEqual([a.registration_id]);
    await asSuper(); await db.query("delete from public.event_kits where id = $1", [kit]);
    expect(await regRow(a.registration_id)).toMatchObject({ kit_id: null, kit_name: "Standard kit", kit_quantity: 2 });
    expect(Number((await regRow(a.registration_id)).kit_unit_price)).toBe(100);
  });

  it("a shared payment is used up by balance: forms of different kits and quantities can share one transfer", async () => {
    const ev = await mkEvent({ fee: 0 });
    const a = await mkKit(ev, { name: "A", price: 100 }), b = await mkKit(ev, { name: "B", price: 250 });
    await asUser("erin");
    const first = await submit("erin", ev, { x: "bal_1", kit: a, qty: 1, amount: 350 });         // 350 paid, 100 used
    const second = await submit("erin", ev, { x: "bal_2", kit: b, qty: 1, payment_id: first.payment_id });   // 250 used, 0 left
    expect(second.payment_id).toBe(first.payment_id);
    await fails(submit("erin", ev, { x: "bal_3", kit: a, qty: 1, payment_id: first.payment_id }), "PAYMENT_BALANCE_TOO_LOW");
    await asUser("frank");
    const p = await submit("frank", ev, { x: "bal_4", kit: a, qty: 2, amount: 300 });            // 300 paid, 200 used
    await fails(submit("frank", ev, { x: "bal_5", kit: b, qty: 1, payment_id: p.payment_id }), "PAYMENT_BALANCE_TOO_LOW");   // 250 > 100 left
    await submit("frank", ev, { x: "bal_6", kit: a, qty: 1, payment_id: p.payment_id });          // 100 <= 100 left
    // verifying counts both forms: expected 300 = paid 300
    const out = await review("admin", p.payment_id, "verified");
    expect(out.registration_ids).toHaveLength(2);
  });

  it("a verified payment with balance left confirms a later kit order straight away", async () => {
    const ev = await mkEvent({ fee: 0 });
    const kit = await mkKit(ev, { price: 100 });
    await asUser("gina"); const a = await submit("gina", ev, { x: "ver_x1", kit, qty: 1, amount: 300 });
    await review("admin", a.payment_id, "verified");
    await asUser("gina");
    const b = await submit("gina", ev, { x: "ver_x2", kit, qty: 2, payment_id: a.payment_id });   // 200 of the 200 left
    expect(b.status).toBe("confirmed"); expect(b.ticket_number).toMatch(/^T\d{3}-\d{6}$/);
  });

  it("an underpaid payment is topped up with only the missing amount; a rejected one needs a full payment again", async () => {
    const ev = await mkEvent({ fee: 0 });
    const kit = await mkKit(ev, { price: 100 });
    // underpaid: 2 x 100 = 200 was sent, 5 is missing (the bank took a fee)
    await asUser("hank"); const a = await submit("hank", ev, { x: "res_k", kit, qty: 2, amount: 200 });
    await review("admin", a.payment_id, "underpaid", "Fee deducted", false, 5);
    await asUser("hank");
    await fails(db.query("select public.resubmit_payment($1,'Juan D.',4,'7770001112223',$2)", [a.payment_id, rcpt("hank")]), "AMOUNT_TOO_LOW");
    await db.query("select public.resubmit_payment($1,'Juan D.',5,'7770001112223',$2)", [a.payment_id, rcpt("hank")]);
    let p = await row("select * from public.payments where id = $1", [a.payment_id]);
    expect(Number(p.amount_paid)).toBe(205); expect(p.status).toBe("pending");
    await review("admin", a.payment_id, "verified");            // 205 covers the 200 the two kits cost

    // rejected: the slot was released, so a full payment for the forms is needed again and replaces the old amount
    const ev2 = await mkEvent({ fee: 0 }), kit2 = await mkKit(ev2, { price: 100 });
    await asUser("ivy"); const b = await submit("ivy", ev2, { x: "res_r", kit: kit2, qty: 2, amount: 200 });
    await review("admin", b.payment_id, "rejected", "Receipt unreadable");
    await asUser("ivy");
    await fails(db.query("select public.resubmit_payment($1,'Ivy R.',150,'7770001119999',$2)", [b.payment_id, rcpt("ivy")]), "AMOUNT_TOO_LOW");
    await db.query("select public.resubmit_payment($1,'Ivy R.',200,'7770001119999',$2)", [b.payment_id, rcpt("ivy")]);
    p = await row("select * from public.payments where id = $1", [b.payment_id]);
    expect(Number(p.amount_paid)).toBe(200);                    // replaced, not added
  });

  it("events without kit options keep the single flat fee and refuse a quantity or kit", async () => {
    const ev = await mkEvent({ fee: 100 }), anyKit = await mkKit(await mkEvent());
    await asUser("ivy");
    await fails(submit("ivy", ev, { qty: 2, amount: 200 }), "INVALID_QUANTITY");
    await fails(submit("ivy", ev, { kit: anyKit, qty: 1 }), "INVALID_QUANTITY");
    const r = await submit("ivy", ev, { x: "flat_1", amount: 100 });
    expect(await regRow(r.registration_id)).toMatchObject({ kit_name: "Registration", kit_quantity: 1 });
    expect(Number((await regRow(r.registration_id)).total_amount)).toBe(100);
  });

  it("the check-in result shows the kit and quantity, so it can be handed over at the door", async () => {
    const ev = await mkEvent({ fee: 0 });
    const kit = await mkKit(ev, { name: "Deluxe kit", price: 100 });
    await asUser("jack"); const a = await submit("jack", ev, { x: "door_1", kit, qty: 3, amount: 300 });
    const out = await review("admin", a.payment_id, "verified");
    await asUser("admin");
    expect((await db.query("select public.check_in_attendee($1) as r", [out.ticket_numbers[0]])).rows[0].r).toMatchObject({ result: "success", kit_name: "Deluxe kit", kit_quantity: 3 });
    expect((await db.query("select public.check_in_attendee($1) as r", [out.ticket_numbers[0]])).rows[0].r).toMatchObject({ result: "duplicate", kit_name: "Deluxe kit", kit_quantity: 3 });
  });

  it("visitors see only active kits; admins see all; attendees cannot change prices", async () => {
    const ev = await mkEvent({ fee: 0 });
    const live = await mkKit(ev, { name: "Live kit" }); await mkKit(ev, { name: "Hidden kit", active: false });
    await asUser(null);
    expect((await db.query("select name from public.event_kits where event_id = $1", [ev])).rows.map((r) => r.name)).toEqual(["Live kit"]);
    await asUser("kim");
    expect((await db.query("select name from public.event_kits where event_id = $1", [ev])).rows).toHaveLength(1);
    await db.exec(`update public.event_kits set unit_price = 1 where id = '${live}'`);               // no policy: 0 rows
    await expect(db.exec(`insert into public.event_kits (event_id, name, unit_price) values ('${ev}', 'Free kit', 1)`)).rejects.toThrow(/row-level security/);
    await asUser("admin");
    expect((await db.query("select name from public.event_kits where event_id = $1 order by name", [ev])).rows.map((r) => r.name)).toEqual(["Hidden kit", "Live kit"]);
    await db.exec(`update public.event_kits set unit_price = 120 where id = '${live}'`);
    await asSuper();
    expect(Number((await db.query("select unit_price from public.event_kits where id = $1", [live])).rows[0].unit_price)).toBe(120);
    await expect(db.exec(`insert into public.event_kits (event_id, name, unit_price) values ('${ev}', 'Bad', 0)`)).rejects.toThrow();            // price must be above 0
    await expect(db.exec(`insert into public.event_kits (event_id, name, unit_price, max_per_order) values ('${ev}', 'Bad', 5, 0)`)).rejects.toThrow();   // max at least 1
  });

  it("seeds one kit for ODD PLATINUM at the reference price", async () => {
    await asSuper();
    const k = (await db.query("select k.* from public.event_kits k join public.events e on e.id = k.event_id where e.title = 'IVEMON: ODD PLATINUM Cupsleeve Event'")).rows;
    expect(k).toHaveLength(1);
    expect(k[0]).toMatchObject({ name: "Event kit", max_per_order: 1, active: true });   // 006: one kit per form
    expect(Number(k[0].unit_price)).toBe(100);
    expect(k[0].description).toBe("(1) Cupsleeve, (1) Trading Card, (2) Mezastar Tags");
  });
});

describe("upgrading a database that already has registrations (migration 003 on existing data)", () => {
  it("keeps every existing registration: quantity 1 at the event's old fee", async () => {
    const old = new PGlite();
    await old.exec(STUBS); await old.exec(read("schema.sql")); await old.exec(read("002_registration_payments.sql"));
    const u = (await old.query("insert into auth.users (email) values ('old@example.com') returning id")).rows[0].id;
    const ev = (await old.query("insert into public.events (title, event_date, capacity, ticket_prefix, registration_fee) values ('Old', now() + interval '9 days', 10, 'OLD', 100) returning id")).rows[0].id;
    const free = (await old.query("insert into public.events (title, event_date, capacity, ticket_prefix, registration_fee) values ('OldFree', now() + interval '9 days', 10, 'OLDF', 0) returning id")).rows[0].id;
    for (const [e, x, st] of [[ev, "old_a", "confirmed"], [ev, "old_b", "pending_verification"], [ev, "old_c", "cancelled"], [free, "old_d", "confirmed"]]) {
      await old.query("insert into public.registrations (event_id, user_id, name, x_username, email, ticket_number, status) values ($1,$2,'Old Person',$3,'o@x.io',$4,$5)", [e, u, x, st === "pending_verification" ? null : "OLD-" + x, st]);
    }
    await old.exec(read("003_kits.sql"));
    const rows = (await old.query("select x_username, kit_name, kit_quantity, kit_unit_price, total_amount, status from public.registrations order by x_username")).rows;
    expect(rows.map((r) => [r.x_username, r.kit_name, r.kit_quantity, Number(r.total_amount), r.status])).toEqual([
      ["old_a", "Registration", 1, 100, "confirmed"], ["old_b", "Registration", 1, 100, "pending_verification"], ["old_c", "Registration", 1, 100, "cancelled"], ["old_d", null, 1, 0, "confirmed"],
    ]);
    expect(rows.every((r) => r.kit_unit_price !== undefined)).toBe(true);
    // the old 13-argument function is gone and the new one exists with the kit arguments
    const fn = (await old.query("select pronargs from pg_proc where proname = 'submit_registration'")).rows;
    expect(fn.map((f) => f.pronargs)).toEqual([15]);
  });
});

describe("004 change log", () => {
  it("records admin edits with who/what, redacts personal data, and cannot be written or read by others", async () => {
    const ev = await mkEvent();
    await asUser("admin");
    await db.query("update public.events set title = 'Renamed' where id = $1", [ev]);
    await asUser("alice");
    const r = await submit("alice", ev);
    await asSuper();
    await db.exec(`update public.registrations set name = 'Secret Name', kit_claimed = true where event_id = '${ev}'`);

    await asUser("admin");
    const ch = (await db.query("select * from public.change_log where event_id = $1 order by id", [ev])).rows;
    const ev1 = ch.find((c) => c.table_name === "events" && c.action === "update");
    expect(ev1.actor_email).toBe("admin@example.com");
    expect(ev1.changes.title.new).toBe("Renamed");
    const reg = ch.filter((c) => c.table_name === "registrations");
    expect(reg.some((c) => c.action === "insert")).toBe(true);
    const upd = reg.find((c) => c.action === "update");
    expect(upd.changes.name).toBe("[changed]");
    expect(upd.changes.kit_claimed.new).toBe("true");
    expect(JSON.stringify(ch.map((c) => [c.label, c.changes]))).not.toMatch(/Secret Name|alice@example\.com|09171234567/);
    expect(ch.some((c) => c.table_name === "payments" && c.action === "insert")).toBe(true);

    await asUser("alice");
    expect((await db.query("select * from public.change_log")).rows).toHaveLength(0);
    await fails(db.query("insert into public.change_log (table_name, action) values ('x','insert')"), /row-level security|permission/);
    await asUser("admin");
    await db.query("update public.change_log set label = 'x'");
    await db.query("delete from public.change_log");
    expect((await db.query("select count(*)::int as n from public.change_log")).rows[0].n).toBeGreaterThan(0);
    expect(r).toBeTruthy();
  });

  it("logs role changes but not sign-ups, and skips updates that only touch ignored columns", async () => {
    await asSuper();
    await db.exec(`update public.profiles set role = 'admin' where id = '${ids.bob}'`);
    await db.exec(`update public.profiles set role = 'attendee' where id = '${ids.bob}'`);
    const ev = await mkEvent();
    const before = (await db.query("select count(*)::int as n from public.change_log where event_id = $1", [ev])).rows[0].n;
    await db.exec(`update public.events set updated_at = now() + interval '1 second' where id = '${ev}'`).catch(() => {});
    const after = (await db.query("select count(*)::int as n from public.change_log where event_id = $1", [ev])).rows[0].n;
    expect(after).toBe(before);
    const roles = (await db.query("select action, changes from public.change_log where table_name = 'profiles' and row_id = $1", [ids.bob])).rows;
    expect(roles.length).toBe(2);
    expect(roles[0].changes.role.new).toBe("admin");
    expect((await db.query("select count(*)::int as n from public.change_log where table_name = 'profiles' and action = 'insert'")).rows[0].n).toBe(0);
  });
});

describe("005 underpayment email", () => {
  it("the underpaid email tells people to send only the remaining amount (new and existing events)", async () => {
    await asSuper();
    const d = (await db.query("select * from public.default_email_template('payment_underpaid')")).rows[0];
    for (const body of [d.html_body, d.text_body]) { expect(body).toContain("send only the remaining"); expect(body).toContain("{{Amount Due}}"); expect(body).not.toContain("resubmit your payment with the new receipt"); }
    const ev = await mkEvent();
    const t = (await db.query("select html_body, text_body from public.email_templates where event_id = $1 and kind = 'payment_underpaid'", [ev])).rows[0];
    expect(t.html_body).toContain("send only the remaining");
    expect(t.text_body).toContain("You do not need to pay the full amount again");
  });
});

describe("006 one kit per form", () => {
  it("new kits default to one per form and the database refuses a quantity above 1", async () => {
    await asSuper();
    const ev = await mkEvent();
    const kit = (await db.query("insert into public.event_kits (event_id, name, unit_price) values ($1,'Solo kit',100) returning id, max_per_order", [ev])).rows[0];
    expect(kit.max_per_order).toBe(1);
    await asUser("alice");
    await fails(submit("alice", ev, { x: "solo_a", kit: kit.id, qty: 2, amount: 200 }), "INVALID_QUANTITY");
    const ok = await submit("alice", ev, { x: "solo_a", kit: kit.id, qty: 1, amount: 100 });
    expect(await regRow(ok.registration_id)).toMatchObject({ kit_name: "Solo kit", kit_quantity: 1 });
  });
});

describe("007 free reference number", () => {
  it("accepts a reference exactly as the bank shows it (letters, hyphens, short or long), still refuses duplicates", async () => {
    await asSuper();
    const ev = await mkEvent();
    await asUser("alice");
    const a = await submit("alice", ev, { x: "ref_a", ref: "GC-2024-ab12" });
    const pay = (await db.query("select reference_number from public.payments where id = $1", [a.payment_id])).rows[0];
    expect(pay.reference_number).toBe("GC-2024-ab12");                                         // hyphens and letters are kept
    const b = await submit("alice", ev, { x: "ref_b", ref: "42" });                            // a short one is fine too
    expect(b.payment_id).toBeTruthy();
    await fails(submit("alice", ev, { x: "ref_c", ref: "GC-2024-ab12" }), "DUPLICATE_REFERENCE");
    await fails(submit("alice", ev, { x: "ref_d", ref: "GC-2024 -ab12" }), "DUPLICATE_REFERENCE");   // spaces are ignored when comparing
  });
});

describe("008 banner coming soon", () => {
  it("defaults to off, and only an admin can switch it on", async () => {
    await asSuper();
    const ev = await mkEvent();
    expect((await db.query("select banner_coming_soon from public.events where id = $1", [ev])).rows[0].banner_coming_soon).toBe(false);
    await asUser("alice");
    await db.query("update public.events set banner_coming_soon = true where id = $1", [ev]);
    expect((await db.query("select banner_coming_soon from public.events where id = $1", [ev])).rows[0].banner_coming_soon).toBe(false);   // RLS: no row was updated
    await asUser("admin");
    await db.query("update public.events set banner_coming_soon = true where id = $1", [ev]);
    expect((await db.query("select banner_coming_soon from public.events where id = $1", [ev])).rows[0].banner_coming_soon).toBe(true);
  });
});

describe("010 products", () => {
  const add = (title, o = {}) => db.query("insert into public.products (artist, title, price, discount_percent, active) values ('A', $1, $2, $3, $4)", [title, o.price ?? 10, o.off ?? 0, o.active ?? true]);
  it("only admins can add or change products", async () => {
    await asUser("alice");
    await fails(add("Nope"), "row-level security");
    await asUser("admin");
    await add("Visible one");
    await add("Hidden one", { active: false });
  });
  it("visitors, signed in or not, see only the products that are switched on", async () => {
    for (const who of [null, "alice"]) {
      await asUser(who);
      const rows = (await db.query("select title from public.products where title in ('Visible one', 'Hidden one')")).rows;
      expect(rows.map((r) => r.title)).toEqual(["Visible one"]);
    }
    await asUser("alice");
    await db.query("update public.products set title = 'Hacked' where title = 'Visible one'");
    expect((await row("select count(*)::int as n from public.products where title = 'Hacked'")).n).toBe(0);   // RLS: no row was updated
  });
  it("rejects a price of 0, a discount above 90 and a blank title", async () => {
    await asUser("admin");
    await fails(add("Free", { price: 0 }), "products_price_check");
    await fails(add("Too cheap", { off: 95 }), "discount_percent_check");
    await fails(add("   "), "title_check");
  });
});

describe("011 orders", () => {
  const items = (...a) => JSON.stringify(a.map(([product_id, quantity]) => ({ product_id, quantity })));
  const place = async (who, it, o = {}) => {
    const r = await db.query("select public.place_order($1::jsonb,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r",
      [it, "Juan", who + "@example.com", o.phone ?? "09171234567", "12 Rizal St.", "Makati", o.postal ?? "1210", null, "Juan D.", o.ref ?? String(Math.floor(1e11 + Math.random() * 9e11)), o.receipt ?? `${ids[who]}/${randomUUID()}.jpg`]);
    return r.rows[0].r;
  };
  let p1, p2, hidden;
  it("setup: products and payment settings", async () => {
    await asUser("admin");
    p1 = (await db.query("insert into public.products (artist, title, price) values ('A', 'One', 12.50) returning id")).rows[0].id;
    p2 = (await db.query("insert into public.products (artist, title, price) values ('B', 'Two', 20) returning id")).rows[0].id;
    hidden = (await db.query("insert into public.products (artist, title, price, active) values ('C', 'Hidden', 5, false) returning id")).rows[0].id;
    await db.query("update public.shop_settings set shipping_fee_php = 100, gcash_account_number = '09170000000' where id");
  });
  it("prices the order in pesos from the products table", async () => {
    await asUser("alice");
    const r = await place("alice", items([p1, 2], [p2, 1]));
    expect(r.order_number).toMatch(/^TF-\d{6}$/);
    expect(Number(r.total_php)).toBe(45);                      // 12.50 x 2 + 20: items only, shipping is paid separately later
    const o = await row("select * from public.orders where id = $1", [r.id]);
    expect(o).toMatchObject({ status: "pending", phone: "+639171234567" });
    expect(Number(o.subtotal_php)).toBe(45);
    expect((await row("select count(*)::int as n from public.order_items where order_id = $1", [r.id])).n).toBe(2);
    await asUser("admin");
    await db.query("update public.products set price = 99 where id = $1", [p1]);
    expect(Number((await row("select unit_price_php from public.order_items where order_id = $1 and title = 'One'", [r.id])).unit_price_php)).toBe(12.5);   // old orders keep their price
    await db.query("update public.products set price = 12.50 where id = $1", [p1]);
  });
  it("rejects hidden products, bad quantities, bad details and another person's receipt", async () => {
    await asUser("bob");
    await fails(place("bob", items([hidden, 1])), "PRODUCT_UNAVAILABLE");
    await fails(place("bob", items([p1, 0])), "INVALID_QUANTITY");
    await fails(place("bob", items([p1, 11])), "INVALID_QUANTITY");
    await fails(place("bob", "[]"), "INVALID_ITEMS");
    await fails(place("bob", items([p1, 1]), { phone: "123" }), "INVALID_PHONE");
    await fails(place("bob", items([p1, 1]), { postal: "12" }), "INVALID_POSTAL");
    await fails(place("bob", items([p1, 1]), { receipt: `${ids.alice}/${randomUUID()}.jpg` }), "INVALID_RECEIPT");
    await asUser(null);
    await fails(place("bob", items([p1, 1])), "NOT_SIGNED_IN");
  });
  it("one GCash reference pays for one live order", async () => {
    await asUser("carol");
    await place("carol", items([p1, 1]), { ref: "REF-DUP-1" });
    await fails(place("carol", items([p1, 1]), { ref: "REF-DUP- 1" }), "DUPLICATE_REFERENCE");
  });
  it("shoppers read only their own orders and cannot write them; admins can read and update", async () => {
    await asUser("dave");
    const r = await place("dave", items([p1, 1]));
    await asUser("erin");
    expect((await db.query("select id from public.orders where id = $1", [r.id])).rows).toHaveLength(0);
    expect((await db.query("select id from public.order_items where order_id = $1", [r.id])).rows).toHaveLength(0);
    await fails(db.query("insert into public.orders (order_number, user_id, name, email, phone, address, city, postal_code, subtotal_php, total_php, sender_name, reference_number) values ('X', $1, 'a', 'a@b.co', '1', 'a', 'a', '1234', 1, 1, 'a', 'zz')", [ids.erin]), "row-level security");
    await asUser("dave");
    expect((await db.query("select id from public.orders where id = $1", [r.id])).rows).toHaveLength(1);
    await db.query("update public.orders set status = 'paid' where id = $1", [r.id]);
    expect((await row("select status from public.orders where id = $1", [r.id])).status).toBe("pending");   // RLS: no row was updated
    await asUser("admin");
    await db.query("update public.orders set status = 'paid' where id = $1", [r.id]);
    expect((await row("select status from public.orders where id = $1", [r.id])).status).toBe("paid");
  });
  it("checkout stays closed until a GCash number is set, and only admins can change the settings", async () => {
    await asUser("alice");
    await db.query("update public.shop_settings set shipping_fee_php = 1 where id");
    expect(Number((await row("select shipping_fee_php from public.shop_settings")).shipping_fee_php)).toBe(100);
    await asUser("admin");
    await db.query("update public.shop_settings set gcash_account_number = null where id");
    await asUser("frank");
    await fails(place("frank", items([p1, 1])), "PAYMENT_NOT_SET_UP");
    await asUser("admin");
    await db.query("update public.shop_settings set gcash_account_number = '09170000000' where id");
  });
  it("shipping is paid separately: the admin sets the fee, the shopper pays, the admin confirms, then it can ship", async () => {
    const sql = (q, a) => db.query(q, a);
    const rec = () => `${ids.carol}/${randomUUID()}.jpg`;
    await asUser("carol");
    const r = await place("carol", items([p1, 1]));
    let o = await row("select * from public.orders where id = $1", [r.id]);
    expect(o).toMatchObject({ shipping_status: "none", shipping_fee_php: null });
    expect(Number(o.total_php)).toBe(12.5);                                           // charged for the items only
    await asUser("carol");
    await fails(sql("select public.set_order_shipping($1, 150)", [r.id]), "FORBIDDEN");        // not an admin
    await asUser("admin");
    await fails(sql("select public.set_order_shipping($1, 150)", [r.id]), "ORDER_NOT_PAID");   // the order is not confirmed yet
    await sql("update public.orders set status = 'paid' where id = $1", [r.id]);
    await fails(sql("update public.orders set status = 'shipped' where id = $1", [r.id]), "orders_ship_after_shipping_paid");
    await fails(sql("select public.set_order_shipping($1, -5)", [r.id]), "INVALID_FEE");
    expect((await sql("select public.set_order_shipping($1, 150) as r", [r.id])).rows[0].r).toMatchObject({ shipping_status: "awaiting_payment" });
    await sql("select public.set_order_shipping($1, 175)", [r.id]);                    // the fee can still change before the shopper pays
    await asUser("dave");
    await fails(sql("select public.submit_shipping_payment($1,'Dave D.','SHIPREF-X',$2)", [r.id, `${ids.dave}/${randomUUID()}.jpg`]), "NOT_FOUND");   // someone else's order
    await asUser("carol");
    await fails(sql("select public.submit_shipping_payment($1,'','SHIPREF-1',$2)", [r.id, rec()]), "INVALID_SENDER");
    await fails(sql("select public.submit_shipping_payment($1,'Carol C.','SHIPREF-1',$2)", [r.id, `${ids.alice}/${randomUUID()}.jpg`]), "INVALID_RECEIPT");
    await fails(sql("select public.submit_shipping_payment($1,'Carol C.','REF-DUP-1',$2)", [r.id, rec()]), "DUPLICATE_REFERENCE");   // already used for an order
    await sql("select public.submit_shipping_payment($1,'Carol C.','SHIPREF-1',$2)", [r.id, rec()]);
    o = await row("select * from public.orders where id = $1", [r.id]);
    expect(o).toMatchObject({ shipping_status: "pending_review", shipping_sender_name: "Carol C.", shipping_reference_number: "SHIPREF-1" });
    expect(Number(o.shipping_fee_php)).toBe(175);
    await asUser("carol");
    await fails(sql("select public.submit_shipping_payment($1,'Carol C.','SHIPREF-2',$2)", [r.id, rec()]), "SHIPPING_NOT_DUE");   // already sent
    await asUser("admin");
    await fails(sql("select public.set_order_shipping($1, 10)", [r.id]), "SHIPPING_LOCKED");
    await fails(sql("select public.review_shipping_payment($1, false, '  ')", [r.id]), "REASON_REQUIRED");
    await sql("select public.review_shipping_payment($1, false, 'The receipt is blurry')", [r.id]);
    o = await row("select * from public.orders where id = $1", [r.id]);
    expect(o).toMatchObject({ shipping_status: "awaiting_payment", shipping_note: "The receipt is blurry", shipping_reference_number: null });
    await asUser("carol");
    await sql("select public.submit_shipping_payment($1,'Carol C.','SHIPREF-1',$2)", [r.id, rec()]);   // the same reference can be sent again after a rejection
    await asUser("alice");
    await fails(sql("select public.review_shipping_payment($1, true, null)", [r.id]), "FORBIDDEN");
    await asUser("admin");
    await sql("select public.review_shipping_payment($1, true, null)", [r.id]);
    await sql("update public.orders set status = 'shipped', courier = 'LBC', tracking_number = 'LBC-123' where id = $1", [r.id]);       // allowed now
    await fails(sql("update public.orders set courier = '   ' where id = $1", [r.id]), "courier_check");
    await fails(sql("update public.orders set tracking_number = repeat('x', 61) where id = $1", [r.id]), "tracking_number_check");
    await asUser("carol");
    expect(await row("select courier from public.orders where id = $1", [r.id])).toEqual({ courier: "LBC" });
    await asUser("admin");
    expect((await row("select status, shipping_status from public.orders where id = $1", [r.id]))).toEqual({ status: "shipped", shipping_status: "paid" });
  });
  it("the shopper picks a preferred courier until the order ships; nobody else can", async () => {
    const sql = (q, a) => db.query(q, a);
    await asUser("carol");
    const r = await place("carol", items([p1, 1]));
    await sql("select public.set_preferred_courier($1, 'LBC')", [r.id]);                    // while pending
    expect((await row("select preferred_courier from public.orders where id = $1", [r.id])).preferred_courier).toBe("LBC");
    await asUser("carol");
    await sql("select public.set_preferred_courier($1, '  Mr. Speedy  ')", [r.id]);          // changed, trimmed, any name
    await fails(sql("select public.set_preferred_courier($1, '   ')", [r.id]), "INVALID_COURIER");
    await fails(sql("select public.set_preferred_courier($1, repeat('x', 61))", [r.id]), "INVALID_COURIER");
    await asUser("dave");
    await fails(sql("select public.set_preferred_courier($1, 'LBC')", [r.id]), "NOT_FOUND");   // someone else's order
    await asUser(null);
    await fails(sql("select public.set_preferred_courier($1, 'LBC')", [r.id]), "permission denied");
    await asUser("admin");
    expect((await row("select preferred_courier from public.orders where id = $1", [r.id])).preferred_courier).toBe("Mr. Speedy");
    await asUser("admin");
    await sql("update public.orders set status = 'paid' where id = $1", [r.id]);
    await asUser("carol");
    await sql("select public.set_preferred_courier($1, 'J&T Express')", [r.id]);             // still allowed once paid
    await asUser("admin");
    await sql("select public.set_order_shipping($1, 120)", [r.id]);                           // the fee is set: the shopper's choice is locked
    await asUser("carol");
    await fails(sql("select public.set_preferred_courier($1, 'LBC')", [r.id]), "COURIER_LOCKED");
    await asUser("admin");
    await sql("update public.orders set preferred_courier = 'Lalamove' where id = $1", [r.id]);   // an admin can still change it
    expect((await row("select preferred_courier from public.orders where id = $1", [r.id])).preferred_courier).toBe("Lalamove");
    await asUser("carol");
    await sql("update public.orders set preferred_courier = 'LBC' where id = $1", [r.id]);       // the shopper cannot write the order directly
    expect((await row("select preferred_courier from public.orders where id = $1", [r.id])).preferred_courier).toBe("Lalamove");
    await asUser("admin");
    await sql("update public.orders set shipping_status = 'paid' where id = $1", [r.id]);
    await sql("update public.orders set status = 'shipped', courier = 'J&T Express' where id = $1", [r.id]);
    await asUser("carol");
    await fails(sql("select public.set_preferred_courier($1, 'LBC')", [r.id]), "ORDER_LOCKED");   // shipped: too late
  });
  it("underpaid: the admin asks for the remaining amount, the shopper pays it, the admin confirms it, and a reference is never reused", async () => {
    const sql = (q, a) => db.query(q, a);
    const rec = () => `${ids.carol}/${randomUUID()}.jpg`;
    await asUser("carol");
    const r = await place("carol", items([p1, 2]));                                            // 25 for the items
    await asUser("alice");
    await fails(sql("select public.request_balance($1, 'items', 10, null)", [r.id]), "FORBIDDEN");
    await asUser("admin");
    await fails(sql("select public.request_balance($1, 'items', -1, null)", [r.id]), "INVALID_BALANCE");
    await fails(sql("select public.request_balance($1, 'items', 30, null)", [r.id]), "INVALID_BALANCE");          // never more than the order asks for
    await fails(sql("select public.request_balance($1, 'shipping', 5, null)", [r.id]), "SHIPPING_NOT_PENDING");
    expect((await sql("select public.request_balance($1, 'items', 10, 'Receipt shows 15') as r", [r.id])).rows[0].r).toMatchObject({ balance_status: "awaiting_payment" });
    await fails(sql("update public.orders set status = 'paid' where id = $1", [r.id]), "orders_balance_blocks_paid");   // cannot be paid while an amount is missing
    await asUser("dave");
    await fails(sql("select public.submit_balance_payment($1,'Dave D.','BAL-X',$2)", [r.id, `${ids.dave}/${randomUUID()}.jpg`]), "NOT_FOUND");
    await asUser("carol");
    await fails(sql("select public.submit_balance_payment($1,'Carol C.','REF-DUP-1',$2)", [r.id, rec()]), "DUPLICATE_REFERENCE");   // already used on another order
    await sql("select public.submit_balance_payment($1,'Carol C.','BAL-1',$2)", [r.id, rec()]);
    await fails(sql("select public.submit_balance_payment($1,'Carol C.','BAL-2',$2)", [r.id, rec()]), "BALANCE_NOT_DUE");   // already sent
    await asUser("admin");
    await fails(sql("select public.request_balance($1, 'items', 5, null)", [r.id]), "BALANCE_LOCKED");                    // review what was sent first
    await fails(sql("select public.review_balance_payment($1, false, '  ')", [r.id]), "REASON_REQUIRED");
    await sql("select public.review_balance_payment($1, false, 'Blurry receipt')", [r.id]);
    let o = (await sql("select balance_status, balance_note, balance_reference_number from public.orders where id = $1", [r.id])).rows[0];
    expect(o).toEqual({ balance_status: "awaiting_payment", balance_note: "Blurry receipt", balance_reference_number: null });
    await asUser("carol");
    await sql("select public.submit_balance_payment($1,'Carol C.','BAL-1',$2)", [r.id, rec()]);                         // the same reference again after a rejection
    await asUser("alice");
    await fails(sql("select public.review_balance_payment($1, true, null)", [r.id]), "FORBIDDEN");
    await asUser("admin");
    await sql("select public.review_balance_payment($1, true, null)", [r.id]);
    o = (await sql("select balance_status, balance_paid_php from public.orders where id = $1", [r.id])).rows[0];
    expect({ s: o.balance_status, paid: Number(o.balance_paid_php) }).toEqual({ s: "none", paid: 10 });
    await sql("update public.orders set status = 'paid' where id = $1", [r.id]);                                          // now it can be paid
    // the shipping fee can be short too
    await sql("select public.set_order_shipping($1, 100)", [r.id]);
    await asUser("carol");
    await sql("select public.submit_shipping_payment($1,'Carol C.','SHIP-B',$2)", [r.id, rec()]);
    await asUser("admin");
    await sql("select public.request_balance($1, 'shipping', 40, null)", [r.id]);
    await fails(sql("select public.review_shipping_payment($1, true, null)", [r.id]), "BALANCE_OPEN");                    // not while 40 is missing
    await asUser("carol");
    await sql("select public.submit_balance_payment($1,'Carol C.','BAL-2',$2)", [r.id, rec()]);
    await asUser("admin");
    await sql("select public.review_balance_payment($1, true, null)", [r.id]);
    await sql("select public.review_shipping_payment($1, true, null)", [r.id]);
    expect((await sql("select shipping_status, balance_status from public.orders where id = $1", [r.id])).rows[0]).toEqual({ shipping_status: "paid", balance_status: "none" });
    await asUser("carol");
    await fails(place("carol", items([p1, 1]), { ref: "BAL-2" }), "DUPLICATE_REFERENCE");                                  // an extra payment's reference cannot pay another order
    await fails(place("carol", items([p1, 1]), { ref: "BAL-1" }), "DUPLICATE_REFERENCE");                                  // not even an earlier one, though it is no longer in a column
    await asUser("admin");
    const kept = await sql("select balance_references from public.orders where id = $1", [r.id]);
    expect(kept.rows[0].balance_references).toEqual([{ for: "items", reference: "BAL-1" }, { for: "shipping", reference: "BAL-2" }]);   // each one is kept, with what it paid for, in order
    const logged = JSON.stringify((await sql("select changes from public.change_log where table_name = 'orders' and row_id = $1", [r.id])).rows);
    expect(logged).not.toContain("BAL-1");                                                                                  // the change log never copies a reference
    expect(logged).not.toContain("BAL-2");
    await asUser("admin");
    await sql("update public.orders set status = 'shipped', courier = 'LBC' where id = $1", [r.id]);
  });
  it("free shipping (fee 0) needs no payment", async () => {
    await asUser("carol");
    const r = await place("carol", items([p1, 1]));
    await asUser("admin");
    await db.query("update public.orders set status = 'paid' where id = $1", [r.id]);
    expect((await db.query("select public.set_order_shipping($1, 0) as r", [r.id])).rows[0].r).toMatchObject({ shipping_status: "paid" });
    await db.query("update public.orders set status = 'shipped' where id = $1", [r.id]);
  });
});

describe("021 product categories", () => {
  it("starts with the usual categories, in order, and everyone can read them", async () => {
    for (const who of [null, "alice"]) {
      await asUser(who);
      expect((await db.query("select name from public.product_categories order by id")).rows.map((r) => r.name))
        .toEqual(["BEST", "ALBUM", "Drama/Movie", "DVD", "PHOTOBOOK", "MD", "2027 Season's Greetings"]);
    }
  });
  it("only admins add categories; names are unique ignoring case, and All and Pre-Order are reserved", async () => {
    await asUser("alice");
    await fails(db.query("insert into public.product_categories (name) values ('Lightstick')"), "row-level security");
    await asUser("admin");
    await db.query("insert into public.product_categories (name) values ('Lightstick')");
    await fails(db.query("insert into public.product_categories (name) values ('LIGHTSTICK')"), "product_categories_name_key");
    await fails(db.query("insert into public.product_categories (name) values ('all')"), "product_categories_name_check");
    await fails(db.query("insert into public.product_categories (name) values ('Pre-Order')"), "product_categories_name_check");
    await fails(db.query("insert into public.product_categories (name) values (' padded ')"), "product_categories_name_check");
    await fails(db.query("insert into public.product_categories (name) values (repeat('x', 41))"), "product_categories_name_check");
  });
  it("deleting a category removes it from every product; only admins can", async () => {
    await asUser("admin");
    await db.query("insert into public.products (artist, title, price, categories) values ('A', 'Cat one', 5, array['Lightstick', 'DVD']), ('B', 'Cat two', 6, array['DVD']), ('C', 'Cat three', 7, array['MD'])");
    await asUser("alice");
    await fails(db.query("select public.delete_product_category('Lightstick')"), "FORBIDDEN");
    await asUser("admin");
    expect((await db.query("select public.delete_product_category('Lightstick') as n")).rows[0].n).toBe(1);   // one product had it
    expect((await db.query("select name from public.product_categories where name = 'Lightstick'")).rows).toHaveLength(0);
    expect((await db.query("select categories from public.products where title = 'Cat one'")).rows[0].categories).toEqual(["DVD"]);
    expect((await db.query("select categories from public.products where title = 'Cat three'")).rows[0].categories).toEqual(["MD"]);   // others untouched
    await asUser(null);
    await fails(db.query("select public.delete_product_category('DVD')"), "permission denied");
  });
});

describe("023 couriers", () => {
  it("starts with the usual couriers, in order, and everyone can read them", async () => {
    for (const who of [null, "alice"]) {
      await asUser(who);
      expect((await db.query("select name from public.couriers order by id")).rows.map((r) => r.name))
        .toEqual(["J&T Express", "LBC", "JRS Express", "Ninja Van", "Flash Express", "2GO", "Lalamove", "Grab Express", "Pick-up by the shopper"]);
    }
  });
  it("only admins add or delete couriers; names are unique ignoring case and \"Other\" is reserved", async () => {
    await asUser("alice");
    await fails(db.query("insert into public.couriers (name) values ('Entrego')"), "row-level security");
    await db.query("delete from public.couriers where name = 'LBC'");                                           // RLS: nothing is deleted
    expect((await row("select count(*)::int as n from public.couriers where name = 'LBC'")).n).toBe(1);
    await asUser("admin");
    await db.query("insert into public.couriers (name) values ('Entrego')");
    await fails(db.query("insert into public.couriers (name) values ('ENTREGO')"), "couriers_name_key");
    await fails(db.query("insert into public.couriers (name) values ('other')"), "couriers_name_check");
    await fails(db.query("insert into public.couriers (name) values (' padded ')"), "couriers_name_check");
    await fails(db.query("insert into public.couriers (name) values (repeat('x', 61))"), "couriers_name_check");
  });
  it("deleting a courier leaves orders that already use it untouched", async () => {
    await asUser("admin");
    const o = (await db.query("select id from public.orders where courier = 'LBC' limit 1")).rows[0];
    await db.query("delete from public.couriers where name = 'LBC'");
    expect((await row("select count(*)::int as n from public.couriers where name = 'LBC'")).n).toBe(0);
    if (o) expect((await row("select courier from public.orders where id = $1", [o.id])).courier).toBe("LBC");
  });
});

describe("025 universal change log", () => {
  const logged = async (table, label) => (await db.query("select * from public.change_log where table_name = $1 and label = $2 order by id", [table, label])).rows;
  it("records the shop too: products, categories, couriers, checkout settings and email wording", async () => {
    await asUser("admin");
    await db.query("insert into public.products (artist, title, price, info_description) values ('Log', 'Logged product', 50, 'a long description')");
    await db.query("update public.products set price = 60 where title = 'Logged product'");
    await db.query("insert into public.product_categories (name) values ('Logged category')");
    await db.query("insert into public.couriers (name) values ('Logged courier')");
    await db.query("update public.shop_settings set gcash_account_name = 'LO**ED' where id");
    await db.query("insert into public.order_email_templates (kind, subject, heading, body) values ('order_cancelled', 'S', 'H', 'a private-ish body') on conflict (kind) do update set body = excluded.body");
    const p = await logged("products", "Log: Logged product");
    expect(p.map((r) => r.action)).toEqual(["insert", "update"]);
    expect(p[1].changes).toEqual({ price: { old: "50.00", new: "60.00" } });                   // only what changed, with the old and new values
    expect(p[0].changes.info_description).toBe("[changed]");                                   // long texts are not copied
    expect((await logged("product_categories", "Logged category"))[0].actor_email).toContain("admin");
    expect((await logged("couriers", "Logged courier")).length).toBe(1);
    expect((await logged("shop_settings", "checkout settings")).length).toBeGreaterThan(0);
    expect((await logged("order_email_templates", "order_cancelled")).length).toBeGreaterThan(0);
    await db.query("delete from public.order_email_templates where kind = 'order_cancelled'");          // leave no wording behind for the tests that follow
    await db.query("delete from public.couriers where name = 'Logged courier'");
    expect((await logged("couriers", "Logged courier")).map((r) => r.action)).toEqual(["insert", "delete"]);
  });
  it("records orders without copying the shopper's details", async () => {
    const pid = (await row("select id from public.products where title = 'Logged product'")).id;        // (row() runs as the super user, so look it up first)
    await asUser("alice");
    const r = (await db.query("select public.place_order($1::jsonb,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r",
      [JSON.stringify([{ product_id: pid, quantity: 1 }]), "Alice Real Name", "alice@example.com", "09171234567", "99 Secret St.", "Makati City, Metro Manila (NCR)", "1210", null, "Alice A.", "LOGREF-1", `${ids.alice}/${randomUUID()}.jpg`])).rows[0].r;
    await asUser("admin");
    await db.query("update public.orders set status = 'paid' where id = $1", [r.id]);
    const rows = await logged("orders", `order ${r.order_number}`);
    expect(rows.map((x) => x.action)).toEqual(["insert", "update"]);
    expect(rows[0].actor_email).toBe("alice@example.com");                                       // who placed it
    const all = JSON.stringify(rows.map((x) => x.changes));
    for (const secret of ["Alice Real Name", "99 Secret St.", "09171234567", "LOGREF-1", "Alice A.", "alice@example.com"]) expect(all).not.toContain(secret);
    expect(rows[0].changes.address).toBe("[changed]");
    expect(rows[1].changes).toEqual({ status: { old: "pending", new: "paid" } });
  });
  it("is still read-only and only admins can read it", async () => {
    await asUser("alice");
    expect((await db.query("select * from public.change_log")).rows).toHaveLength(0);
    await asUser("admin");
    await fails(db.query("insert into public.change_log (table_name, action) values ('x','insert')"), "row-level security");
  });
});

describe("028 admin can delete orders", () => {
  const place = async (who, ref) => {
    const pid = (await row("select id from public.products where title = 'Logged product'")).id;
    await asUser(who);
    return (await db.query("select public.place_order($1::jsonb,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r",
      [JSON.stringify([{ product_id: pid, quantity: 1 }]), "Delete Me Person", who + "@example.com", "09171234567", "7 Gone St.", "Makati City, Metro Manila (NCR)", "1210", null, "D. Me", ref, `${ids[who]}/${randomUUID()}.jpg`])).rows[0].r;
  };
  it("a shopper cannot delete an order, not even their own; nothing is removed", async () => {
    const r = await place("erin", "DEL-REF-1");
    await db.query("delete from public.orders where id = $1", [r.id]);                      // RLS: no row is deleted
    expect((await row("select count(*)::int as n from public.orders where id = $1", [r.id])).n).toBe(1);
    await asUser("dave");
    await db.query("delete from public.orders where id = $1", [r.id]);
    expect((await row("select count(*)::int as n from public.orders where id = $1", [r.id])).n).toBe(1);
  });
  it("an admin deletes an order with its items and email log, and the Change log records it without personal details", async () => {
    const r = await place("frank", "DEL-REF-2");
    await asSuper();
    await db.query("insert into public.order_emails (order_id, kind, recipient, status) values ($1, 'order_paid', 'x@y.co', 'sent')", [r.id]);
    expect((await row("select count(*)::int as n from public.order_items where order_id = $1", [r.id])).n).toBe(1);
    await asUser("admin");
    const gone = await db.query("delete from public.orders where id = $1 returning id", [r.id]);
    expect(gone.rows).toHaveLength(1);                                                       // the admin page checks this to know it worked
    expect((await row("select count(*)::int as n from public.orders where id = $1", [r.id])).n).toBe(0);
    expect((await row("select count(*)::int as n from public.order_items where order_id = $1", [r.id])).n).toBe(0);
    expect((await row("select count(*)::int as n from public.order_emails where order_id = $1", [r.id])).n).toBe(0);
    await asUser("admin");
    const log = (await db.query("select action, actor_email, changes from public.change_log where table_name = 'orders' and row_id = $1 order by id", [r.id])).rows;
    expect(log.map((x) => x.action)).toEqual(["insert", "delete"]);
    expect(log[1].actor_email).toContain("admin");
    const all = JSON.stringify(log);
    for (const secret of ["Delete Me Person", "7 Gone St.", "09171234567", "DEL-REF-2", "D. Me"]) expect(all).not.toContain(secret);
  });
});

describe("029 product variations", () => {
  let prod, other, vA, vB, vOld;
  const place = async (who, lines, ref) => {
    await asUser(who);
    return db.query("select public.place_order($1::jsonb,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r",
      [JSON.stringify(lines), "V Person", who + "@example.com", "09171234567", "1 Version St.", "Makati City, Metro Manila (NCR)", "1210", null, "V P.", ref, `${ids[who]}/${randomUUID()}.jpg`]).then((r) => r.rows[0].r);
  };
  it("setup: a product with two versions and one hidden, and another without any", async () => {
    await asUser("admin");
    prod = (await db.query("insert into public.products (artist, title, price) values ('V', 'Versioned', 500) returning id")).rows[0].id;
    other = (await db.query("insert into public.products (artist, title, price) values ('V', 'Plain', 200) returning id")).rows[0].id;
    vA = (await db.query("insert into public.product_variations (product_id, name, position) values ($1, 'Version A', 0) returning id", [prod])).rows[0].id;            // no price: the product's
    vB = (await db.query("insert into public.product_variations (product_id, name, price, position) values ($1, 'Version B', 650.50, 1) returning id", [prod])).rows[0].id;
    vOld = (await db.query("insert into public.product_variations (product_id, name, active, position) values ($1, 'Retired', false, 2) returning id", [prod])).rows[0].id;
    expect(vA && vB && vOld).toBeTruthy();
  });
  it("everyone sees the active versions of an active product; only admins see or change the rest", async () => {
    for (const who of [null, "alice"]) {
      await asUser(who);
      expect((await db.query("select name from public.product_variations where product_id = $1 order by position", [prod])).rows.map((r) => r.name)).toEqual(["Version A", "Version B"]);
    }
    await asUser("admin");
    expect((await db.query("select count(*)::int as n from public.product_variations where product_id = $1", [prod])).rows[0].n).toBe(3);
    await asUser("alice");
    await fails(db.query("insert into public.product_variations (product_id, name) values ($1, 'Sneaky')", [prod]), "row-level security");
    await db.query("update public.product_variations set price = 1 where id = $1", [vB]);
    await asUser("admin");
    expect(Number((await db.query("select price from public.product_variations where id = $1", [vB])).rows[0].price)).toBe(650.5);      // unchanged
  });
  it("names are unique within a product (any capitals), trimmed, and a price is above 0", async () => {
    await asUser("admin");
    await fails(db.query("insert into public.product_variations (product_id, name) values ($1, 'VERSION a')", [prod]), "product_variations_name_key");
    await db.query("insert into public.product_variations (product_id, name) values ($1, 'Version A')", [other]);                      // the same name on another product is fine
    await fails(db.query("insert into public.product_variations (product_id, name) values ($1, ' padded ')", [prod]), "product_variations_name_check");
    await fails(db.query("insert into public.product_variations (product_id, name, price) values ($1, 'Free', 0)", [prod]), "product_variations_price_check");
    await db.query("delete from public.product_variations where product_id = $1", [other]);
  });
  it("an order for a product with versions must name one of them, and is priced from it", async () => {
    await asUser("carol");
    await fails(place("carol", [{ product_id: prod, quantity: 1 }], "VAR-1"), "VARIATION_REQUIRED");                                        // no version chosen
    await fails(place("carol", [{ product_id: prod, variation_id: vOld, quantity: 1 }], "VAR-2"), "VARIATION_REQUIRED");                    // a retired one
    await asUser("admin");
    const stranger = (await db.query("insert into public.product_variations (product_id, name) values ($1, 'Elsewhere') returning id", [other])).rows[0].id;
    await fails(place("carol", [{ product_id: prod, variation_id: stranger, quantity: 1 }], "VAR-3"), "VARIATION_REQUIRED");                // a version of another product
    await asUser("admin");                                                                                                                   // (place() signed in as the shopper)
    await db.query("delete from public.product_variations where id = $1", [stranger]);                                                       // Plain has no versions again
    const r = await place("carol", [{ product_id: prod, variation_id: vB, quantity: 2 }, { product_id: prod, variation_id: vA, quantity: 1 }, { product_id: other, quantity: 1 }], "VAR-4");
    expect(Number(r.total_php)).toBe(2 * 650.5 + 500 + 200);                                                                                // B has its own price, A uses the product's, Plain has no versions
    await asUser("admin");
    const lines = (await db.query("select title, variation_name, unit_price_php, quantity from public.order_items where order_id = $1 order by variation_name nulls last", [r.id])).rows;
    expect(lines.map((l) => [l.title, l.variation_name, Number(l.unit_price_php), l.quantity])).toEqual([["Versioned", "Version A", 500, 1], ["Versioned", "Version B", 650.5, 2], ["Plain", null, 200, 1]]);
  });
  it("a product without versions still orders as before, and a stray version id is ignored", async () => {
    await asUser("dave");
    const r = await place("dave", [{ product_id: other, variation_id: vA, quantity: 1 }], "VAR-5");
    expect(Number(r.total_php)).toBe(200);
  });
  it("an old order keeps the name and price it was bought at, even when the version changes or goes", async () => {
    await asUser("admin");
    const r = (await db.query("select id from public.orders where reference_number = 'VAR-4'")).rows[0];
    await db.query("update public.product_variations set name = 'Renamed', price = 9999 where id = $1", [vB]);
    let line = (await db.query("select variation_name, unit_price_php from public.order_items where order_id = $1 and variation_name = 'Version B'", [r.id])).rows[0];
    expect(Number(line.unit_price_php)).toBe(650.5);
    await db.query("delete from public.product_variations where id = $1", [vB]);
    line = (await db.query("select variation_id, variation_name, unit_price_php from public.order_items where order_id = $1 and variation_name = 'Version B'", [r.id])).rows[0];
    expect(line.variation_id).toBeNull();                                                      // the link is gone, the record stays
    expect(Number(line.unit_price_php)).toBe(650.5);
  });
  it("deleting a product removes its versions, and the Change log records the changes", async () => {
    await asUser("admin");
    const log = (await db.query("select action, label from public.change_log where table_name = 'product_variations' order by id")).rows;
    expect(log.some((x) => x.action === "insert" && x.label === "variation Version A of Versioned")).toBe(true);
    expect(log.some((x) => x.action === "delete")).toBe(true);
    const tmp = (await db.query("insert into public.products (artist, title, price) values ('T', 'Temp', 5) returning id")).rows[0].id;
    await db.query("insert into public.product_variations (product_id, name) values ($1, 'Gone soon')", [tmp]);
    await db.query("delete from public.products where id = $1", [tmp]);
    expect((await db.query("select count(*)::int as n from public.product_variations where product_id = $1", [tmp])).rows[0].n).toBe(0);
  });
});

describe("030 layers of variations", () => {
  it("a phone: every combination is bought and priced as before, and the order keeps its name", async () => {
    await asUser("admin");
    const phone = (await db.query(`insert into public.products (artist, title, price, variation_layers) values ('Maker', 'Phone X', 30000,
      '[{"name":"Color","values":["Black","White"]},{"name":"Storage","values":["128GB","256GB"]}]'::jsonb) returning id`)).rows[0].id;
    const mk = async (c, s, price, active = true) => (await db.query("insert into public.product_variations (product_id, name, price, options, active) values ($1, $2, $3, $4::jsonb, $5) returning id",
      [phone, `${c} / ${s}`, price, JSON.stringify({ Color: c, Storage: s }), active])).rows[0].id;
    const v = { b128: await mk("Black", "128GB", null), b256: await mk("Black", "256GB", 35000), w128: await mk("White", "128GB", null), w256: await mk("White", "256GB", 35000, false) };
    expect((await db.query("select variation_layers from public.products where id = $1", [phone])).rows[0].variation_layers).toHaveLength(2);
    await asUser("alice");
    const sees = (await db.query("select name from public.product_variations where product_id = $1 order by name", [phone])).rows.map((r) => r.name);
    expect(sees).toEqual(["Black / 128GB", "Black / 256GB", "White / 128GB"]);                    // the one not for sale is hidden
    const place = (lines, ref) => db.query("select public.place_order($1::jsonb,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r",
      [JSON.stringify(lines), "P Person", "alice@example.com", "09171234567", "1 Phone St.", "Makati City, Metro Manila (NCR)", "1210", null, "P P.", ref, `${ids.alice}/${randomUUID()}.jpg`]).then((r) => r.rows[0].r);
    await fails(place([{ product_id: phone, variation_id: v.w256, quantity: 1 }], "PH-1"), "VARIATION_REQUIRED");              // not for sale
    const r = await place([{ product_id: phone, variation_id: v.b256, quantity: 1 }, { product_id: phone, variation_id: v.w128, quantity: 2 }], "PH-2");
    expect(Number(r.total_php)).toBe(35000 + 2 * 30000);
    await asUser("admin");
    const lines = (await db.query("select variation_name, unit_price_php, quantity from public.order_items where order_id = $1 order by variation_name", [r.id])).rows;
    expect(lines.map((l) => [l.variation_name, Number(l.unit_price_php), l.quantity])).toEqual([["Black / 256GB", 35000, 1], ["White / 128GB", 30000, 2]]);
  });
  it("the layers and the choices are stored in the right shape", async () => {
    await asUser("admin");
    await fails(db.query("insert into public.products (artist, title, price, variation_layers) values ('M', 'Bad', 1, '{}'::jsonb)"), "products_variation_layers_check");        // must be a list
    await fails(db.query("insert into public.products (artist, title, price, variation_layers) values ('M', 'Bad2', 1, '[{},{},{},{}]'::jsonb)"), "products_variation_layers_check");   // at most 3 layers
    const p = (await db.query("select id from public.products where title = 'Phone X'")).rows[0].id;
    await fails(db.query("insert into public.product_variations (product_id, name, options) values ($1, 'Odd', '[1]'::jsonb)", [p]), "product_variations_options_check");
    expect((await db.query("select count(*)::int as n from public.products where variation_layers = '[]'::jsonb")).rows[0].n).toBeGreaterThan(0);                                   // the default is none
  });
});

describe("031 variation stock", () => {
  const place = (lines, ref) => db.query("select public.place_order($1::jsonb,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r",
    [JSON.stringify(lines), "S Person", "alice@example.com", "09171234567", "1 Stock St.", "Makati City, Metro Manila (NCR)", "1210", null, "S P.", ref, `${ids.alice}/${randomUUID()}.jpg`]).then((r) => r.rows[0].r);
  const stockOf = async (id) => { await asUser("admin"); return (await db.query("select stock from public.product_variations where id = $1", [id])).rows[0].stock; };
  async function setup() {
    await asUser("admin");
    const prod = (await db.query("insert into public.products (artist, title, price) values ('Maker', 'Stocked', 100) returning id")).rows[0].id;
    const mk = async (name, stock) => (await db.query("insert into public.product_variations (product_id, name, stock) values ($1, $2, $3) returning id", [prod, name, stock])).rows[0].id;
    return { prod, counted: await mk("Counted", 5), free: await mk("Not counted", null), none: await mk("Gone", 0) };
  }
  it("takes what was bought off the stock, leaves uncounted versions alone, and refuses to oversell", async () => {
    const { prod, counted, free, none } = await setup();
    await asUser("alice");
    const r = await place([{ product_id: prod, variation_id: counted, quantity: 2 }, { product_id: prod, variation_id: free, quantity: 9 }], "ST-1");
    expect(await stockOf(counted)).toBe(3);
    expect(await stockOf(free)).toBeNull();
    await asUser("alice");
    await fails(place([{ product_id: prod, variation_id: counted, quantity: 4 }], "ST-2"), "OUT_OF_STOCK");      // only 3 left
    await fails(place([{ product_id: prod, variation_id: none, quantity: 1 }], "ST-3"), "OUT_OF_STOCK");         // sold out
    await fails(place([{ product_id: prod, variation_id: free, quantity: 1 }, { product_id: prod, variation_id: counted, quantity: 9 }], "ST-4"), "OUT_OF_STOCK");
    expect(await stockOf(counted)).toBe(3);                                                                       // a refused order changes nothing
    expect(r.id).toBeTruthy();
  });
  it("gives the stock back when an order is cancelled (once) or deleted", async () => {
    const { prod, counted } = await setup();
    await asUser("alice");
    const a = await place([{ product_id: prod, variation_id: counted, quantity: 2 }], "ST-5");
    const b = await place([{ product_id: prod, variation_id: counted, quantity: 3 }], "ST-6");
    expect(await stockOf(counted)).toBe(0);
    await asUser("admin");
    await db.query("update public.orders set status = 'cancelled' where id = $1", [a.id]);
    expect(await stockOf(counted)).toBe(2);
    await db.query("update public.orders set status = 'cancelled' where id = $1", [a.id]);                       // again: nothing more is returned
    expect(await stockOf(counted)).toBe(2);
    await db.query("delete from public.orders where id = $1", [a.id]);                                            // already cancelled: not returned twice
    expect(await stockOf(counted)).toBe(2);
    await db.query("delete from public.orders where id = $1", [b.id]);                                            // an active order that is deleted gives it back
    expect(await stockOf(counted)).toBe(5);
  });
  it("stock cannot be negative", async () => {
    const { prod } = await setup();
    await fails(db.query("insert into public.product_variations (product_id, name, stock) values ($1, 'Bad', -1)", [prod]), "stock");
  });
});

describe("012 order emails", () => {
  it("only admins can read the email log, and nobody can write it from the browser", async () => {
    await asSuper();
    const o = (await db.query("select id, user_id from public.orders limit 1")).rows[0];
    await db.query("insert into public.order_emails (order_id, kind, recipient, status) values ($1, 'order_received', 'a@b.co', 'sent')", [o.id]);
    await asUser("admin");
    expect((await db.query("select id from public.order_emails where order_id = $1", [o.id])).rows.length).toBeGreaterThan(0);
    await asUser("erin");
    expect((await db.query("select id from public.order_emails where order_id = $1", [o.id])).rows).toHaveLength(0);
    await fails(db.query("insert into public.order_emails (order_id, kind, recipient, status) values ($1, 'order_paid', 'a@b.co', 'sent')", [o.id]), "row-level security");
  });
});

describe("013 order email templates", () => {
  const ins = (kind = "order_paid", subject = "S", heading = "H", body = "B") => db.query("insert into public.order_email_templates (kind, subject, heading, body) values ($1,$2,$3,$4)", [kind, subject, heading, body]);
  it("only admins can read or write the wording", async () => {
    await asUser("alice");
    await fails(ins(), "row-level security");
    await asUser("admin");
    await ins("order_paid", "Paid {{Order Number}}");
    await asUser("alice");
    expect((await db.query("select kind from public.order_email_templates")).rows).toHaveLength(0);
    await asUser("admin");
    expect((await db.query("select kind from public.order_email_templates")).rows).toHaveLength(1);
  });
  it("rejects empty text, an unknown kind and a second row for the same email", async () => {
    await asUser("admin");
    await fails(ins("order_shipped", "  "), "subject_check");
    await fails(ins("order_unknown"), "kind_check");
    await fails(ins("order_paid"), "duplicate key");
  });
});

describe("slugs (migration 032)", () => {
  it("gives every event and product a unique, URL-safe slug, and fills a missing one from the title", async () => {
    const { rows: ev } = await db.query("select slug from events");
    expect(ev.length).toBeGreaterThan(0);
    for (const r of ev) expect(r.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(new Set(ev.map((r) => r.slug)).size).toBe(ev.length);
    const a = await db.query("insert into events (title, event_date, capacity, ticket_prefix) values ('Fan Meet: Dec 12!', now() + interval '30 days', 10, 'FANMEET') returning slug");
    expect(a.rows[0].slug).toBe("fan-meet-dec-12");
    const b = await db.query("insert into events (title, event_date, capacity, ticket_prefix) values ('Fan Meet: Dec 12!', now() + interval '30 days', 10, 'FANMEET2') returning slug");
    expect(b.rows[0].slug).toBe("fan-meet-dec-12-2");
  });
  it("cleans up a slug an admin types, and keeps it unique", async () => {
    const r = await db.query("update events set slug = '  Fan Meet: Dec 12! ' where ticket_prefix = 'FANMEET2' returning slug");
    expect(r.rows[0].slug).toBe("fan-meet-dec-12-2");   // already taken by the first one, so it gets a number
    const p = await db.query("insert into products (artist, title, price) values ('IVE', 'Light Stick (Ver. 2)', 1200) returning slug");
    expect(p.rows[0].slug).toBe("light-stick-ver-2");
  });
});

describe("event tagline (migration 033)", () => {
  it("is optional, and limited to 120 characters", async () => {
    const ok = await db.query("insert into events (title, event_date, capacity, ticket_prefix, tagline) values ('Tag A', now() + interval '30 days', 10, 'TAGA', 'A night to remember') returning tagline");
    expect(ok.rows[0].tagline).toBe("A night to remember");
    const none = await db.query("insert into events (title, event_date, capacity, ticket_prefix) values ('Tag B', now() + interval '30 days', 10, 'TAGB') returning tagline");
    expect(none.rows[0].tagline).toBeNull();
    await expect(db.query("insert into events (title, event_date, capacity, ticket_prefix, tagline) values ('Tag C', now() + interval '30 days', 10, 'TAGC', $1)", ["x".repeat(121)])).rejects.toThrow();
  });
});

describe("home banner settings (migration 034)", () => {
  it("everyone can read them, but only an admin can change them (a visitor's update changes nothing)", async () => {
    await asUser(null);
    expect((await db.query("select banner_path from public.home_settings")).rows).toHaveLength(1);
    await asUser("alice");
    await db.query("update public.home_settings set banner_path = 'home/x.jpg', banner_decorative = true where id");
    await expect(db.query("insert into public.home_settings (id) values (false)")).rejects.toThrow();
    expect((await row("select banner_path from public.home_settings")).banner_path).toBeNull();
    await asUser("admin");
    await db.query("update public.home_settings set banner_path = 'home/x.jpg', banner_alt = 'A crowd at the show' where id");
    expect((await row("select banner_alt from public.home_settings")).banner_alt).toBe("A crowd at the show");
  });
  it("needs alt text for a picture unless it is marked decorative, and keeps one row only", async () => {
    await asUser("admin");
    await expect(db.query("update public.home_settings set banner_path = 'home/y.jpg', banner_alt = '  ', banner_decorative = false where id")).rejects.toThrow();
    await db.query("update public.home_settings set banner_path = 'home/y.jpg', banner_alt = null, banner_decorative = true where id");
    await expect(db.query("insert into public.home_settings (id) values (false)")).rejects.toThrow();
  });
  it("forgets a featured event that is deleted", async () => {
    await asSuper();
    const e = (await db.query("insert into events (title, event_date, capacity, ticket_prefix) values ('Feat', now() + interval '30 days', 10, 'FEAT') returning id")).rows[0];
    await db.query("update public.home_settings set featured_event_id = $1 where id", [e.id]);
    await db.query("delete from events where id = $1", [e.id]);
    expect((await row("select featured_event_id from public.home_settings")).featured_event_id).toBeNull();
  });
});

describe("the price list (migration 039)", () => {
  const priced = `packages = '[{"name":"A","price":3500}]', add_ons = '[{"name":"B","price":800}]'`;
  const seen = async (who) => { await asUser(who); return (await db.query("select published from public.service_settings")).rows.length; };
  it("starts hidden: only an admin can read it, and only an admin can change it", async () => {
    expect(await seen(null)).toBe(0); expect(await seen("alice")).toBe(0); expect(await seen("admin")).toBe(1);
    await asUser("alice");
    await db.query("update public.service_settings set not_included = 'hacked' where id");
    expect((await row("select not_included from public.service_settings")).not_included).not.toBe("hacked");
  });
  it("cannot be published while a package or an add-on has no price, or with no packages", async () => {
    await asUser("admin");
    for (const set of ["published = true", `published = true, packages = '[]', add_ons = '[]'`, `published = true, packages = '[{"name":"A","price":3500}]'`, `published = true, packages = '[{"name":"A","price":0}]', add_ons = '[]'`, `published = true, packages = '[{"name":"A","price":"3500"}]', add_ons = '[]'`, `published = true, packages = '[{"name":"A"}]', add_ons = '[]'`])
      await expect(db.query(`update public.service_settings set ${set} where id`), set).rejects.toThrow(/service_prices_complete/);
  });
  it("once published, everyone can read it but still only an admin can change it; hiding it works too", async () => {
    await asUser("admin");
    await db.query(`update public.service_settings set published = true, ${priced} where id`);
    expect(await seen(null)).toBe(1); expect(await seen("alice")).toBe(1);
    await db.query("update public.service_settings set published = false where id");      // alice: changes nothing
    expect(await seen(null)).toBe(1);
    await expect(db.query("insert into public.service_settings (id) values (true)")).rejects.toThrow();
    await asUser("admin");
    await db.query("update public.service_settings set published = false where id");
    expect(await seen(null)).toBe(0);
  });
});

describe("035 stock of the item itself", () => {
  const place = (lines, ref) => db.query("select public.place_order($1::jsonb,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r",
    [JSON.stringify(lines), "S Person", "alice@example.com", "09171234567", "1 Stock St.", "Makati City, Metro Manila (NCR)", "1210", null, "S P.", ref, `${ids.alice}/${randomUUID()}.jpg`]).then((r) => r.rows[0].r);
  const productStock = async (id) => { await asUser("admin"); return (await db.query("select stock from public.products where id = $1", [id])).rows[0].stock; };
  const mkProduct = async (stock) => { await asUser("admin"); return (await db.query("insert into public.products (artist, title, price, stock) values ('Maker', 'Plain', 100, $1) returning id", [stock])).rows[0].id; };

  it("a product with no versions takes its own stock down, in one step, and refuses to oversell", async () => {
    const prod = await mkProduct(3);
    await asUser("alice");
    await place([{ product_id: prod, quantity: 2 }], "IS-1");
    expect(await productStock(prod)).toBe(1);
    await asUser("alice");
    await fails(place([{ product_id: prod, quantity: 2 }], "IS-2"), "OUT_OF_STOCK");
    expect(await productStock(prod)).toBe(1);                                  // a refused order changes nothing
    await asUser("alice");
    await place([{ product_id: prod, quantity: 1 }], "IS-3");
    await asUser("alice");
    await fails(place([{ product_id: prod, quantity: 1 }], "IS-4"), "OUT_OF_STOCK");      // at 0 it is sold out
  });
  it("an empty stock is not counted, so it is always available", async () => {
    const prod = await mkProduct(null);
    await asUser("alice");
    await place([{ product_id: prod, quantity: 10 }], "IS-5");
    expect(await productStock(prod)).toBeNull();
  });
  it("a refused line puts nothing of the other lines back out of stock (all or nothing)", async () => {
    const a = await mkProduct(5), b = await mkProduct(0);
    await asUser("alice");
    await fails(place([{ product_id: a, quantity: 2 }, { product_id: b, quantity: 1 }], "IS-6"), "OUT_OF_STOCK");
    expect(await productStock(a)).toBe(5);
  });
  it("cancelling or deleting a live order puts the product's stock back, once", async () => {
    const prod = await mkProduct(4);
    await asUser("alice");
    const o = await place([{ product_id: prod, quantity: 3 }], "IS-7");
    expect(await productStock(prod)).toBe(1);
    await asUser("admin");
    await db.query("update public.orders set status = 'cancelled' where id = $1", [o.id]);
    expect(await productStock(prod)).toBe(4);
    await db.query("delete from public.orders where id = $1", [o.id]);          // already cancelled: not returned twice
    expect(await productStock(prod)).toBe(4);
  });
  it("the price comes from the database, never from the browser", async () => {
    const prod = await mkProduct(5);
    await asUser("alice");
    const r = await db.query("select public.place_order($1::jsonb,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r",
      [JSON.stringify([{ product_id: prod, quantity: 2, price: 1, unit_price_php: 1 }]), "S Person", "alice@example.com", "09171234567", "1 Stock St.", "Makati City, Metro Manila (NCR)", "1210", null, "S P.", "IS-8", `${ids.alice}/${randomUUID()}.jpg`]);
    expect(Number(r.rows[0].r.total_php)).toBe(200);
  });
  it("only an admin can change a product's stock, and it cannot be negative", async () => {
    const prod = await mkProduct(5);
    await asUser("alice");
    await db.query("update public.products set stock = 999 where id = $1", [prod]);        // a visitor's update changes nothing
    expect(await productStock(prod)).toBe(5);
    await asUser("admin");
    await fails(db.query("update public.products set stock = -1 where id = $1", [prod]), "stock");
  });
});

describe("036 pre-order period", () => {
  const place = (lines, ref) => db.query("select public.place_order($1::jsonb,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r",
    [JSON.stringify(lines), "S Person", "alice@example.com", "09171234567", "1 Pre St.", "Makati City, Metro Manila (NCR)", "1210", null, "S P.", ref, `${ids.alice}/${randomUUID()}.jpg`]).then((r) => r.rows[0].r);
  const mk = async (preOrder, startsDays, endsDays) => {
    await asUser("admin");
    return (await db.query("insert into public.products (artist, title, price, pre_order, pre_order_starts_on, pre_order_ends_on) values ('Maker', 'Pre', 100, $1, case when $2::int is null then null else public.manila_today() + $2::int end, case when $3::int is null then null else public.manila_today() + $3::int end) returning id",
      [preOrder, startsDays, endsDays])).rows[0].id;
  };
  it("sells inside the period, up to and including the last day, and refuses a day after it", async () => {
    const open = await mk(true, -2, 0), ended = await mk(true, -5, -1);
    await asUser("alice");
    await place([{ product_id: open, quantity: 1 }], "PO-1");                                  // today is the last day: still open
    await asUser("alice");
    await fails(place([{ product_id: ended, quantity: 1 }], "PO-2"), "PREORDER_ENDED");
  });
  it("refuses before the start date", async () => {
    const soon = await mk(true, 3, 10);
    await asUser("alice");
    await fails(place([{ product_id: soon, quantity: 1 }], "PO-3"), "PREORDER_NOT_STARTED");
  });
  it("empty dates mean no limit, and dates are ignored once it is not a pre-order any more", async () => {
    const nolimit = await mk(true, null, null), normal = await mk(false, -5, -1);
    await asUser("alice");
    await place([{ product_id: nolimit, quantity: 1 }], "PO-4");
    await asUser("alice");
    await place([{ product_id: normal, quantity: 1 }], "PO-5");
  });
  it("one ended pre-order refuses the whole order, and the end cannot come before the start", async () => {
    const open = await mk(true, null, 5), ended = await mk(true, -5, -1);
    await asUser("alice");
    await fails(place([{ product_id: open, quantity: 1 }, { product_id: ended, quantity: 1 }], "PO-6"), "PREORDER_ENDED");
    await asUser("admin");
    await fails(db.query("insert into public.products (artist, title, price, pre_order, pre_order_starts_on, pre_order_ends_on) values ('M', 'Bad', 1, true, '2030-02-01', '2030-01-01')"), "pre_order_period");
  });
  it("evaluates the day in Philippine time", async () => {
    await asSuper();
    const r = (await db.query("select public.manila_today() = (now() at time zone 'Asia/Manila')::date as same")).rows[0];
    expect(r.same).toBe(true);
  });
  it("only an admin can set the dates", async () => {
    const prod = await mk(true, null, 5);
    await asUser("alice");
    await db.query("update public.products set pre_order_ends_on = public.manila_today() - 1 where id = $1", [prod]);
    await place([{ product_id: prod, quantity: 1 }], "PO-7");                                 // still sells: the visitor's update changed nothing
  });
});

describe("home hero text (migration 037)", () => {
  it("is optional, limited in length, and only an admin can change it", async () => {
    await asUser("alice");
    await db.query("update public.home_settings set hero_headline = 'Hacked' where id");
    expect((await row("select hero_headline from public.home_settings")).hero_headline).toBeNull();
    await asUser("admin");
    await db.query("update public.home_settings set hero_headline = 'Fan meet night', hero_description = 'Come hang out.' where id");
    expect(await row("select hero_headline, hero_description from public.home_settings")).toEqual({ hero_headline: "Fan meet night", hero_description: "Come hang out." });
    await asUser("admin");
    await expect(db.query("update public.home_settings set hero_headline = $1 where id", ["x".repeat(121)])).rejects.toThrow();
    await expect(db.query("update public.home_settings set hero_description = $1 where id", ["x".repeat(301)])).rejects.toThrow();
  });
});
