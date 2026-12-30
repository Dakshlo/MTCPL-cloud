/**
 * Is WhatsApp getting out?
 *
 * Dec 2026: MSG91 refused every message for a week and nobody was told. The
 * daily report only wrote to the server log, vouchers only to the audit log.
 * Now every send reports here, and owners and the developer see a red line
 * across the app until a message gets through again.
 *
 * It knows what MSG91 ANSWERS. A message MSG91 accepts and the phone never
 * receives does not show up here.
 *
 * One app_settings row, `wa_health`. Nothing here ever throws: keeping count
 * must not be the thing that breaks a send.
 */

import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const KEY = "wa_health";

export type WaHealth = {
  /** When this run of failures began; null while things are fine. */
  since: string | null;
  failures: number;
  error: string | null;
};

const FINE: WaHealth = { since: null, failures: 0, error: null };

async function read(): Promise<WaHealth> {
  const { data } = await createAdminSupabaseClient()
    .from("app_settings").select("value").eq("key", KEY).maybeSingle();
  const v = (data?.value ?? {}) as Partial<WaHealth>;
  return {
    since: typeof v.since === "string" ? v.since : null,
    failures: Number(v.failures) || 0,
    error: typeof v.error === "string" ? v.error : null,
  };
}

async function write(value: WaHealth) {
  await createAdminSupabaseClient()
    .from("app_settings")
    .upsert({ key: KEY, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
}

export async function noteWaSent(): Promise<void> {
  try {
    if ((await read()).since) await write(FINE);
  } catch { /* see top */ }
}

export async function noteWaFailed(error: string): Promise<void> {
  try {
    const was = await read();
    await write({
      since: was.since ?? new Date().toISOString(),
      failures: was.failures + 1,
      error: error.replace(/\d{10,}/g, "…").slice(0, 300),
    });
  } catch { /* see top */ }
}

/** Causes that stop every message, whoever it was for. */
const CAUSES: Array<[RegExp, string]> = [
  [/no permission/i, "The MSG91 key is not allowed to send WhatsApp. In MSG91 open Settings, then Rules, and turn on Send WhatsApp."],
  [/subscription/i, "MSG91 says this WhatsApp number has no active plan. Ask MSG91 support to turn it on."],
  [/balance|insufficient|wallet|credit/i, "The MSG91 balance has run out. Add money in MSG91."],
  [/auth ?key|unauthori[sz]ed/i, "MSG91 is not accepting our key. Check it in MSG91 under Authkey."],
];

export type WaTrouble = { since: string; reason: string };

/**
 * What to tell people, or null when there is nothing to say.
 *
 * An account-wide cause speaks up at once. Anything else could be one bad
 * number or one bad template, so it takes three in a row with nothing
 * getting through in between.
 */
export function troubleFrom(h: WaHealth): WaTrouble | null {
  if (!h.since) return null;
  const known = CAUSES.find(([re]) => re.test(h.error ?? ""));
  if (known) return { since: h.since, reason: known[1] };
  if (h.failures < 3) return null;
  const said = (h.error ?? "").replace(/^.*?failed:\s*/i, "").trim();
  return { since: h.since, reason: said ? `The reason given: ${said}` : "No reason was given." };
}

export async function getWaTrouble(): Promise<WaTrouble | null> {
  try { return troubleFrom(await read()); } catch { return null; }
}
