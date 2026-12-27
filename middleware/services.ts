import { SERVICES_ENABLED } from "~/lib/features";

// The price list only exists while it is on (see SERVICES_ENABLED).
export default defineNuxtRouteMiddleware(() => { if (!SERVICES_ENABLED) return navigateTo("/", { replace: true }); });
