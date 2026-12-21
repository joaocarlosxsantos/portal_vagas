import type { MetadataRoute } from "next";
import { getAppEnv } from "@/lib/env";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // Rotas privadas (grupo (private)) e a API.
      disallow: [
        "/api/",
        "/vagas",
        "/candidaturas",
        "/integracao",
        "/perfil",
        "/documentos",
      ],
    },
    sitemap: new URL("/sitemap.xml", getAppEnv().APP_ORIGIN).toString(),
  };
}
