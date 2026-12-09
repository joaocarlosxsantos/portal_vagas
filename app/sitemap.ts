import type { MetadataRoute } from "next";
import { getAppEnv } from "@/lib/env";

export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: new URL("/", getAppEnv().APP_ORIGIN).toString() }];
}
