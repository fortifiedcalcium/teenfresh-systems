<script setup lang="ts">
import { CONTACT_URL } from "~/lib/services";

const { data: list } = await usePriceList();
useSeo({ title: "Services", description: "Packages and prices for fan events run with Teenfresh: registration, kits and the event day.", path: "/services", noindex: !list.value });
// while the price list is hidden this address is a real 404 for search engines (the page still shows a friendly message)
if (import.meta.server && !list.value) setResponseStatus(useRequestEvent()!, 404);
</script>

<template>
  <section class="space-y-6" aria-labelledby="services-title">
    <div class="rounded-[2rem] bg-brand-cream p-6 sm:p-8"><h1 id="services-title" class="hero2__title text-4xl sm:text-5xl">Event services</h1></div>
    <template v-if="list">
      <PriceTickets :list="list" />
      <a :href="CONTACT_URL" class="bbtn bbtn--accent" target="_blank" rel="noopener noreferrer">Message us on Facebook<span class="sr-only"> (opens in a new tab)</span></a>
    </template>
    <Empty v-else>Our price list is not available right now. Check back soon!</Empty>
  </section>
</template>
