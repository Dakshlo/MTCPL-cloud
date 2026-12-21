/**
 * A password on the land scans.
 *
 * SERVER ONLY — it reads the service key and the cookie jar. Nothing
 * in here may be imported from a "use client" module.
 *
 * ── What this actually protects ───────────────────────────────────
 *
 * The bucket is private, so a scan is only ever reachable through a
 * signed URL that this application mints. The lock works by NOT
 * minting them: while the door is shut, the page that reaches the
 * browser carries the file names and nothing else — no link, nothing
 * a Save As could reach, nothing sitting in the page source.
 *
 * That is the whole reason the gate lives on the server. A password
 * box that merely hid links already present in the HTML would stop
 * somebody glancing at the screen and nobody else.
 *
 * It is still a door, not a safe: the files are not encrypted, and
 * anyone with the storage keys reads them regardless. For papers in a
 * company register that is the right trade — a safe is the version
 * that loses every deed the day the password is forgotten.
 *
 * ── Where the password lives ──────────────────────────────────────
 *
 * In the database (app_settings → land_docs_lock), as a scrypt hash
 * over a random salt. Deliberately NOT in this repository, and not in
 * an environment variable either: changing it should be one row, not
 * a deploy, and this file is readable by anyone who can read the
 * source.
 *
 * No row means NO ONE opens the scans — a missing setting must fail
 * shut. Seed it with setLandPassword().
 */

import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { hashLockPassword, verifyLockPassword, type LockSecret } from "@/lib/notes-lock";

const SETTING = "land_docs_lock";
const COOKIE = "ld_lock";

/**
 * How long an opened door stays open.
 *
 * Shorter than the notepad's four hours — these are property papers,
 * and the register is something you dip into rather than sit in all
 * day. The cookie is a SESSION cookie on top of this clock, so
 * closing the browser shuts it whatever the time says, and the panel
 * carries a Lock button for shutting it on the spot.
 */
const WINDOW_MS = 2 * 60 * 60 * 1000;

/* ── The password ─────────────────────────────────────────────── */

async function readSecret(): Promise<LockSecret | null> {
  const admin = createAdminSupabaseClient();
  const { data } = await admin
    .from("app_settings")
    .select("value")
    .eq("key", SETTING)
    .maybeSingle();
  const v = (data as { value?: unknown } | null)?.value as Partial<LockSecret> | undefined;
  if (!v || typeof v.hash !== "string" || typeof v.salt !== "string") return null;
  return { hash: v.hash, salt: v.salt };
}

/** Constant-time inside; a wrong password costs the same ~100ms as a
 *  right one, which is also the whole of the rate limiting. */
export async function checkLandPassword(password: string): Promise<boolean> {
  if (typeof password !== "string" || !password) return false;
  const secret = await readSecret();
  if (!secret) return false;
  return verifyLockPassword(password, secret);
}

/** Set or change it. The password itself is never stored or logged. */
export async function setLandPassword(password: string, byId?: string): Promise<void> {
  const admin = createAdminSupabaseClient();
  await admin.from("app_settings").upsert(
    {
      key: SETTING,
      value: hashLockPassword(password),
      updated_at: new Date().toISOString(),
      ...(byId ? { updated_by: byId } : {}),
    },
    { onConflict: "key" },
  );
}

/* ── Which doors are open ─────────────────────────────────────── */

/** Derived from the service key rather than asking for one more
 *  environment variable to be set correctly on Vercel. */
function signingKey(): Buffer {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set.");
  return createHmac("sha256", secret).update("land-lock-cookie-v1").digest();
}

/** The person's id is INSIDE the signature, so a cookie lifted from
 *  one account opens nothing in another. */
function sign(userId: string, exp: number): string {
  return createHmac("sha256", signingKey())
    .update(`${userId}|${exp}`)
    .digest("hex")
    .slice(0, 32);
}

export async function isLandUnlocked(userId: string): Promise<boolean> {
  try {
    const raw = (await cookies()).get(COOKIE)?.value;
    if (!raw) return false;
    const [v, expRaw, mac] = raw.split(".");
    if (v !== "v1") return false;
    const exp = Number(expRaw);
    if (!Number.isFinite(exp) || exp <= Date.now()) return false;
    return sign(userId, exp) === mac;
  } catch {
    // An unreadable jar or a missing key must mean "shut", never
    // "open".
    return false;
  }
}

export async function openLandLock(userId: string): Promise<void> {
  const exp = Date.now() + WINDOW_MS;
  (await cookies()).set(COOKIE, `v1.${exp}.${sign(userId, exp)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    // No maxAge on purpose: a session cookie, so closing the browser
    // shuts the door even inside the window above.
  });
}

export async function closeLandLock(): Promise<void> {
  (await cookies()).delete(COOKIE);
}
