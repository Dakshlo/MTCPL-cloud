"use client";

/**
 * One piece of land.
 *
 * Order on the page is the order of the questions: where are the
 * papers (the strip), what does the land say (the facts), what have we
 * got scanned (the gallery), and how did it get here (the history).
 */

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { DOC_TYPES, type Custody } from "@/lib/land-access";
import {
  archiveLandAction, deleteLandDocAction, lockLandDocsAction, moveCustodyAction,
  prepareLandUploadAction, saveLandDocsAction, unlockLandDocsAction,
} from "../actions";
import { LandForm } from "../land-client";
import { areaLine, whereLine, type CustodyMove, type Land, type LandDoc } from "../_types";

/**
 * Chrome's address autofill, off.
 *
 * The fields here are called village, district, state and name — the
 * exact words Chrome's address heuristic looks for — so opening the
 * form dropped a saved address card over the top of it, offering to
 * fill a plot's village with somebody's home town. autoComplete="off"
 * alone is famously ignored on address forms; an UNRECOGNISED token is
 * what Chrome actually honours, so each field gets its own.
 */
const noFill = (field: string) => ({
  autoComplete: `ld-${field}`,
  "data-1p-ignore": true,
  "data-lpignore": "true",
} as const);

const BUCKET = "land-docs";

const fmtDay = (d: string | null) =>
  d ? new Date(`${d.slice(0, 10)}T00:00:00+05:30`)
        .toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
    : null;

/** How long they have been where they are. The first thing anybody
 *  wants to know about a paper sitting in a bank. */
function sinceLabel(d: string | null): string | null {
  const shown = fmtDay(d);
  if (!shown) return null;
  const days = Math.floor(
    (Date.now() - new Date(`${d!.slice(0, 10)}T00:00:00+05:30`).getTime()) / 86_400_000,
  );
  if (days < 1) return `since today`;
  if (days < 60) return `since ${shown} · ${days} days`;
  return `since ${shown} · ${Math.floor(days / 30)} months`;
}

