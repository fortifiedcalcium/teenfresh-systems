<script setup lang="ts">
import { servicePeso } from "~/lib/services";
import type { PriceList } from "~/lib/services";

// The price list: each package is a ticket with its price on the stub, then the add-ons. Used by /services and by the admin preview.
withDefaults(defineProps<{ list: PriceList; heading?: "h2" | "h3" }>(), { heading: "h2" });
const TONES = ["bg-brand-mint", "bg-brand-sky", "bg-brand-cream"];
</script>

<template>
  <div class="space-y-6">
    <ul class="space-y-5">
      <li v-for="(p, n) in list.packages" :key="n" class="svc">
        <div class="svc__body">
          <div>
            <component :is="heading" class="break-words text-2xl font-black">{{ p.name }}</component>
            <p v-if="p.summary" class="mt-1 text-ink-muted">{{ p.summary }}</p>
          </div>
          <ul v-if="p.includes.length" class="grid gap-x-6 gap-y-2 sm:grid-cols-2" :aria-label="`Included in ${p.name}`">
            <li v-for="(i, k) in p.includes" :key="k" class="flex min-w-0 items-start gap-2"><IconCheck class="mt-0.5 shrink-0 text-success" /><span class="min-w-0 break-words">{{ i }}</span></li>
          </ul>
        </div>
        <p :class="['svc__price', TONES[n % TONES.length]]"><strong class="text-4xl font-black">{{ servicePeso(p.price) }}</strong> <span>per event</span></p>
      </li>
    </ul>
    <div v-if="list.add_ons.length" class="card-soft p-6 sm:p-8">
      <component :is="heading" class="text-2xl font-black">Add-ons</component>
      <dl class="mt-3 grid gap-x-10 sm:grid-cols-2">
        <div v-for="(a, n) in list.add_ons" :key="n" class="flex items-baseline justify-between gap-4 border-t border-brand-sky py-3"><dt class="min-w-0 break-words">{{ a.name }}</dt><dd class="font-black">{{ servicePeso(a.price) }}</dd></div>
      </dl>
    </div>
    <p v-if="list.not_included">{{ list.not_included }}</p>
  </div>
</template>
