// "A challan at the gate needs checking" — WhatsApp (mig 252).
//
// Daksh: "if not [complete] then it will take submission, just it will
// send whatsapp to someone that info is missing on challan."
//
// ── THE TEMPLATE (MSG91 → WhatsApp → Templates) ───────────────────
//   Name      gate_challan_alert
//   Category  UTILITY      Language  English (en)
//   Header / Footer / Buttons  none
//   Body
//     A challan at the MTCPL gate needs checking.
//
//     Movement: {{1}}
//     Challan: {{2}}
//     Time: {{3}}
//     Problem: {{4}}
//
//     Please open the gate register and correct it.
//
//   Samples: EXIT · GC-2627-0001 Sharma CNC · 25 Dec, 4:10 pm ·
//            No challan number; 2 items have no quantity
//
// Then MSG91_WA_GATE_ALERT_TEMPLATE=gate_challan_alert on Vercel. Until
// that exists, and until a number is saved on /gate/challans, nothing
// sends — the problem still shows in the register.

import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { normalizeIndianMobile, sendWhatsAppTemplate } from "@/lib/wa-send";
import { waSafe } from "@/lib/wa-tool-stock";

const KEY = "wa_gate_alert";

export const gateAlertConfigured = () => !!(process.env.MSG91_WA_GATE_ALERT_TEMPLATE ?? "").trim();

/** Numbers that get the alert. An empty list means off. */
export async function getGateAlertNumbers(): Promise<string[]> {
  const { data } = await createAdminSupabaseClient().from("app_settings").select("value").eq("key", KEY).maybeSingle();
  const v = (data?.value as { numbers?: unknown } | null)?.numbers;
  return Array.isArray(v) ? v.filter((n): n is string => typeof n === "string") : [];
}

export async function saveGateAlertNumbers(
  raw: string, by: string,
): Promise<{ ok: true; numbers: string[] } | { ok: false; error: string }> {
  const numbers: string[] = [];
  for (const part of raw.split(/[,\n;]+/).map((s) => s.trim()).filter(Boolean)) {
    const n = normalizeIndianMobile(part);
    if (!n) return { ok: false, error: `"${part}" is not a valid mobile number.` };
    if (!numbers.includes(n.slice(2))) numbers.push(n.slice(2));
  }
  const { error } = await createAdminSupabaseClient().from("app_settings").upsert({
    key: KEY, value: { numbers }, updated_at: new Date().toISOString(), updated_by: by,
  });
  return error ? { ok: false, error: error.message } : { ok: true, numbers };
}

/** Never throws. True only if MSG91 accepted it. */
export async function sendGateAlert(a: { movement: string; challan: string; time: string; problem: string }): Promise<boolean> {
  const template = (process.env.MSG91_WA_GATE_ALERT_TEMPLATE ?? "").trim();
  if (!template) return false;
  try {
    const to = (await getGateAlertNumbers()).map(normalizeIndianMobile).filter((n): n is string => !!n);
    if (!to.length) return false;
    await sendWhatsAppTemplate({
      to,
      templateName: template,
      components: {
        body_1: { type: "text", value: waSafe(a.movement, "Movement") },
        body_2: { type: "text", value: waSafe(a.challan, "not readable") },
        body_3: { type: "text", value: waSafe(a.time, "just now") },
        body_4: { type: "text", value: waSafe(a.problem, "Please check", 400) },
      },
    });
    return true;
  } catch (e) {
    console.error("[wa-gate-alert]", e);
    return false;
  }
}
