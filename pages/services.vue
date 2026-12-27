<script setup lang="ts">
import { ADD_ONS, CONTACT_URL, NOT_INCLUDED, PACKAGES, SAMPLE_PRICES, wholePeso } from "~/lib/services";

definePageMeta({ middleware: ["services"] });
useSeo({ title: "Services", description: "Packages and prices for fan events run with Teenfresh: registration, kits and the event day.", path: "/services", noindex: SAMPLE_PRICES });
const TONES = { mint: "bg-brand-mint", sky: "bg-brand-sky", cream: "bg-brand-cream" };
</script>

<template>
  <section class="space-y-6" aria-labelledby="services-title">
    <div class="flex flex-wrap items-center justify-between gap-4 rounded-[2rem] bg-brand-cream p-6 sm:p-8">
      <h1 id="services-title" class="hero2__title text-4xl sm:text-5xl">Event services</h1>
      <p v-if="SAMPLE_PRICES" class="rounded-full bg-ink px-4 py-2 text-sm font-bold text-brand-ivory">Sample prices</p>
    </div>
    <ul class="space-y-5">
      <li v-for="p in PACKAGES" :key="p.name" class="svc">
        <div class="svc__body">
          <div>
            <h2 class="text-2xl font-black">{{ p.name }}</h2>
            <p class="mt-1 text-ink-muted">{{ p.summary }}</p>
          </div>
          <ul class="grid gap-x-6 gap-y-2 sm:grid-cols-2" :aria-label="`Included in ${p.name}`">
            <li v-for="i in p.includes" :key="i" class="flex items-start gap-2"><IconCheck class="mt-0.5 shrink-0 text-success" /><span>{{ i }}</span></li>
          </ul>
        </div>
        <p :class="['svc__price', TONES[p.tone]]"><strong class="text-4xl font-black">{{ wholePeso(p.price) }}</strong> <span>per event</span></p>
      </li>
    </ul>
    <div class="card-soft p-6 sm:p-8">
      <h2 class="text-2xl font-black">Add-ons</h2>
      <dl class="mt-3 grid gap-x-10 sm:grid-cols-2">
        <div v-for="a in ADD_ONS" :key="a.name" class="flex items-baseline justify-between gap-4 border-t border-brand-sky py-3"><dt>{{ a.name }}</dt><dd class="font-black">{{ wholePeso(a.price) }}</dd></div>
      </dl>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-4">
      <p>{{ NOT_INCLUDED }}</p>
      <a :href="CONTACT_URL" class="bbtn bbtn--accent" target="_blank" rel="noopener noreferrer">Message us on Facebook<span class="sr-only"> (opens in a new tab)</span></a>
    </div>
  </section>
</template>
