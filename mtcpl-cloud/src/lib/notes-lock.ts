/**
 * A password on a notebook (mig 246).
 *
 * SERVER ONLY — it reads the service key and the cookie jar. Nothing
 * in here may be imported from a "use client" module.
 *
 * ── What a lock is ────────────────────────────────────────────────
 *
 * A door, not a safe. The writing stays in plain jsonb; the password
 * decides whether the application will hand it to a browser. Somebody
 * with database access can still read a locked page, and the dialog
 * says so rather than implying a secrecy this does not provide.
 *
 * That is a deliberate trade. Encrypting the body under a key derived
 * from the password would be the stronger thing, and it is also the
 * thing that destroys a notebook the first time he cannot remember a
 * word he typed once. A door he can be let back through beats a safe
 * nobody can open.
 *
 * ── The rule ──────────────────────────────────────────────────────
 *
 * A lock covers the notebook AND everything inside it. Locks nest: a
 * page is readable only when EVERY locked note on its chain up to the
 * root — itself included — has been opened in this browser session.
 *
 * A locked notebook you have not opened is still listed, by name, so
 * there is a door to knock on. Everything inside it is not merely
 * hidden on screen: it never leaves the server. The tree that reaches
 * the browser has those rows cut out of it entirely, because a title
 * is already content — "Money to give Ramesh" leaks the thing.
 */

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { MIN_LOCK_LENGTH, lockView, type LockRow, type NoteRow } from "@/lib/notes";

/* ── The password ─────────────────────────────────────────────── */

const MAX_LOCK_LENGTH = 200;

/** scrypt's work factor. 16384 is node's own default and lands around
 *  60–100ms on Vercel — slow enough that guessing over the network is
 *  hopeless, fast enough that opening a page does not feel like work.
 *  It is also the whole of the rate limiting: there is no attempt
 *  counter, because every guess costs the attacker that same wait. */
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

/* ── Which doors are open ─────────────────────────────────────── */

const COOKIE = "nb_lock";

/**
 * How long an opened door stays open.
 *
 * Long enough to cover a working session without asking again, short
 * enough that a laptop left open on a desk is shut by the evening.
 * The cookie is also a SESSION cookie on top of this, so closing the
 * browser locks everything regardless of the clock.
 */
const WINDOW_MS = 4 * 60 * 60 * 1000;

/** Keeps the header small; nobody has forty locked notebooks. */
const MAX_OPEN = 40;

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
function sign(ownerId: string, exp: number, ids: string[]): string {
  return createHmac("sha256", signingKey())
    .update(`${ownerId}|${exp}|${ids.join("~")}`)
    .digest("hex")
    .slice(0, 32);
}

function parse(raw: string | undefined, ownerId: string): { ids: string[]; exp: number } | null {
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp <= Date.now()) return null;
  const ids = parts[2] ? parts[2].split("~").filter(Boolean) : [];
  if (sign(ownerId, exp, ids) !== parts[3]) return null;
  return { ids, exp };
}

/** Doors this browser has opened, for this person, right now. */
export async function readUnlocked(ownerId: string): Promise<Set<string>> {
  try {
    const jar = await cookies();
    const got = parse(jar.get(COOKIE)?.value, ownerId);
    return new Set(got?.ids ?? []);
  } catch {
    // A missing service key or an unreadable jar must mean "nothing is
    // open", never "everything is".
    return new Set();
  }
}

/** Write the set back. Called only from a server action. */
export async function writeUnlocked(ownerId: string, ids: Iterable<string>): Promise<void> {
  const jar = await cookies();
  const list = [...new Set(ids)].slice(-MAX_OPEN);
  if (!list.length) {
    jar.delete(COOKIE);
    return;
  }
  const exp = Date.now() + WINDOW_MS;
  jar.set(COOKIE, `v1.${exp}.${list.join("~")}.${sign(ownerId, exp, list)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    // No maxAge on purpose: a session cookie, so shutting the browser
    // shuts every door whatever the four hours say.
  });
}

export { lockView, type LockRow };

/** The columns the tree is read with, locks included. */
export const TREE_COLUMNS =
  "id, parent_id, title, icon, position, updated_at, due_at, due_has_time, due_repeat, lock_hash";

/** A tree row as it comes out of the table. */
export type RawNoteRow = Omit<NoteRow, "has_lock" | "sealed"> & { lock_hash: string | null };

/**
 * The tree as this browser is allowed to see it.
 *
 * One function, used by the page load AND by every action that hands
 * a fresh tree back, so there is a single place that can be wrong
 * about what may be shipped. `lock_hash` is destructured off and
 * discarded: the digest must never reach a browser, where it could be
 * ground against offline at leisure.
 */
export function visibleRows(rows: RawNoteRow[], unlocked: Set<string>): NoteRow[] {
  const { sealed, hidden } = lockView(rows, unlocked);
  return rows
    .filter((r) => !hidden.has(r.id))
    .map(({ lock_hash, ...r }) => ({
      ...r,
      has_lock: !!lock_hash,
      sealed: sealed.has(r.id),
    }));
}
