/** The shop (products, cart, checkout, orders) is on. To hide it again, build with VITE_SHOP_ENABLED=false
 *  (for example `VITE_SHOP_ENABLED=false npm run deploy`). */
export const SHOP_ENABLED = import.meta.env.VITE_SHOP_ENABLED !== "false";

/** The decorative card beside the sign-in and sign-up forms (the next event's poster and "Your tickets, all in one place.") is off for now.
 *  Set this to true to bring it back. */
export const AUTH_DECOR_ENABLED: boolean = false;

/** The Christmas decorations (string lights along the top, a little snow) show from 1 December to 6 January, on every page, and switch themselves off after.
 *  VITE_CHRISTMAS=false turns them off all year (the browser tests do this); VITE_CHRISTMAS=true turns them on all year. */
export function christmasOn(now: Date = new Date()): boolean {
  const flag = import.meta.env.VITE_CHRISTMAS;
  if (flag === "false") return false;
  if (flag === "true") return true;
  return now.getMonth() === 11 || (now.getMonth() === 0 && now.getDate() <= 6);
}
