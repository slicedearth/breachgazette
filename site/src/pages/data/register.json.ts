import type { APIRoute } from "astro";
import { getRegisterIndex } from "../../lib/data";

export const GET: APIRoute = () =>
  new Response(getRegisterIndex().body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    },
  });
