"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { shrinkImage } from "@/lib/compress-image";
import { readQr } from "@/lib/read-qr";
import { findChallanNo, GATE_BUCKET, type GateCard, type GateDirection } from "@/lib/gate";
import { GateEditSheet } from "./gate-edit-sheet";
import { EntryDetail, EntryRow, isReading, KeeperCard } from "./gate-entry";
import { Icon, type IconName } from "./gate-icons";
import { GateStyles } from "./gate-styles";
import {
  clearProblemsAction,
  deleteCrossingAction,
  loadCardAction,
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
//
// The office gets the same feed as a list with the photo beside it: its
// job is to compare the paper with what was read off it, and that is one
// look, not four presses.

type Kind = "challan" | "goods";
type Shot = { id: string; kind: Kind; preview: string };

// Always India's clock: the server renders in UTC, and a time that
// differs between the two is a hydration error as well as a wrong time.
const IST = "Asia/Kolkata";
const dayKey = (d: string | Date) => new Date(d).toLocaleDateString("en-CA", { timeZone: IST });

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
  toCheck,
  canAudit,
  myId,
}: {
  initial: GateCard[];
  initialMore: boolean;
  pending: GateCard[];
  toCheck: GateCard[];
  canAudit: boolean;
  myId: string;
}) {
  const router = useRouter();
  const [older, setOlder] = useState<GateCard[]>([]);
  const [more, setMore] = useState(initialMore);
  const [tab, setTab] = useState<"all" | "check" | "out">("all");
  /** Pressed by hand. With nothing pressed a wide screen shows the first. */
  const [picked, setPicked] = useState<string | null>(null);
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
  const listRef = useRef<HTMLDivElement | null>(null);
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
  const reading = initial.some(isReading);
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [reading, router]);

  const all = useMemo(() => {
    if (tab === "out") return pending;
    if (tab === "check") return toCheck;
    const known = new Set(initial.map((c) => c.id));
    return [...initial, ...older.filter((c) => !known.has(c.id))];
  }, [initial, older, tab, pending, toCheck]);

  const open = all.find((c) => c.id === picked) ?? null;
  const side = open ?? all[0] ?? null;

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (zoom) setZoom(null);
      else if (!editing && !sheet) setPicked(null);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [zoom, editing, sheet]);

  /** Older pages live only in this screen, so a refresh misses them. */
  const renew = useCallback(async (id: string) => {
    const fresh = await loadCardAction(id).catch(() => null);
    if (fresh) setOlder((o) => o.map((c) => (c.id === id ? fresh : c)));
  }, []);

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

  const hasList = shots.some((s) => s.kind === "challan");
  const send = useCallback(async () => {
    if (!sheet || !hasList || busy) return;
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
      listRef.current?.scrollTo({ top: 0 });
    } catch {
      setErr("The photo did not go. Check the internet and press Send again.");
    } finally {
      setBusy(false);
    }
  }, [sheet, shots, hasList, qr, busy, upload, closeSheet, router]);

  // ── The feed's own buttons ──────────────────────────────────────
  const run = useCallback(
    async (job: () => Promise<{ ok: boolean; error?: string }>, id?: string) => {
      setBusy(true);
      setErr(null);
      try {
        const res = await job();
        if (!res.ok) setErr(res.error ?? "That did not work.");
        router.refresh();
        if (id && older.some((c) => c.id === id)) await renew(id);
        return res.ok;
      } catch {
        setErr("No connection. Try again.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [router, older, renew],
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
    void run(() => setReturnedAction(fd), id);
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

  /** One big square per photo: he should SEE whether it came out sharp. */
  const tile = (kind: Kind, icon: IconName, label: string, hindi: string) => {
    const mine = shots.filter((s) => s.kind === kind);
    const last = mine[mine.length - 1];
    const shoot = () => (kind === "challan" ? challanCam : goodsCam).current?.click();
    return (
      <div className={`gt-tile${last ? " gt-tile--on" : ""}`}>
        {last ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={last.preview} alt={label} />
            <button type="button" className="gt-tile-x" aria-label="Remove photo" onClick={() => dropShot(last)} disabled={busy}><Icon name="close" size={20} /></button>
            <span className="gt-tile-ok"><Icon name="check" size={16} />{mine.length > 1 ? mine.length : null}</span>
            <button type="button" className="gt-tile-add" onClick={shoot} disabled={busy}><Icon name="plus" size={18} /> Add</button>
          </>
        ) : (
          <button type="button" className="gt-tile-go" onClick={shoot} disabled={busy} aria-label={label}>
            <span className="gt-tile-i"><Icon name={icon} size={34} /></span>
            <b>{label}</b>
            <span>{hindi}</span>
          </button>
        )}
      </div>
    );
  };

  // The camera waits to be asked. Daksh, Dec 2026: "the camera instantly
  // opens; the screen should show upload list, then item image if list
  // image is uploaded." So it is two steps, and the second appears only
  // when the first is done.
  const go = (d: GateDirection) => {
    setSheet(d);
    setErr(null);
  };
  const twoSteps = hasList || shots.some((s) => s.kind === "goods");
  const goBtn = (d: GateDirection) => (
    <button key={d} type="button" className={`gt-go gt-go--${d}`} onClick={() => go(d)}>
      <Icon name={d} size={24} />
      <span><b>{d === "out" ? "Exit" : "Entry"}</b><small>{d === "out" ? "बाहर" : "अंदर"}</small></span>
    </button>
  );
  const tabBtn = (id: typeof tab, label: string, n?: number) => (
    <button key={id} type="button" className={`gt-tab${tab === id ? " gt-tab--on" : ""}`} aria-pressed={tab === id}
      onClick={() => { setTab(id); setPicked(null); listRef.current?.scrollTo({ top: 0 }); }}>
      {label}{n ? <span className={`gt-n gt-n--${id}`}>{n}</span> : null}
    </button>
  );

  let seenDay = "";

  return (
    <div className={`gt allow-portrait ${canAudit ? "gt--office" : "gt--keeper"}`}>
      <GateStyles />

      <input ref={challanCam} type="file" accept="image/*" capture="environment" hidden
        onChange={(e) => onPhotos("challan", e.currentTarget)} />
      <input ref={goodsCam} type="file" accept="image/*" capture="environment" hidden
        onChange={(e) => onPhotos("goods", e.currentTarget)} />

      {canAudit ? (
        <div className="gt-top">
          <h1 className="gt-title">Gate register</h1>
          <div className="gt-tabs">
            {tabBtn("all", "All")}
            {tabBtn("check", "To check", toCheck.length)}
            {tabBtn("out", "Outside", pending.length)}
          </div>
          <div className="gt-links">
            <Link className="gt-btn" href="/gate/challans"><Icon name="list" size={16} /> Challans</Link>
            <a className="gt-btn" href="/api/gate/export" title="Download this month as Excel"><Icon name="down" size={16} /> Excel</a>
          </div>
          <div className="gt-top-go">{(["out", "in"] as const).map(goBtn)}</div>
        </div>
      ) : null}

      <div className="gt-room">
        <div className="gt-feed" ref={listRef}>
          {err && !sheet && !editing ? <div className="gt-err">{err}</div> : null}
          {all.length === 0 ? (
            <div className="gt-empty">
              <span className="gt-empty-i"><Icon name={tab === "check" ? "check" : tab === "out" ? "box" : "camera"} size={30} /></span>
              <div className="gt-empty-h">{tab === "check" ? "Nothing to check" : tab === "out" ? "Nothing is outside" : "No entries yet"}</div>
              {tab === "all" ? <div className="gt-empty-p">Press Exit or Entry and take a photo.</div> : null}
            </div>
          ) : (
            <>
              {all.map((c) => {
                const k = dayKey(c.moved_at);
                const head = k !== seenDay;
                seenDay = k;
                return (
                  <div key={c.id} style={{ display: "contents" }}>
                    {head ? <div className="gt-day" suppressHydrationWarning>{dayLabel(c.moved_at)}</div> : null}
                    {canAudit ? (
                      <EntryRow c={c} on={side?.id === c.id} onOpen={() => setPicked(c.id)} />
                    ) : (
                      <KeeperCard c={c} busy={busy} onZoom={setZoom} onRemove={canRemove(c) ? () => remove(c.id) : null} />
                    )}
                  </div>
                );
              })}
              {more && tab === "all" ? (
                <button type="button" className="gt-more" onClick={loadOlder} disabled={busy}>Older entries</button>
              ) : null}
            </>
          )}
        </div>

        {canAudit && side ? (
          <>
            {open ? <div className="gt-shade" onClick={() => setPicked(null)} /> : null}
            <aside className={`gt-side${open ? " gt-side--open" : ""}`} aria-label="Entry details">
              <EntryDetail
                key={side.id}
                c={side}
                busy={busy}
                does={{
                  correct: () => setEditing(side),
                  ok: () => void run(() => clearProblemsAction(side.id), side.id),
                  reread: () => void run(() => rereadAction(side.id), side.id),
                  returned: (v) => markReturned(side.id, v),
                  remove: canRemove(side) ? () => void remove(side.id) : null,
                  zoom: setZoom,
                  close: () => setPicked(null),
                }}
              />
            </aside>
          </>
        ) : null}
      </div>

      {sent ? <div className="gt-sent" role="status"><Icon name="check" size={22} /> {sent === "out" ? "Exit" : "Entry"} saved</div> : null}

      <div className="gt-bar">{(["out", "in"] as const).map(goBtn)}</div>

      {sheet ? (
        <div className="gt-scrim">
          <div className="gt-sheet" data-kbd-off role="dialog" aria-label={sheet === "out" ? "Exit" : "Entry"}>
            <div className={`gt-sheet-top gt-sheet-top--${sheet}`}>
              <span className={`gt-dir gt-dir--${sheet}`}><Icon name={sheet} size={20} /></span>
              <div className="gt-sheet-title">{sheet === "out" ? "Exit" : "Entry"} <small>{sheet === "out" ? "बाहर" : "अंदर"}</small></div>
              <div className="gt-gap" />
              <button type="button" className="gt-icon" aria-label="Close" onClick={closeSheet} disabled={busy}><Icon name="close" /></button>
            </div>
            <div className="gt-sheet-body">
              <div className={`gt-tiles${twoSteps ? " gt-tiles--two" : ""}`}>
                {sheet === "out"
                  ? tile("challan", "paper", "List photo", "चालान की फोटो")
                  : tile("challan", "pen", "List photo", "कोड की पर्ची की फोटो")}
                {twoSteps ? tile("goods", "box", "Item photo", "सामान की फोटो") : null}
              </div>
              {qr ? <div className="gt-qr"><Icon name="check" size={16} /> {qr}</div> : null}
              {err ? <div className="gt-err">{err}</div> : null}
            </div>
            <div className="gt-sheet-foot">
              <button type="button" className={`gt-send gt-send--${sheet}`} onClick={send} disabled={busy || !hasList}>
                {busy ? "Sending…" : "Send · भेजें"}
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
            const id = editing.id;
            setEditing(null);
            router.refresh();
            if (older.some((c) => c.id === id)) void renew(id);
          }}
        />
      ) : null}

      {zoom ? (
        <div className="gt-lightbox" onClick={() => setZoom(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoom} alt="Photo" />
          <button type="button" className="gt-lightbox-x" aria-label="Close"><Icon name="close" size={24} /></button>
        </div>
      ) : null}
    </div>
  );
}
