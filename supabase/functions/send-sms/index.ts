import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SASUSYNC_API_KEY = Deno.env.get("SASUSYNC_API_KEY");
const SASUSYNC_SENDER_ID = Deno.env.get("SASUSYNC_SENDER_ID");
const SASUSYNC_MODE = (Deno.env.get("SASUSYNC_MODE") || "sandbox").toLowerCase();
const SASUSYNC_BASE_URL = Deno.env.get("SASUSYNC_BASE_URL") || "https://sms.sasusync.com";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

function endpointForMode(mode: string): string {
  if (mode === "live") return `${SASUSYNC_BASE_URL}/api/v1/send`;
  return `${SASUSYNC_BASE_URL}/smssandbox/v1/send`;
}

serve(async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!SASUSYNC_API_KEY || !SASUSYNC_SENDER_ID) {
    return new Response(
      JSON.stringify({
        error: "SasuSync is not configured. Set SASUSYNC_API_KEY and SASUSYNC_SENDER_ID in Supabase Edge Function secrets.",
      }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    );
  }

  let body: { companyId?: string; to?: string; message?: string; category?: string } = {};
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { companyId, to, message, category } = body;
  if (!companyId || !to || !message) {
    return new Response(
      JSON.stringify({ error: "companyId, to and message are required" }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const supabase =
    SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
      ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
      : null;

  const idempotencyKey = crypto.randomUUID();
  const url = endpointForMode(SASUSYNC_MODE);

  let providerResponse: any = null;
  let httpStatus = 0;
  let errorMessage: string | null = null;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "X-API-Key": SASUSYNC_API_KEY,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        sender: SASUSYNC_SENDER_ID,
        recipients: [to],
        message,
      }),
    });

    httpStatus = res.status;
    const text = await res.text();
    try {
      providerResponse = JSON.parse(text);
    } catch {
      providerResponse = { raw: text };
    }

    if (!res.ok) {
      errorMessage =
        (providerResponse && (providerResponse.detail || providerResponse.message || providerResponse.error)) ||
        `SasuSync request failed with status ${res.status}`;
    }
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : "Network error contacting SasuSync";
  }

  const queued = Boolean(providerResponse?.queued);
  const success = Boolean(providerResponse?.success) && !errorMessage;
  const taskId = providerResponse?.data?.task_id || providerResponse?.data?.job_id || null;
  const deducted = providerResponse?.balance?.deducted ?? null;
  const providerStatus = providerResponse?.data?.status || (success ? (queued ? "queued" : "submitted") : "failed");

  const transactionStatus = errorMessage
    ? "failed"
    : queued
      ? "queued"
      : success
        ? "submitted"
        : "failed";

  if (supabase) {
    try {
      await supabase.from("sms_transactions").insert({
        id: crypto.randomUUID(),
        company_id: companyId,
        recipient_phone: to,
        category: category || "general",
        message,
        provider_transaction_id: taskId ? String(taskId) : null,
        provider_response: providerResponse,
        cost: deducted,
        status: transactionStatus,
        delivery_status: providerStatus,
        failure_reason: errorMessage,
        submitted_at: success ? new Date().toISOString() : null,
      });
    } catch (logErr) {
      console.error("Failed to log SMS transaction:", logErr);
    }
  }

  if (errorMessage) {
    return new Response(
      JSON.stringify({
        success: false,
        status: "failed",
        error: errorMessage,
        provider: providerResponse,
      }),
      { status: httpStatus || 502, headers: { "Content-Type": "application/json" } },
    );
  }

  return new Response(
    JSON.stringify({
      success: true,
      status: transactionStatus,
      queued,
      taskId,
      deducted,
      provider: providerResponse,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
});
