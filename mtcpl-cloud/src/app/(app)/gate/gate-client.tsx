"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { shrinkImage } from "@/lib/compress-image";
import { readQr } from "@/lib/read-qr";
import { findChallanNo, GATE_BUCKET, type GateCard, type GateDirection } from "@/lib/gate";
import { GateEditSheet } from "./gate-edit-sheet";
import { GateStyles } from "./gate-styles";
import {
  clearProblemsAction,
  deleteCrossingAction,
  loadMoreAction,
  prepareGateUploadAction,
  recordCrossingAction,
  rereadAction,
  setReturnedAction,
} from "./actions";

// Daksh, Dec 2026: "make it as simple as possible … exit and entry. in
// both option remove all options, just photo of challan, cause on gate
// that person don't know anything more than capturing images. with image
// of item going out."
//
// So there is not one text field on this screen for the man at the gate.

type Kind = "challan" | "goods";
type Shot = { id: string; kind: Kind; preview: string };

// Always India's clock: the server renders in UTC, and a time that
// differs between the two is a hydration error as well as a wrong time.
const IST = "Asia/Kolkata";
const dayKey = (d: string | Date) => new Date(d).toLocaleDateString("en-CA", { timeZone: IST });
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" });

function dayLabel(iso: string): string {
  const k = dayKey(iso);
  if (k === dayKey(new Date())) return "Today";
  if (k === dayKey(new Date(Date.now() - 86_400_000))) return "Yesterday";
  return new Date(iso).toLocaleDateString("en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric" });
}

