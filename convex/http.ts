import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";

const http = httpRouter();

// n8n -> Convex smoke test. Locally served on port 3211.
http.route({
  path: "/ping",
  method: "GET",
  handler: httpAction(async () =>
    new Response(JSON.stringify({ ok: true, at: Date.now() }), {
      headers: { "Content-Type": "application/json" },
    }),
  ),
});

export default http;
