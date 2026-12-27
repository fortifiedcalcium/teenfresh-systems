<script setup lang="ts">
import { supabase } from "~/lib/supabaseClient";
import { INCLUDES_MAX, MAX_ADD_ONS, MAX_PACKAGES, NAME_MAX, NOT_INCLUDED_MAX, SUMMARY_MAX, addOnFromForm, packageFromForm, packageToForm, validatePriceList } from "~/lib/services";
import type { AddOnForm, PackageForm, PriceList, ServiceAddOn, ServicePackage } from "~/lib/services";

// Admin: the price list on /services, and whether visitors can see it.
type Keyed<T> = T & { key: number };
const toast = useToast();
const loaded = ref(false);
const missing = ref(false);        // migration 039 has not run
const saving = ref(false);
const error = ref("");
const live = ref(false);           // what visitors see now
const published = ref(false);
const packages = ref<Keyed<PackageForm>[]>([]);
const addOns = ref<Keyed<AddOnForm>[]>([]);
const notIncluded = ref("");
let next = 0;

onMounted(async () => {
  const { data, error: err } = await supabase.from("service_settings").select("*").maybeSingle();
  if (err || !data) { missing.value = true; loaded.value = true; return; }
  packages.value = (data.packages as ServicePackage[]).map((p) => ({ ...packageToForm(p), key: next++ }));
  addOns.value = (data.add_ons as ServiceAddOn[]).map((a) => ({ name: a.name, price: a.price ?? "", key: next++ }));
  notIncluded.value = data.not_included || "";
  live.value = published.value = data.published;
  loaded.value = true;
});
const list = computed<PriceList>(() => ({ packages: packages.value.map(packageFromForm), add_ons: addOns.value.map(addOnFromForm), not_included: notIncluded.value.trim() || null }));

async function focusOn(id: string) { await nextTick(); document.getElementById(id)?.focus(); }
function addPackage() { const key = next++; packages.value.push({ name: "", summary: "", includes: "", price: "", key }); focusOn(`pkg-${key}-name`); }
function addAddOn() { const key = next++; addOns.value.push({ name: "", price: "", key }); focusOn(`add-${key}-name`); }
function removePackage(i: number) { packages.value.splice(i, 1); focusOn("add-package"); }
function removeAddOn(i: number) { addOns.value.splice(i, 1); focusOn("add-addon"); }
function moveUp(i: number) { const [p] = packages.value.splice(i, 1); packages.value.splice(i - 1, 0, p); focusOn(`pkg-${p.key}-name`); }

async function save() {
  error.value = validatePriceList(list.value, published.value);
  if (error.value) return;
  saving.value = true;
  const { data, error: err } = await supabase.from("service_settings").update({ ...list.value, published: published.value, updated_at: new Date().toISOString() }).eq("id", true).select("published");
  saving.value = false;
  if (err || !data?.length) { error.value = err?.message || "The price list was not saved. Refresh the page and try again."; return; }
  live.value = published.value;
  clearNuxtData("price-list");       // the menu and the page read the new list
  toast(live.value ? "Price list saved and shown on the site" : "Price list saved, hidden from the site", "success");
}
</script>

