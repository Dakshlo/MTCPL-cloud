/**
 * ONE password on the whole Notepad (mig 249, replacing 246).
 *
 * SERVER ONLY — it reads the service key and the cookie jar. Nothing
 * in here may be imported from a "use client" module.
 *
 * ── What a lock is ────────────────────────────────────────────────
 *
 * A door, not a safe. The writing stays in plain jsonb; the password
 * decides whether the application will hand it to a browser. Somebody
 * with database access can still read a locked notebook, and the
 * dialog says so rather than implying a secrecy this does not give.
 *
 * That is a deliberate trade. Encrypting the body under a key derived
 * from the password would be the stronger thing, and it is also the
 * thing that destroys eight notebooks the first time he cannot
 * remember a word he typed once in December. A door he can be let
 * back through beats a safe nobody can open.
 *
 * ── The rule ──────────────────────────────────────────────────────
 *
 * One door, at the front. A person either has a notepad password or
 * does not. Until it is given, NOTHING of the notepad leaves the
 * server — not a page, not a title, not the shape of the tree. Give
 * it once and everything is open until the browser closes or the
 * window runs out.
 *
 * Migration 246 put a password on each notebook and let them nest.
 * That suited somebody who wants most of a notebook open and one
 * corner shut; it did not suit the person using this, who has eight
 * notebooks and no wish to invent a different word for each. Moving
 * the door to the front also made it stronger: there is no longer a
 * locked notebook's name to ship so that he has something to knock
 * on, because the knock now happens before any of it is read.
 */

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MIN_LOCK_LENGTH } from "@/lib/notes";

/* ── The password ─────────────────────────────────────────────── */

const MAX_LOCK_LENGTH = 200;

/** scrypt's work factor. 16384 is node's own default and lands around
 *  60–100ms on Vercel — slow enough that guessing over the network is
 *  hopeless, fast enough that opening the notepad does not feel like
 *  work. It is also the whole of the rate limiting: there is no
 *  attempt counter, because every guess costs the attacker that same
 *  wait, and a counter on a one-person notebook mostly locks the
 *  owner out of his own writing after he mistypes it three times. */
const SCRYPT_N = 16384;
const KEY_LEN = 32;

export type LockSecret = { hash: string; salt: string };

/** Never store, log or return the password itself. */
export function hashLockPassword(password: string): LockSecret {
  const salt = randomBytes(16).toString("hex");
  return { salt, hash: scryptSync(password, salt, KEY_LEN, { N: SCRYPT_N }).toString("hex") };
}

/** Constant-time, so a wrong password cannot be narrowed down by how
 *  long the answer took to come back. */
export function verifyLockPassword(password: string, secret: LockSecret): boolean {
  try {
    const want = Buffer.from(secret.hash, "hex");
    const got = scryptSync(password, secret.salt, want.length || KEY_LEN, { N: SCRYPT_N });
    return want.length === got.length && timingSafeEqual(want, got);
  } catch {
    return false;
  }
}

/** The one place that decides whether a typed password is usable. */
export function checkPasswordShape(password: unknown): string | null {
  if (typeof password !== "string") return "Type a password.";
  if (password.length < MIN_LOCK_LENGTH) {
    return `Use at least ${MIN_LOCK_LENGTH} characters.`;
  }
  if (password.length > MAX_LOCK_LENGTH) return "That is too long.";
  return null;
}

/* ── Is the door open ─────────────────────────────────────────── */

const COOKIE = "nb_lock";

/**
 * How long an opened door stays open.
 *
 * Long enough to cover a working session without asking again, short
 * enough that a laptop left open on a desk is shut by the evening.
 * The cookie is also a SESSION cookie on top of this, so closing the
 * browser locks the notepad regardless of the clock.
 */
const WINDOW_MS = 4 * 60 * 60 * 1000;

/**
 * The signing key.
 *
 * Derived from the service key rather than asking for a new
 * environment variable — one more secret to set on Vercel is one more
 * way for this to be quietly broken in production. HMAC'd with a
 * label so this value is useless anywhere else, and it never leaves
 * the server.
 */
function signingKey(): Buffer {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set.");
  return createHmac("sha256", secret).update("notes-lock-cookie-v1").digest();
}

/** The owner's id is INSIDE the signature, so a cookie lifted from one
 *  account opens nothing in another. */
function sign(ownerId: string, exp: number): string {
  return createHmac("sha256", signingKey())
    .update(`${ownerId}|${exp}|open`)
    .digest("hex")
    .slice(0, 32);
}

/**
 * Has this browser given the password, for this person, right now?
 *
 * The cookie format is v2 — a v1 cookie from the per-notebook days
 * carries a list of note ids and no longer parses, so anyone holding
 * one is asked for the password again. That is the right way round:
 * a stale cookie must fail shut.
 */
export async function isNotepadOpen(ownerId: string): Promise<boolean> {
  try {
    const jar = await cookies();
    const raw = jar.get(COOKIE)?.value;
    if (!raw) return false;
    const parts = raw.split(".");
    if (parts.length !== 3 || parts[0] !== "v2") return false;
    const exp = Number(parts[1]);
    if (!Number.isFinite(exp) || exp <= Date.now()) return false;
    return sign(ownerId, exp) === parts[2];
  } catch {
    // A missing service key or an unreadable jar must mean "shut",
    // never "open".
    return false;
  }
}

/** Open or shut the door for this browser. Only from a server action. */
export async function setNotepadOpen(ownerId: string, open: boolean): Promise<void> {
  const jar = await cookies();
  if (!open) {
    jar.delete(COOKIE);
    return;
  }
  const exp = Date.now() + WINDOW_MS;
  jar.set(COOKIE, `v2.${exp}.${sign(ownerId, exp)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    // No maxAge on purpose: a session cookie, so shutting the browser
    // shuts the door whatever the four hours say.
  });
}

/* ── The lock itself ──────────────────────────────────────────── */

type Admin = SupabaseClient;

/** The person's notepad password, or null if they have none. */
export async function readNotepadLock(
  admin: Admin,
  ownerId: string,
): Promise<LockSecret | null> {
  const { data } = await admin
    .from("note_locks")
    .select("lock_hash, lock_salt")
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (!data?.lock_hash || !data?.lock_salt) return null;
  return { hash: data.lock_hash, salt: data.lock_salt };
}

/**
 * May this request see the notepad at all?
 *
 * The single question every page load and every action asks. Both
 * halves matter: a lock that exists, and a browser that has not given
 * the password. Called before anything is read, so that a shut
 * notepad costs one small query and sends nothing.
 */
export async function notepadShut(admin: Admin, ownerId: string): Promise<boolean> {
  const lock = await readNotepadLock(admin, ownerId);
  if (!lock) return false;
  return !(await isNotepadOpen(ownerId));
}

/** The columns the tree is read with. No lock columns any more — the
 *  lock is one row in note_locks, not a field on every page. */
export const TREE_COLUMNS =
  "id, parent_id, title, icon, position, updated_at, due_at, due_has_time, due_repeat";
