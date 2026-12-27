-- 039: The price list on /services, edited from Admin > Events > Price list. Run AFTER 038_shipping_info_unlimited.sql. Safe to run more than once.
-- One row holds the packages, the add-ons and the "not included" line. Visitors can read it only while it is published; only admins can change it.
-- It starts hidden, with example packages and NO prices, and the database refuses to publish it until everything on it has a price.

create table if not exists public.service_settings (
  id            boolean primary key default true check (id),                           -- one row only
  published     boolean not null default false,
  packages      jsonb not null default '[]'::jsonb check (jsonb_typeof(packages) = 'array' and char_length(packages::text) <= 20000),   -- [{name, summary, includes: [text], price}]
  add_ons       jsonb not null default '[]'::jsonb check (jsonb_typeof(add_ons) = 'array' and char_length(add_ons::text) <= 10000),     -- [{name, price}]
  not_included  text check (not_included is null or char_length(not_included) <= 300),
  updated_at    timestamptz not null default now(),
  constraint service_prices_complete check (not published or (
    packages <> '[]'::jsonb
    and not jsonb_path_exists(packages, '$[*] ? (!exists(@.price ? (@ > 0)))')
    and not jsonb_path_exists(add_ons,  '$[*] ? (!exists(@.price ? (@ > 0)))')
  ))
);

insert into public.service_settings (id, packages, add_ons, not_included) values (true,
  '[{"name": "Registration", "summary": "For fans who already have a venue and kits", "includes": ["Event page", "Online sign-up form", "GCash receipt checking", "QR tickets"], "price": null},
    {"name": "Registration + kits", "summary": "For cupsleeve events with up to 30 guests", "includes": ["Everything in Registration", "Event poster", "Printed cupsleeves", "Printed photocards"], "price": null},
    {"name": "Full event", "summary": "We run it with you from planning to the day", "includes": ["Everything in Registration + kits", "Venue coordination", "Event-day team", "Online sale of extra kits"], "price": null}]',
  '[{"name": "10 extra kits", "price": null}, {"name": "Poster only", "price": null}, {"name": "Online kit shop", "price": null}, {"name": "Check-in team", "price": null}]',
  'Venue rental, food and drinks are not included.')
on conflict do nothing;

alter table public.service_settings enable row level security;
drop policy if exists service_settings_read  on public.service_settings;
drop policy if exists service_settings_admin on public.service_settings;
create policy service_settings_read  on public.service_settings for select to anon, authenticated using (published);
create policy service_settings_admin on public.service_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
