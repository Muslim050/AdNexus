import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Отчёт, документы и КП клиенту: адрес с ключом не должен попасть ни в кэш, ни в поиск, ни на
  // сайты, куда с них ведут ссылки.
  headers: async () =>
    ["/report/:path*", "/api/report/:path*", "/doc/:path*", "/offer/:path*"].map((source) => ({
      source,
      headers: [
        { key: "Cache-Control", value: "private, no-store" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ],
    })),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