export function LandDetailClient({
  land, docs, moves, unlocked,
}: {
  land: Land;
  docs: LandDoc[];
  moves: CustodyMove[];
  unlocked: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState<Custody | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const area = areaLine(land);
  const where = whereLine(land);

  const archive = () => {
    if (!confirm(`Take "${land.name}" off the board? Its papers and history are kept.`)) return;
    const fd = new FormData();
    fd.set("id", land.id);
    void archiveLandAction(fd).then((r) => {
      if (!r.ok) { setErr(r.error); return; }
      router.push("/land");
    });
  };

  return (
    <div className="ld-wrap">
      <Link href="/land" className="ld-back">← All land</Link>

      <div className="ld-head">
        <div>
          <div className="ld-title">{land.name}</div>
          {where && <div className="ld-sub">{where}</div>}
        </div>
        <div className="ld-head-right">
          <button type="button" className="ld-btn" onClick={() => setEditing(true)}>Edit</button>
          <button type="button" className="ld-btn ld-btn--quiet" onClick={archive}>Archive</button>
        </div>
      </div>

      {/* Where the papers are — the reason this page exists. */}
      <div className={`ld-strip ld-strip--${land.custody}`}>
        <div>
          <div className="ld-strip-main">
            {land.custody === "hand"
              ? "In our hands"
              : `With ${land.bank_name || "a bank"}`}
          </div>
          <div className="ld-strip-sub">
            {[
              land.custody === "bank" && land.pledged_for ? `against ${land.pledged_for}` : null,
              sinceLabel(land.custody_since),
            ].filter(Boolean).join(" · ") || "no date recorded"}
          </div>
        </div>
        {land.custody === "hand" ? (
          <button type="button" className="ld-btn ld-btn--warn" onClick={() => setMoving("bank")}>
            Give to a bank →
          </button>
        ) : (
          <button type="button" className="ld-btn ld-btn--go" onClick={() => setMoving("hand")}>
            ← Bring them back
          </button>
        )}
      </div>

      {err && <div className="ld-err">{err}</div>}

      <div className="ld-two">
        <div>
          <div className="ld-panel">
            <div className="ld-panel-h">Where it is</div>
            <dl className="ld-rows">
              <Row k="Village" v={land.village} />
              <Row k="Tehsil" v={land.tehsil} />
              <Row k="District" v={land.district} />
              <Row k="State" v={land.state} />

              {/* The register used to ask for these and does not any
               *  more — a name and an address is the whole of it now.
               *  A row that was filled in back then still shows; a new
               *  one never prints a line of dashes for a question it
               *  no longer puts. */}
              {land.khasra_no && <Row k="Khasra / Khata" v={land.khasra_no} />}
              {area && <Row k="Area" v={area} />}
              {land.owner_name && <Row k="In whose name" v={land.owner_name} />}
              {land.registry_no && <Row k="Registry no." v={land.registry_no} />}
              {land.registry_date && <Row k="Registry date" v={fmtDay(land.registry_date)} />}
            </dl>
          </div>

          {land.notes && (
            <div className="ld-panel">
              <div className="ld-panel-h">Notes</div>
              <div style={{ fontSize: 13, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{land.notes}</div>
            </div>
          )}

          <div className="ld-panel">
            <div className="ld-panel-h">Where it has been</div>
            <History moves={moves} />
          </div>
        </div>

        <Papers land={land} docs={docs} unlocked={unlocked} />
      </div>

      {editing && (
        <LandForm
          land={land}
          close={() => setEditing(false)}
          done={() => { setEditing(false); router.refresh(); }}
        />
      )}
      {moving && (
        <MoveSheet
          land={land}
          to={moving}
          close={() => setMoving(null)}
          done={() => { setMoving(null); router.refresh(); }}
        />
      )}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string | null }) {
  return (
    <div className="ld-row">
      <dt>{k}</dt>
      <dd className={v ? "" : "ld-blank"}>{v || "—"}</dd>
    </div>
  );
}

function History({ moves }: { moves: CustodyMove[] }) {
  if (!moves.length) return <div className="ld-strip-sub">Nothing recorded yet.</div>;
  // Newest first, so the LAST row is the one the register opened with.
  // Without this it reads "Came back into our hands" on the very first
  // line, which is a lie about a thing that never went anywhere.
  const lastIdx = moves.length - 1;

  return (
    <div className="ld-log">
      {moves.map((m, i) => {
        const opening = i === lastIdx && m.to_custody === "hand";
        return (
          <div key={m.id} className={`ld-log-item ld-log-item--${m.to_custody}`}>
            <span className="ld-log-dot" aria-hidden />
            <div>
              <div className="ld-log-main">
                {opening
                  ? "Put in the register, in our hands"
                  : m.to_custody === "hand"
                    ? "Came back into our hands"
                    : `Given to ${m.bank_name || "a bank"}`}
              </div>
              <div className="ld-log-sub">
                {[
                  fmtDay(m.moved_on),
                  m.to_custody === "bank" && m.pledged_for ? `against ${m.pledged_for}` : null,
                  m.moved_by_name,
                ].filter(Boolean).join(" · ")}
                {m.note && !opening ? <><br />{m.note}</> : null}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Papers({ land, docs, unlocked }: { land: Land; docs: LandDoc[]; unlocked: boolean }) {
  const router = useRouter();
  const [docType, setDocType] = useState<string>(DOC_TYPES[0]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);

  async function upload(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.set("land_id", land.id);
      fd.set("names", JSON.stringify(files.map((f) => ({ name: f.name }))));
      const prep = await prepareLandUploadAction(fd);
      if (!prep.ok) { setErr(prep.error); return; }

      // Browser → storage directly. A registry scan is tens of
      // megabytes and has no business passing through the server.
      const sb = createBrowserSupabaseClient();
      const metas: Array<{ name: string; path: string; mime: string | null; size: number | null }> = [];
      for (let i = 0; i < files.length; i++) {
        const u = prep.uploads[i];
        const { error } = await sb.storage.from(BUCKET).uploadToSignedUrl(u.path, u.token, files[i]);
        if (error) { setErr(`${files[i].name}: ${error.message}`); return; }
        metas.push({ name: files[i].name, path: u.path, mime: files[i].type || null, size: files[i].size });
      }

      const fd2 = new FormData();
      fd2.set("land_id", land.id);
      fd2.set("doc_type", docType);
      fd2.set("files", JSON.stringify(metas));
      const saved = await saveLandDocsAction(fd2);
      if (!saved.ok) { setErr(saved.error); return; }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const remove = (d: LandDoc) => {
    if (!confirm(`Delete "${d.name}"? The file goes with it.`)) return;
    const fd = new FormData();
    fd.set("doc_id", d.id);
    void deleteLandDocAction(fd).then((r) => {
      if (!r.ok) { setErr(r.error); return; }
      router.refresh();
    });
  };

  // A plot with no scans on it is not locked, whatever the password
  // says. There is nothing behind the door, and the accountant who is
  // about to put the first scan there should not need a password to
  // do it — that was Daksh's ask, Dec 2026. The lock exists to stop
  // people READING the papers, not to stop them arriving.
  //
  // It shuts the moment the first file lands: the upload refreshes
  // the page, the count is no longer zero, and the next render is the
  // gate. Which also reads as a confirmation — "15 scans, locked".
  const open = unlocked || land.doc_count === 0;

  // Shut. The rows reached us named and linkless — see land-lock —
  // so there is nothing here to hide, only a door to knock on.
  if (!open) {
    return (
      <div className="ld-panel">
        <div className="ld-panel-h">Papers {land.doc_count ? `· ${land.doc_count}` : ""}</div>
        <LockGate count={land.doc_count} />
      </div>
    );
  }

  return (
    <div className="ld-panel">
      <div className="ld-panel-h">
        <span>Papers {docs.length ? `· ${docs.length}` : ""}</span>
        {/* Only when they actually hold the unlock. On an empty plot
            the panel is open because there is nothing in it, and a
            Lock button there would claim they are carrying something
            they are not — it clears the cookie for the whole
            register, not for this plot. */}
        {unlocked && (
          <button
            type="button"
            className="ld-lock-shut"
            title="Shut the papers again"
            onClick={() => void lockLandDocsAction().then(() => router.refresh())}
          >
            🔓 Lock
          </button>
        )}
      </div>

      {/* Its own row. Crammed in beside the heading, the button wrapped
          to three lines on a narrow panel. */}
      <div className="ld-add-row">
        <select
          className="ld-btn ld-pick"
          value={docType}
          onChange={(e) => setDocType(e.target.value)}
          aria-label="What kind of paper you are about to add"
        >
          {DOC_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <button type="button" className="ld-btn ld-btn--go ld-nowrap" disabled={busy}
                onClick={() => pick.current?.click()}>
          {busy ? "Uploading…" : "＋ Add scan"}
        </button>
      </div>

      <input
        ref={pick}
        type="file"
        multiple
        accept="image/*,application/pdf"
        hidden
        onChange={(e) => { void upload([...(e.target.files ?? [])]); e.target.value = ""; }}
      />

      {docs.length === 0 ? (
        <div className="ld-empty" style={{ padding: "30px 16px" }}>
          No scans yet. Pick the kind above, then <b>Add scan</b> — or drop files below.
          {!unlocked && <><br />They lock behind the password as soon as the first one is in.</>}
        </div>
      ) : (
        <div className="ld-gal">
          {docs.map((d) => (
            <div key={d.id} className="ld-doc">
              <a href={d.url ?? "#"} target="_blank" rel="noreferrer">
                <div className="ld-thumb">
                  {d.mime?.startsWith("image/") && d.url
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={d.url} alt={d.name} loading="lazy" />
                    : <span aria-hidden>{d.mime === "application/pdf" ? "📕" : "📄"}</span>}
                </div>
                <div className="ld-doc-name" title={d.name}>{d.name}</div>
                <div className="ld-doc-meta">
                  {[d.doc_type, fmtDay(d.created_at)].filter(Boolean).join(" · ")}
                </div>
              </a>
              <button type="button" className="ld-doc-x" onClick={() => remove(d)}
                      aria-label={`Delete ${d.name}`}>×</button>
            </div>
          ))}
        </div>
      )}

      <div
        className={`ld-drop${over ? " ld-drop--over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault(); setOver(false);
          void upload([...(e.dataTransfer.files ?? [])]);
        }}
      >
        Drop photos or PDFs here — they go in as <b>{docType}</b>.
      </div>

      {err && <div className="ld-err">{err}</div>}
    </div>
  );
}

/** Hand the papers over, or take them back. */
function MoveSheet({
  land, to, close, done,
}: { land: Land; to: Custody; close: () => void; done: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setErr(null);
    start(async () => {
      const r = await moveCustodyAction(fd);
      if (!r.ok) { setErr(r.error); return; }
      done();
    });
  };

  return (
    <div className="ld-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="ld-sheet" style={{ width: "min(460px, 100%)" }}>
        <h3>{to === "bank" ? "Give the papers to a bank" : "Bring the papers back"}</h3>
        <p className="ld-lead">
          {to === "bank"
            ? "This goes on the record — the bank, what it is against, and the date stay in the history even after they come back."
            : "They come back into our hands. Where they had been stays in the history."}
        </p>

        <form onSubmit={submit} autoComplete="off">
          <input type="hidden" name="land_id" {...noFill("land_id")} value={land.id} />
          <input type="hidden" name="to_custody" {...noFill("to_custody")} value={to} />
          <div className="ld-form">
            {to === "bank" && (
              <>
                <F wide label="Which bank">
                  <input name="bank_name" {...noFill("bank_name")} required autoFocus placeholder="HDFC Bank, Rohtak" />
                </F>
                <F wide label="Against what" hint="the project, guarantee or loan">
                  <input name="pledged_for" {...noFill("pledged_for")} placeholder="Baba Mastnath temple BG" />
                </F>
              </>
            )}
            <F label={to === "bank" ? "Handed over on" : "Came back on"}>
              <input name="moved_on" {...noFill("moved_on")} type="date" defaultValue={today} />
            </F>
            <F label="Note" hint="optional">
              <input name="note" {...noFill("note")} placeholder="Given to Sharma ji" />
            </F>
          </div>

          {err && <div className="ld-err">{err}</div>}

          <div className="ld-sheet-foot">
            <button type="button" className="ld-btn ld-btn--quiet" onClick={close}>Cancel</button>
            <span className="ld-grow" />
            <button
              type="submit"
              className={`ld-btn ${to === "bank" ? "ld-btn--warn" : "ld-btn--go"}`}
              disabled={pending}
            >
              {pending ? "Saving…" : to === "bank" ? "Give to the bank" : "Bring them back"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function F({
  label, hint, wide, children,
}: { label: string; hint?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={`ld-f${wide ? " ld-f--wide" : ""}`}>
      <label>
        {label}
        {hint ? <span style={{ textTransform: "none", fontWeight: 500, opacity: 0.75 }}> — {hint}</span> : null}
      </label>
      {children}
    </div>
  );
}

/**
 * The door on the papers.
 *
 * Shown in place of the gallery, never over it — while this is up the
 * browser has never been sent a link to a scan, so there is no file
 * behind the screen to reach around it for.
 */
function LockGate({ count }: { count: number }) {
  const router = useRouter();
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const open = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErr(null);
    const fd = new FormData();
    fd.set("password", pw);
    start(async () => {
      const r = await unlockLandDocsAction(fd);
      if (!r.ok) { setErr(r.error); setPw(""); return; }
      // The page re-renders with signed links; nothing came back here.
      router.refresh();
    });
  };

  return (
    <form className="ld-gate" onSubmit={open} autoComplete="off">
      <div className="ld-gate-lock" aria-hidden>🔒</div>
      <div className="ld-gate-h">
        {count === 0
          ? "The scans are locked"
          : count === 1 ? "1 scan, locked" : `${count} scans, locked`}
      </div>
      <div className="ld-gate-sub">
        The papers open with the password. Everything else on this page
        stays as it is.
      </div>
      <input
        type="password"
        className="ld-gate-in"
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        placeholder="Password"
        aria-label="Password for the land scans"
        autoFocus
        autoComplete="off"
        data-1p-ignore
        data-lpignore="true"
      />
      <button type="submit" className="ld-btn ld-btn--go" disabled={pending || !pw}>
        {pending ? "Opening…" : "Open the papers"}
      </button>
      {err && <div className="ld-err" style={{ marginTop: 10 }}>{err}</div>}
    </form>
  );
}
