import createMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";

// Next 16 calls this file "proxy" (formerly middleware). It only picks the locale from the URL / Accept-Language.
// No IP lookup and no location: the visitor's city is chosen in the browser.
export default createMiddleware(routing);

export const config = {
  // Everything except API routes, Next internals and files with an extension.
  matcher: "/((?!api|_next|_vercel|.*\\..*).*)",
};
