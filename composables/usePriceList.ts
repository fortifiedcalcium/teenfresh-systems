import { fetchPriceList } from "~/lib/services";

/** The published price list (null when there is none). The menu and the /services page share this one request. */
export const usePriceList = () => useAsyncData("price-list", fetchPriceList);