<template>
  <div class="space-y-4">
    <h1 class="flex items-center gap-2 text-2xl"><IconTag />Price list</h1>
    <AdminSwitch group="events" />
    <p class="text-sm text-ink-muted">The packages and prices on the Services page. Changes show up straight away; no redeploy is needed.</p>
    <Loading v-if="!loaded" label="Loading price list…" />
    <Alert v-else-if="missing" tone="bad">The price list is not set up yet. Run migration 039_service_prices.sql in Supabase first.</Alert>
    <template v-else>
      <form class="space-y-4" novalidate aria-label="Price list" @submit.prevent="save">
        <section class="card space-y-4 p-4" aria-labelledby="packages-h">
          <h2 id="packages-h" class="text-lg font-black">Packages</h2>
          <fieldset v-for="(p, i) in packages" :key="p.key" class="space-y-3 rounded-2xl border border-brand-sky p-4">
            <legend class="px-1 font-black">{{ p.name.trim() || `Package ${i + 1}` }}</legend>
            <div class="grid gap-3 sm:grid-cols-[1fr_10rem]">
              <Field :id="`pkg-${p.key}-name`" v-slot="a" label="Name" required><input v-bind="a" v-model="p.name" class="input" :maxlength="NAME_MAX"></Field>
              <Field :id="`pkg-${p.key}-price`" v-slot="a" label="Price (₱)"><input v-bind="a" v-model="p.price" class="input" inputmode="decimal" autocomplete="off"></Field>
            </div>
            <Field :id="`pkg-${p.key}-summary`" v-slot="a" label="Who it is for"><input v-bind="a" v-model="p.summary" class="input" :maxlength="SUMMARY_MAX"></Field>
            <Field :id="`pkg-${p.key}-includes`" v-slot="a" label="What is included" hint="One item per line."><textarea v-bind="a" v-model="p.includes" class="input" rows="4" :maxlength="INCLUDES_MAX" /></Field>
            <div class="flex flex-wrap gap-2">
              <button v-if="i > 0" type="button" class="btn-secondary" @click="moveUp(i)">Move up<span class="sr-only"> {{ p.name }}</span></button>
              <button type="button" class="btn-secondary" @click="removePackage(i)"><IconTrash />Remove<span class="sr-only"> {{ p.name || "package" }}</span></button>
            </div>
          </fieldset>
          <button v-if="packages.length < MAX_PACKAGES" id="add-package" type="button" class="btn-secondary" @click="addPackage">Add a package</button>
        </section>
        <section class="card space-y-4 p-4" aria-labelledby="addons-h">
          <h2 id="addons-h" class="text-lg font-black">Add-ons</h2>
          <div v-for="(o, i) in addOns" :key="o.key" class="grid items-end gap-3 border-b border-brand-sky pb-4 sm:grid-cols-[1fr_10rem_auto]" role="group" :aria-label="o.name.trim() || `Add-on ${i + 1}`">
            <Field :id="`add-${o.key}-name`" v-slot="a" label="Name" required><input v-bind="a" v-model="o.name" class="input" :maxlength="NAME_MAX"></Field>
            <Field :id="`add-${o.key}-price`" v-slot="a" label="Price (₱)"><input v-bind="a" v-model="o.price" class="input" inputmode="decimal" autocomplete="off"></Field>
            <button type="button" class="btn-secondary justify-self-start" @click="removeAddOn(i)"><IconTrash />Remove<span class="sr-only"> {{ o.name || "add-on" }}</span></button>
          </div>
          <button v-if="addOns.length < MAX_ADD_ONS" id="add-addon" type="button" class="btn-secondary" @click="addAddOn">Add an add-on</button>
          <Field id="not-included" v-slot="a" label="What is not included" hint="A short line under the prices. Leave it empty to show nothing."><input v-bind="a" v-model="notIncluded" class="input" :maxlength="NOT_INCLUDED_MAX"></Field>
        </section>
        <section class="card space-y-3 p-4" aria-labelledby="show-h">
          <h2 id="show-h" class="text-lg font-black">Show on the site</h2>
          <label class="flex min-h-target items-center gap-2 font-semibold"><input v-model="published" type="checkbox" class="check"> Show the Services page and its menu link to visitors</label>
          <p class="text-sm text-ink-muted">{{ live ? "Visitors can see the price list now." : "The price list is hidden from visitors now." }} Every package and add-on needs a price before it can be shown.</p>
          <Alert v-if="error" tone="bad">{{ error }}</Alert>
          <button type="submit" class="btn-primary" :disabled="saving">{{ saving ? "Saving…" : "Save" }}</button>
        </section>
      </form>
      <section class="space-y-3" aria-labelledby="preview-h">
        <h2 id="preview-h" class="text-lg font-black">Preview</h2>
        <PriceTickets :list="list" heading="h3" />
      </section>
    </template>
  </div>
</template>
