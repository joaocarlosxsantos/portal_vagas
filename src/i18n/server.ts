import "server-only";

import { cookies } from "next/headers";
import { LOCALE_COOKIE_NAME, parseLocaleCookie, type Locale } from "./types";

export async function getLocale(): Promise<Locale> {
  const cookieStore = await cookies();
  return parseLocaleCookie(cookieStore.get(LOCALE_COOKIE_NAME)?.value);
}
