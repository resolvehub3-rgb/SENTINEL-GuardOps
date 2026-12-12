import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const SASUSYNC_API_KEY = Deno.env.get("SASUSYNC_API_KEY");
const SASUSYNC_BASE_URL = Deno.env.get("SASUSYNC_BASE_URL") || "https://sms.sasusync.com";

serve(async (req) => {
  if (req.method !== "GET") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!SASUSYNC_API_KEY) {
    return new Response(
      JSON.stringify({ error: "SasuSync is not configured. Set SASUSYNC_API_KEY." }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    );
  }

  const url = new URL(req.url);
  const taskId = url.searchParams.get("task_id") || url.pathname.split("/").pop();
  if (!taskId) {
    return new Response(JSON.stringify({ error: "task_id is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const res = await fetch(`${SASUSYNC_BASE_URL}/api/v1/status/${encodeURIComponent(taskId)}`, {
    method: "GET",
    headers: { "X-API-Key": SASUSYNC_API_KEY },
  });

  const text = await res.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }

  return new Response(JSON.stringify(data), {
    status: res.status,
    headers: { "Content-Type": "application/json" },
  });
});