export function GateClient({
  initial,
  initialMore,
  pending,
  canAudit,
  myId,
}: {
  initial: GateCard[];
  initialMore: boolean;
  pending: GateCard[];
  canAudit: boolean;
  myId: string;
}) {
  const router = useRouter();
  const [older, setOlder] = useState<GateCard[]>([]);
  const [more, setMore] = useState(initialMore);
  const [onlyPending, setOnlyPending] = useState(false);
  const [sheet, setSheet] = useState<GateDirection | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState<GateDirection | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const [editing, setEditing] = useState<GateCard | null>(null);

  const challanCam = useRef<HTMLInputElement | null>(null);
  const goodsCam = useRef<HTMLInputElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  /** The shrunk file and its upload, per shot. The upload starts the
   *  moment the photo is taken, so Send has little left to wait for. */
  const files = useRef(new Map<string, { file: Promise<File>; path: Promise<string> }>());

  // Fold the department menu into a rail (desktop; see gate-styles).
  useEffect(() => {
    const shell = document.querySelector(".app-shell");
    shell?.classList.add("gate-focus");
    return () => shell?.classList.remove("gate-focus");
  }, []);

  // While a photo is still being read, look again every few seconds.
  // Gives up after three minutes: that read is not coming back.
  const reading = initial.some(
    (c) => c.read_status === "pending" && Date.now() - Date.parse(c.created_at) < 180_000,
  );
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [reading, router]);

  const all = useMemo(() => {
    if (onlyPending) return pending;
    const known = new Set(initial.map((c) => c.id));
    return [...initial, ...older.filter((c) => !known.has(c.id))];
  }, [initial, older, onlyPending, pending]);

  // ── Taking the photos ───────────────────────────────────────────
  const upload = useCallback(async (file: File): Promise<string> => {
    const prep = await prepareGateUploadAction(file.name || "photo.jpg");
    if (!prep.ok) throw new Error(prep.error);
    const { error } = await createBrowserSupabaseClient()
      .storage.from(GATE_BUCKET)
      .uploadToSignedUrl(prep.path, prep.token, file);
    if (error) throw new Error(error.message);
    return prep.path;
  }, []);

  const onPhotos = useCallback(
    (kind: Kind, input: HTMLInputElement) => {
      const picked = [...(input.files ?? [])].slice(0, 12);
      input.value = ""; // or the same photo cannot be picked twice
      if (!picked.length) return;
      setErr(null);
      const added = picked.map((raw) => {
        const id = crypto.randomUUID();
        // Paper has to be READ afterwards, so it keeps more pixels.
        const file = shrinkImage(raw, kind === "challan" ? 2200 : 1600).then((s) => s.file);
        const path = file.then(upload);
        path.catch(() => {}); // surfaced and retried on Send
        files.current.set(id, { file, path });
        if (kind === "challan") {
          void readQr(raw).then((t) => {
            const no = findChallanNo(t);
            if (no && files.current.has(id)) setQr(no);
          });
        }
        return { id, kind, preview: URL.createObjectURL(raw) };
      });
      setShots((s) => [...s, ...added]);
    },
    [upload],
  );

  const dropShot = useCallback((shot: Shot) => {
    URL.revokeObjectURL(shot.preview);
    files.current.delete(shot.id);
    setShots((s) => s.filter((x) => x.id !== shot.id));
    if (shot.kind === "challan") setQr(null);
  }, []);

  const closeSheet = useCallback(() => {
    setShots((s) => {
      for (const x of s) URL.revokeObjectURL(x.preview);
      return [];
    });
    files.current.clear();
    setSheet(null);
    setQr(null);
    setErr(null);
  }, []);

  const send = useCallback(async () => {
    if (!sheet || !shots.length || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const paths: Record<Kind, string[]> = { challan: [], goods: [] };
      for (const s of shots) {
        const f = files.current.get(s.id);
        if (!f) continue;
        let path: string;
        try {
          path = await f.path;
        } catch {
          // The wifi dropped while he was walking. Once more, now, and
          // remember it so a second press does not send it again.
          const again = f.file.then(upload);
          files.current.set(s.id, { file: f.file, path: again });
          path = await again;
        }
        paths[s.kind].push(path);
      }
      const fd = new FormData();
      fd.set("direction", sheet);
      fd.set("photo_paths", JSON.stringify(paths.challan));
      fd.set("goods_paths", JSON.stringify(paths.goods));
      if (qr) fd.set("qr", qr);
      const res = await recordCrossingAction(fd);
      if (!res.ok) {
        setErr(res.error);
        return;
      }
      setSent(sheet);
      setTimeout(() => setSent(null), 2600);
      closeSheet();
      router.refresh();
      feedRef.current?.scrollTo({ top: 0 });
    } catch {
      setErr("The photo did not go. Check the internet and press Send again.");
    } finally {
      setBusy(false);
    }
  }, [sheet, shots, qr, busy, upload, closeSheet, router]);

  // ── The feed's own buttons ──────────────────────────────────────
  const run = useCallback(
    async (job: () => Promise<{ ok: boolean; error?: string }>) => {
      setBusy(true);
      setErr(null);
      try {
        const res = await job();
        if (!res.ok) setErr(res.error ?? "That did not work.");
        router.refresh();
        return res.ok;
      } catch {
        setErr("No connection. Try again.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [router],
  );

  const remove = async (id: string) => {
    if (!confirm("Remove this entry?")) return;
    const fd = new FormData();
    fd.set("id", id);
    if (await run(() => deleteCrossingAction(fd))) setOlder((o) => o.filter((c) => c.id !== id));
  };

  const markReturned = (id: string, returned: boolean) => {
    const fd = new FormData();
    fd.set("id", id);
    fd.set("returned", returned ? "1" : "0");
    void run(() => setReturnedAction(fd));
  };

  const loadOlder = () =>
    run(async () => {
      const last = all[all.length - 1];
      const res = await loadMoreAction(last.moved_at);
      if (!res.ok) return res;
      setOlder((o) => [...o, ...res.cards]);
      setMore(res.more);
      return { ok: true };
    });

  const canRemove = (c: GateCard) =>
    canAudit || (c.recorded_by === myId && Date.now() - Date.parse(c.created_at) < 10 * 60 * 1000);

  const thumbs = (c: GateCard) =>
    [...c.photos, ...c.goods].map((p) =>
      p.url ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img key={p.path} className="gt-shot" src={p.url} alt="Photo" onClick={() => setZoom(p.url)} />
      ) : null,
    );

  const tile = (kind: Kind, icon: string, label: string) => {
    const mine = shots.filter((s) => s.kind === kind);
    const open = () => (kind === "challan" ? challanCam : goodsCam).current?.click();
    return (
      <div className={`gt-tile${mine.length ? " gt-tile--on" : ""}`}>
        <button type="button" className="gt-tile-go" onClick={open} disabled={busy}>
          <span className="gt-tile-i" aria-hidden>{mine.length ? "✓" : icon}</span>
          <span>{label}</span>
          {mine.length ? <span className="gt-tile-more">＋ Add another</span> : null}
        </button>
        {mine.length ? (
          <div className="gt-shots gt-tile-shots">
            {mine.map((s) => (
              <span key={s.id} className="gt-thumb">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="gt-shot" src={s.preview} alt={label} />
                <button type="button" aria-label="Remove photo" onClick={() => dropShot(s)} disabled={busy}>×</button>
              </span>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  let seenDay = "";

  return (
    <div className="gt allow-portrait">
      <GateStyles />

      {/* Always mounted, so pressing Exit can open the camera straight
          away: a phone only allows that inside the press itself. */}
      <input ref={challanCam} type="file" accept="image/*" capture="environment" hidden
        onChange={(e) => onPhotos("challan", e.currentTarget)} />
      <input ref={goodsCam} type="file" accept="image/*" capture="environment" hidden
        onChange={(e) => onPhotos("goods", e.currentTarget)} />

      {canAudit ? (
        <div className="gt-top">
          <div className="gt-title">Gate register</div>
          <div className="gt-gap" />
          {pending.length > 0 ? (
            <button
              type="button"
              className={`gt-pill gt-pill--warn${onlyPending ? " gt-pill--on" : ""}`}
              onClick={() => setOnlyPending((v) => !v)}
            >
              {pending.length} still out
            </button>
          ) : null}
          <Link className="gt-pill" href="/gate/challans">Challans</Link>
          <a className="gt-icon" href="/api/gate/export" title="Download this month as Excel">⬇</a>
        </div>
      ) : null}

      <div className="gt-feed" ref={feedRef}>
        {err && !sheet && !editing ? <div className="gt-err">{err}</div> : null}
        {all.length === 0 ? (
          <div className="gt-empty">
            <div style={{ fontSize: 34 }} aria-hidden>📷</div>
            <div className="gt-empty-h">{onlyPending ? "Nothing is outside" : "No entries yet"}</div>
          </div>
        ) : (
          <>
            {all.map((c) => {
              const k = dayKey(c.moved_at);
              const head = k !== seenDay;
              seenDay = k;
              const meta = [c.challan_no, c.vehicle_no].filter(Boolean).join(" · ");
              return (
                <div key={c.id} style={{ display: "contents" }}>
                  {head ? <div className="gt-day">{dayLabel(c.moved_at)}</div> : null}
                  <div className={`gt-row gt-row--${c.direction}`}>
                    <div className="gt-bub">
                      <div className="gt-bub-head">
                        <span className="gt-arrow">{c.direction === "out" ? "↗ EXIT" : "↙ ENTRY"}</span>
                        <span className="gt-clock">{clock(c.moved_at)}</span>
                        {c.party ? <span className="gt-party">{c.party}</span> : null}
                      </div>
                      {meta ? <div className="gt-meta">{meta}</div> : null}
                      {c.items.length ? (
                        <div className="gt-items">
                          {c.items.map((it, i) => (
                            <div key={i} className="gt-item">
                              <span className="gt-item-q">{it.code ?? `${it.qty ?? "—"}${it.unit ? ` ${it.unit}` : ""}`}</span>
                              <span className="gt-item-n">
                                {it.name}
                                {it.remark ? <span className="gt-item-r"> · {it.remark}</span> : null}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {/* A tick and a question mark: readable without reading. */}
                      {c.slip?.length ? (
                        <div className="gt-score">
                          <span className="gt-score-ok">✓ {c.slip.filter((l) => l.state === "back").length}</span>
                          {c.slip.some((l) => l.state !== "back") ? (
                            <span className="gt-score-no">? {c.slip.filter((l) => l.state !== "back").length}</span>
                          ) : null}
                        </div>
                      ) : null}
                      {c.note ? <div className="gt-note">{c.note}</div> : null}
                      <div className="gt-shots">{thumbs(c)}</div>

                      {canAudit && c.read_status === "pending" ? <div className="gt-hint">Reading the photo…</div> : null}
                      {canAudit && c.problems.length ? (
                        <div className="gt-prob">
                          {c.problems.map((p, i) => <div key={i}>⚠ {p}</div>)}
                        </div>
                      ) : null}

                      <div className="gt-foot">
                        {canAudit ? (
                          <>
                            {c.challan_id ? <Link className="gt-act" href={`/gate/challans/${c.challan_id}`}>Open challan</Link> : null}
                            <button type="button" className="gt-act" onClick={() => setEditing(c)}>Correct</button>
                            {c.problems.length ? (
                              <button type="button" className="gt-act" disabled={busy} onClick={() => run(() => clearProblemsAction(c.id))}>OK, checked</button>
                            ) : null}
                            {c.read_status !== "done" || (c.direction === "in" && c.problems.length) ? (
                              <button type="button" className="gt-act" disabled={busy} onClick={() => run(() => rereadAction(c.id))}>Read again</button>
                            ) : null}
                            {c.direction === "out" && !c.challan_id ? (
                              <button type="button" className="gt-act" disabled={busy} onClick={() => markReturned(c.id, !c.closed_at)}>
                                {c.closed_at ? "✓ Returned" : "Mark returned"}
                              </button>
                            ) : null}
                            {c.by_name ? <span>{c.by_name}</span> : null}
                          </>
                        ) : null}
                        {canRemove(c) ? (
                          <button type="button" className="gt-act" disabled={busy} onClick={() => remove(c.id)}>Remove</button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            {more && !onlyPending ? (
              <button type="button" className="gt-more" onClick={loadOlder} disabled={busy}>Older entries</button>
            ) : null}
          </>
        )}
      </div>

      {sent ? <div className="gt-sent" role="status">✓ {sent === "out" ? "Exit" : "Entry"} saved</div> : null}

      <div className="gt-bar">
        {(["out", "in"] as const).map((d) => (
          <button
            key={d}
            type="button"
            className={`gt-go gt-go--${d}`}
            onClick={() => {
              setSheet(d);
              setErr(null);
              challanCam.current?.click();
            }}
          >
            {d === "out" ? "↗ Exit" : "↙ Entry"}
          </button>
        ))}
      </div>

      {sheet ? (
        <div className="gt-scrim">
          <div className="gt-sheet" data-kbd-off role="dialog" aria-label={sheet === "out" ? "Exit" : "Entry"}>
            <div className={`gt-sheet-top gt-sheet-top--${sheet}`}>
              <div className="gt-sheet-title">{sheet === "out" ? "↗ Exit" : "↙ Entry"}</div>
              <div className="gt-gap" />
              <button type="button" className="gt-icon" aria-label="Close" onClick={closeSheet} disabled={busy}>×</button>
            </div>
            <div className="gt-sheet-body">
              {sheet === "out" ? tile("challan", "📄", "Challan photo") : tile("challan", "📝", "Code paper photo")}
              {qr ? <div className="gt-qr">✓ {qr}</div> : null}
              {tile("goods", "📦", "Item photo")}
              {err ? <div className="gt-err">{err}</div> : null}
            </div>
            <div className="gt-sheet-foot">
              <button type="button" className={`gt-send gt-send--${sheet}`} onClick={send} disabled={busy || !shots.length}>
                {busy ? "Sending…" : "Send"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {editing ? (
        <GateEditSheet
          card={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      ) : null}

      {zoom ? (
        <div className="gt-lightbox" onClick={() => setZoom(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoom} alt="Photo" />
        </div>
      ) : null}
    </div>
  );
}
