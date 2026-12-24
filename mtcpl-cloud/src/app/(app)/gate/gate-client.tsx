"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { GateStyles } from "./gate-styles";
import { GATE_BUCKET, type GateCard, type GateDirection, type GateItem } from "@/lib/gate";
import {
  deleteCrossingAction,
  loadMoreAction,
  prepareGateUploadAction,
  recordCrossingAction,
  setReturnedAction,
} from "./actions";

/** Suggested reasons. Free text underneath — a gate meets reasons no
 *  list anticipated, and refusing the entry over it is not an option. */
const PURPOSES = ["Jobwork", "Repair", "Sale", "Return", "Sample", "Hire"];

type Draft = {
  direction: GateDirection;
  party: string;
  challan_no: string;
  vehicle_no: string;
  purpose: string;
  note: string;
  moved_at: string;
  items: GateItem[];
  closes_id: string | null;
};

type Shot = { file: File; preview: string; path?: string };

/** `datetime-local` wants local wall-clock with no zone on the end. */
function localStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function emptyDraft(direction: GateDirection): Draft {
  return {
    direction,
    party: "",
    challan_no: "",
    vehicle_no: "",
    purpose: "",
    note: "",
    moved_at: localStamp(new Date()),
    items: [{ name: "", qty: null, unit: null, remark: null }],
    closes_id: null,
  };
}

const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA");

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(today);
  y.setDate(y.getDate() - 1);
  if (dayKey(iso) === today.toLocaleDateString("en-CA")) return "Today";
  if (dayKey(iso) === y.toLocaleDateString("en-CA")) return "Yesterday";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

export function GateClient({
  initial,
  initialMore,
  pending,
  parties,
  canAudit,
  myId,
}: {
  initial: GateCard[];
  initialMore: boolean;
  pending: GateCard[];
  parties: string[];
  canAudit: boolean;
  myId: string;
}) {
  const [older, setOlder] = useState<GateCard[]>([]);
  const [fresh, setFresh] = useState<GateCard[]>([]);
  /** Outward ids this session has just closed. The database knows
   *  immediately; without this the bubble on screen would go on
   *  saying 'still out' until the next page load. */
  const [closedHere, setClosedHere] = useState<Record<string, string>>({});
  const [more, setMore] = useState(initialMore);
  const [onlyPending, setOnlyPending] = useState(false);
  const [sheet, setSheet] = useState<GateDirection | null>(null);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft("out"));
  const [shots, setShots] = useState<Shot[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [unclear, setUnclear] = useState<string[]>([]);
  const [zoom, setZoom] = useState<string | null>(null);

  const camera = useRef<HTMLInputElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);

  // Fold the department menu into a rail: a man at a gate on a phone
  // needs the screen. Same mechanism the notepad uses.
  useEffect(() => {
    const shell = document.querySelector(".app-shell");
    shell?.classList.add("gate-focus");
    return () => shell?.classList.remove("gate-focus");
  }, []);

  // A locally-added card stops being local the moment the server hands
  // the same id back, so nothing is ever shown twice.
  useEffect(() => {
    const known = new Set(initial.map((c) => c.id));
    setFresh((prev) => prev.filter((c) => !known.has(c.id)));
    setOlder((prev) => prev.filter((c) => !known.has(c.id)));
  }, [initial]);

  const all = useMemo(() => {
    const seen = new Set<string>();
    const rows: GateCard[] = [];
    for (const c of [...fresh, ...initial, ...older]) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      const shut = closedHere[c.id];
      rows.push(shut && !c.closed_at ? { ...c, closed_at: shut, closed_by_id: "local" } : c);
    }
    rows.sort((a, b) => (a.moved_at < b.moved_at ? 1 : a.moved_at > b.moved_at ? -1 : 0));
    return onlyPending ? rows.filter((c) => c.direction === "out" && !c.closed_at) : rows;
  }, [fresh, initial, older, onlyPending, closedHere]);

  /** What is still outside the gate.
   *
   *  The server's list PLUS anything recorded in this session that has
   *  not come back, so the count in the header and the "does this close
   *  one?" picker are both right the moment a lorry leaves — not after
   *  the next page load. */
  const openOut = useMemo(() => {
    const mine = fresh.filter((c) => c.direction === "out" && !c.closed_at);
    const ids = new Set(mine.map((c) => c.id));
    const shut = new Set([
      ...(fresh.map((c) => c.closes_id).filter(Boolean) as string[]),
      ...Object.keys(closedHere),
    ]);
    return [...mine, ...pending.filter((p) => !ids.has(p.id) && !shut.has(p.id))].sort(
      (a, b) => (a.moved_at < b.moved_at ? 1 : -1),
    );
  }, [fresh, pending, closedHere]);

  const openSheet = useCallback((direction: GateDirection) => {
    setDraft(emptyDraft(direction));
    setShots([]);
    setUnclear([]);
    setErr(null);
    setSheet(direction);
  }, []);

  const closeSheet = useCallback(() => {
    setShots((s) => {
      for (const x of s) URL.revokeObjectURL(x.preview);
      return [];
    });
    setSheet(null);
    setErr(null);
    setUnclear([]);
  }, []);

  /** Photo → storage → AI read → the form fills itself in. */
  const onPhotos = useCallback(async (files: FileList | null) => {
    if (!files?.length) return;
    const picked = [...files].slice(0, 12);
    const added: Shot[] = picked.map((f) => ({ file: f, preview: URL.createObjectURL(f) }));
    setShots((s) => [...s, ...added]);
    setErr(null);

    // Upload first: the bytes belong in storage whatever the reading
    // does, so a failed read never loses the photograph.
    setBusy("Sending the photo…");
    try {
      const fd = new FormData();
      fd.set("names", JSON.stringify(picked.map((f) => ({ name: f.name || "challan.jpg" }))));
      const prep = await prepareGateUploadAction(fd);
      if (!prep.ok) throw new Error(prep.error);

      const sb = createBrowserSupabaseClient();
      for (let i = 0; i < prep.uploads.length; i++) {
        const u = prep.uploads[i];
        const { error } = await sb.storage.from(GATE_BUCKET).uploadToSignedUrl(u.path, u.token, picked[i]);
        if (error) throw new Error(error.message);
        added[i].path = u.path;
      }
      setShots((s) => [...s]);
    } catch (e) {
      setBusy(null);
      setErr(e instanceof Error ? e.message : "The photo did not go up. Try again.");
      return;
    }

    // Then read it. Only the first page is read — a second page is
    // almost always the continuation of the same item column, and
    // sending every page doubles the cost for a worse answer.
    setBusy("Reading the challan…");
    try {
      const fd = new FormData();
      fd.set("file", picked[0]);
      const res = await fetch("/api/gate/challan-scan", { method: "POST", body: fd });
      const json = (await res.json()) as
        | { ok: true; read: Record<string, unknown> }
        | { ok: false; error: string };
      if (!json.ok) throw new Error(json.error);

      const r = json.read as {
        party: string | null;
        challan_no: string | null;
        challan_date: string | null;
        vehicle_no: string | null;
        purpose: string | null;
        items: GateItem[];
        unclear: string[];
      };
      setDraft((d) => ({
        ...d,
        // Never overwrite something the man already typed himself.
        party: d.party || r.party || "",
        challan_no: d.challan_no || r.challan_no || "",
        vehicle_no: d.vehicle_no || r.vehicle_no || "",
        purpose: d.purpose || r.purpose || "",
        items:
          r.items?.length && d.items.every((i) => !i.name.trim())
            ? r.items
            : d.items,
      }));
      setUnclear(r.unclear ?? []);
    } catch (e) {
      // The photograph is already in storage either way, and that is
      // the half that cannot be redone once the lorry has gone.
      setErr(
        (e instanceof Error ? e.message : "Could not read it.") +
          " The photo is saved — fill the rest in by hand.",
      );
    } finally {
      setBusy(null);
    }
  }, []);

  const setItem = useCallback((i: number, patch: Partial<GateItem>) => {
    setDraft((d) => {
      const items = d.items.map((x, k) => (k === i ? { ...x, ...patch } : x));
      return { ...d, items };
    });
  }, []);

  const send = useCallback(async () => {
    const items = draft.items.filter((i) => i.name.trim());
    if (!draft.party.trim()) {
      setErr(draft.direction === "out" ? "Who is it going to?" : "Who is it coming from?");
      return;
    }
    if (!items.length) {
      setErr("Write down at least one item.");
      return;
    }

    setBusy("Saving…");
    setErr(null);
    const fd = new FormData();
    fd.set("direction", draft.direction);
    fd.set("party", draft.party.trim());
    fd.set("challan_no", draft.challan_no.trim());
    fd.set("vehicle_no", draft.vehicle_no.trim());
    fd.set("purpose", draft.purpose.trim());
    fd.set("note", draft.note.trim());
    fd.set("moved_at", draft.moved_at ? new Date(draft.moved_at).toISOString() : "");
    fd.set("items", JSON.stringify(items));
    fd.set("photo_paths", JSON.stringify(shots.map((s) => s.path).filter(Boolean)));
    if (draft.closes_id) fd.set("closes_id", draft.closes_id);

    const res = await recordCrossingAction(fd);
    setBusy(null);
    if (!res.ok) {
      setErr(res.error);
      return;
    }

    // Show it straight away, with the photo the man just took — the
    // object URLs are already in hand, so there is nothing to wait for.
    const when = draft.moved_at ? new Date(draft.moved_at).toISOString() : new Date().toISOString();
    const closed = draft.closes_id ? openOut.find((o) => o.id === draft.closes_id) ?? null : null;
    const card: GateCard = {
      id: res.id,
      direction: draft.direction,
      moved_at: when,
      party: draft.party.trim(),
      challan_no: draft.challan_no.trim() || null,
      vehicle_no: draft.vehicle_no.trim().toUpperCase() || null,
      purpose: draft.purpose.trim() || null,
      items,
      note: draft.note.trim() || null,
      closes_id: draft.closes_id,
      closed_at: null,
      closed_by_id: null,
      photo_paths: shots.map((s) => s.path).filter(Boolean) as string[],
      recorded_by: myId,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      photos: shots.map((s) => ({ path: s.path ?? "", url: s.preview })),
      by_name: null,
      closes_label: closed
        ? closed.challan_no
          ? `${closed.challan_no} · ${new Date(closed.moved_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`
          : `${closed.party} · ${new Date(closed.moved_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`
        : null,
    };
    setFresh((f) => [card, ...f]);
    if (draft.closes_id) setClosedHere((m) => ({ ...m, [draft.closes_id as string]: when }));
    setShots([]);           // previews now belong to the card, do not revoke
    setSheet(null);
    setUnclear([]);
    feedRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [draft, shots, myId, openOut]);

  const remove = useCallback(async (id: string) => {
    if (!confirm("Remove this entry from the register?")) return;
    setBusy("Removing…");
    const fd = new FormData();
    fd.set("id", id);
    const res = await deleteCrossingAction(fd);
    setBusy(null);
    if (!res.ok) {
      setErr(res.error);
      return;
    }
    setFresh((f) => f.filter((c) => c.id !== id));
    setOlder((o) => o.filter((c) => c.id !== id));
    window.location.assign("/gate");
  }, []);

  const markReturned = useCallback(async (id: string, returned: boolean) => {
    setBusy(returned ? "Marking returned…" : "Reopening…");
    const fd = new FormData();
    fd.set("id", id);
    fd.set("returned", returned ? "1" : "0");
    const res = await setReturnedAction(fd);
    setBusy(null);
    if (!res.ok) {
      setErr(res.error);
      return;
    }
    setClosedHere((m) => {
      if (returned) return { ...m, [id]: new Date().toISOString() };
      const { [id]: _gone, ...rest } = m;
      return rest;
    });
    window.location.assign("/gate");
  }, []);

  const loadOlder = useCallback(async () => {
    const last = all[all.length - 1];
    if (!last) return;
    setBusy("Loading…");
    const res = await loadMoreAction(last.moved_at);
    setBusy(null);
    if (!res.ok) {
      setErr(res.error);
      return;
    }
    setOlder((o) => [...o, ...res.cards]);
    setMore(res.more);
  }, [all]);

  /** May this person take this entry back? */
  const canUnsend = (c: GateCard) =>
    canAudit ||
    (c.recorded_by === myId && Date.now() - new Date(c.created_at).getTime() < 10 * 60 * 1000);

  // ── The feed ────────────────────────────────────────────────────
  const feed: React.ReactNode[] = [];
  let seenDay = "";
  for (const c of all) {
    const k = dayKey(c.moved_at);
    if (k !== seenDay) {
      seenDay = k;
      feed.push(
        <div key={`d-${k}`} className="gt-day">
          {dayLabel(c.moved_at)}
        </div>,
      );
    }
    feed.push(
      <div key={c.id} className={`gt-row gt-row--${c.direction}`}>
        <div className="gt-bub">
          <div className="gt-bub-head">
            <span className="gt-arrow">{c.direction === "out" ? "↗ OUT" : "↙ IN"}</span>
            <span className="gt-party">{c.party}</span>
          </div>
          {(() => {
            const meta = [c.challan_no && `Challan ${c.challan_no}`, c.vehicle_no, c.purpose]
              .filter(Boolean)
              .join(" · ");
            return meta ? <div className="gt-meta">{meta}</div> : null;
          })()}

          <div className="gt-items">
            {c.items.map((it, i) => (
              <div key={i} className="gt-item">
                <span className="gt-item-q">
                  {it.qty !== null ? it.qty : "—"}
                  {it.unit ? ` ${it.unit}` : ""}
                </span>
                <span className="gt-item-n">
                  {it.name}
                  {it.remark ? <span className="gt-item-r"> · {it.remark}</span> : null}
                </span>
              </div>
            ))}
          </div>

          {c.note ? <div className="gt-note">{c.note}</div> : null}

          {c.photos.length ? (
            <div className="gt-shots">
              {c.photos.map((p, i) =>
                p.url ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    key={i}
                    className="gt-shot"
                    src={p.url}
                    alt="Challan"
                    onClick={() => setZoom(p.url)}
                  />
                ) : null,
              )}
            </div>
          ) : null}

          <div className="gt-foot">
            {c.closes_label ? <span className="gt-tick">closes {c.closes_label}</span> : null}
            {c.direction === "out" && c.closed_at ? <span className="gt-tick">✓ returned</span> : null}
            {c.direction === "out" && !c.closed_at ? (
              <button
                type="button"
                className="gt-del gt-open"
                onClick={() => markReturned(c.id, true)}
                title="Mark this outward challan as returned"
              >
                still out · mark returned
              </button>
            ) : null}
            {c.direction === "out" && c.closed_at && !c.closed_by_id && canAudit ? (
              <button type="button" className="gt-del" onClick={() => markReturned(c.id, false)}>
                reopen
              </button>
            ) : null}
            {c.by_name ? <span>{c.by_name}</span> : null}
            <span>{clock(c.moved_at)}</span>
            {canUnsend(c) ? (
              <button type="button" className="gt-del" onClick={() => remove(c.id)}>
                remove
              </button>
            ) : null}
          </div>
        </div>
      </div>,
    );
  }

  const stillOut = openOut.length;

  return (
    <div className="gt allow-portrait">
      {/*
        The app turns a phone sideways for its yard pages, and rightly —
        they are dense tables. This is the opposite: a man at a gate
        holds his phone upright in one hand while the other is on the
        challan. The rotate wall would make the one screen that must
        work one-handed the one screen that does not.
      */}
      <GateStyles />

      <div className="gt-top">
        <div>
          <div className="gt-title">Gate register</div>
          <div className="gt-sub">Every challan in and out, with its photo</div>
        </div>
        <div className="gt-gap" />
        {stillOut > 0 ? (
          <button
            type="button"
            className={`gt-pill gt-pill--warn${onlyPending ? " gt-pill--on" : ""}`}
            onClick={() => setOnlyPending((v) => !v)}
            title="Outward challans that have not come back"
          >
            {stillOut} still out
          </button>
        ) : null}
        {canAudit ? (
          <a
            className="gt-icon"
            href="/api/gate/export"
            title="Download the register as Excel"
          >
            ⬇
          </a>
        ) : null}
      </div>

      <div className="gt-feed" ref={feedRef}>
        {err && !sheet ? <div className="gt-err">{err}</div> : null}
        {all.length === 0 ? (
          <div className="gt-empty">
            <div style={{ fontSize: 34 }}>🛻</div>
            <div className="gt-empty-h">Nothing has crossed the gate yet</div>
            <div className="gt-empty-p">
              Press <b>Going out</b> or <b>Coming in</b> below, photograph the challan, and it
              reads the items off the paper for you.
              {/* The Excel sentence is for the office only — the gate keeper
                  has no ⬇ button, and pointing him at one he cannot see is
                  worse than saying nothing. */}
              {canAudit ? <> The month&rsquo;s Excel then comes out of the ⬇ button on its own.</> : null}
            </div>
          </div>
        ) : (
          <>
            {feed}
            {more && !onlyPending ? (
              <button type="button" className="gt-more" onClick={loadOlder} disabled={!!busy}>
                {busy === "Loading…" ? "Loading…" : "Older entries"}
              </button>
            ) : null}
          </>
        )}
      </div>

      <div className="gt-bar">
        <button type="button" className="gt-go gt-go--out" onClick={() => openSheet("out")}>
          ↗ Going out
        </button>
        <button type="button" className="gt-go gt-go--in" onClick={() => openSheet("in")}>
          ↙ Coming in
        </button>
      </div>

      {sheet ? (
        <div
          className="gt-scrim"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) closeSheet();
          }}
        >
          {/* data-kbd-off: the app's own on-screen keyboard is built for
              yard TABLETS typing slab and temple codes, and it fires on any
              touch screen — so on a phone it slid up over this whole sheet
              and offered a row of temple shortcuts for a field that wants a
              jobworker's name. The man at the gate gets his phone's own
              keyboard, with his own language and autocomplete. */}
          <div className="gt-sheet" data-kbd-off>
            <div className="gt-sheet-top">
              <div className="gt-sheet-title">
                {sheet === "out" ? "↗ Something going out" : "↙ Something coming in"}
              </div>
              <div className="gt-gap" />
              <button type="button" className="gt-icon" onClick={closeSheet} disabled={!!busy}>
                ✕
              </button>
            </div>

            <div className="gt-sheet-body">
              {err ? <div className="gt-err">{err}</div> : null}

              <input
                ref={camera}
                type="file"
                accept="image/*,application/pdf"
                capture="environment"
                multiple
                hidden
                onChange={(e) => {
                  void onPhotos(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                className="gt-cam"
                onClick={() => camera.current?.click()}
                disabled={!!busy}
              >
                📷 {shots.length ? `${shots.length} photo${shots.length > 1 ? "s" : ""} · add another` : "Photo of the challan"}
              </button>
              {shots.length ? (
                <div className="gt-shots">
                  {shots.map((s, i) => (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img key={i} className="gt-shot" src={s.preview} alt="Challan" onClick={() => setZoom(s.preview)} />
                  ))}
                </div>
              ) : null}
              {busy ? <div className="gt-hint">{busy}</div> : null}
              {unclear.length ? (
                <div className="gt-hint">
                  Could not read clearly: {unclear.join("; ")}. Check those lines.
                </div>
              ) : null}

              <div className="gt-f">
                <label className="gt-l" htmlFor="gt-party">
                  {sheet === "out" ? "Going to" : "Coming from"}
                </label>
                <input
                  id="gt-party"
                  list="gt-parties"
                  value={draft.party}
                  autoComplete="off"
                  onChange={(e) => setDraft((d) => ({ ...d, party: e.target.value }))}
                  placeholder={sheet === "out" ? "Jobworker, shop, site…" : "Who brought it"}
                />
                <datalist id="gt-parties">
                  {parties.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
              </div>

              <div className="gt-two">
                <div className="gt-f">
                  <label className="gt-l" htmlFor="gt-ch">Challan no.</label>
                  <input
                    id="gt-ch"
                    value={draft.challan_no}
                    autoComplete="off"
                    onChange={(e) => setDraft((d) => ({ ...d, challan_no: e.target.value }))}
                  />
                </div>
                <div className="gt-f">
                  <label className="gt-l" htmlFor="gt-vh">Vehicle</label>
                  <input
                    id="gt-vh"
                    value={draft.vehicle_no}
                    autoComplete="off"
                    onChange={(e) => setDraft((d) => ({ ...d, vehicle_no: e.target.value }))}
                  />
                </div>
              </div>

              <div className="gt-f">
                <span className="gt-l">Why</span>
                <div className="gt-chips">
                  {PURPOSES.map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`gt-chip${draft.purpose === p ? " gt-chip--on" : ""}`}
                      onClick={() =>
                        setDraft((d) => ({ ...d, purpose: d.purpose === p ? "" : p }))
                      }
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className="gt-f">
                <span className="gt-l">Items</span>
                <div className="gt-lines">
                  {draft.items.map((it, i) => (
                    <div key={i} className="gt-line">
                      <input
                        value={it.name}
                        placeholder="Item"
                        autoComplete="off"
                        onChange={(e) => setItem(i, { name: e.target.value })}
                      />
                      <input
                        value={it.qty ?? ""}
                        placeholder="Qty"
                        inputMode="decimal"
                        onChange={(e) => {
                          const v = e.target.value.trim();
                          setItem(i, { qty: v === "" || !Number.isFinite(Number(v)) ? null : Number(v) });
                        }}
                      />
                      <input
                        value={it.unit ?? ""}
                        placeholder="nos"
                        autoComplete="off"
                        onChange={(e) => setItem(i, { unit: e.target.value || null })}
                      />
                      <button
                        type="button"
                        className="gt-line-x"
                        title="Remove this line"
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            items: d.items.length > 1 ? d.items.filter((_, k) => k !== i) : d.items,
                          }))
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  className="gt-add"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      items: [...d.items, { name: "", qty: null, unit: null, remark: null }],
                    }))
                  }
                >
                  + another item
                </button>
              </div>

              {sheet === "in" && openOut.length ? (
                <div className="gt-f">
                  <span className="gt-l">Does this close an outward challan?</span>
                  <div className="gt-pend">
                    {openOut.slice(0, 25).map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        className={`gt-pend-one${draft.closes_id === o.id ? " gt-pend-one--on" : ""}`}
                        onClick={() =>
                          setDraft((d) => ({ ...d, closes_id: d.closes_id === o.id ? null : o.id }))
                        }
                      >
                        <span>
                          <span className="gt-pend-t">
                            {o.party}
                            {o.challan_no ? ` · ${o.challan_no}` : ""}
                          </span>
                          <span className="gt-pend-s">
                            {new Date(o.moved_at).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                            })}
                            {" · "}
                            {o.items.map((i) => i.name).slice(0, 3).join(", ")}
                            {o.items.length > 3 ? "…" : ""}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                  <span className="gt-hint">
                    Optional. Plenty comes in that never went out — leave it alone if nothing matches.
                  </span>
                </div>
              ) : null}

              <div className="gt-f">
                <label className="gt-l" htmlFor="gt-when">When it crossed</label>
                <input
                  id="gt-when"
                  type="datetime-local"
                  value={draft.moved_at}
                  onChange={(e) => setDraft((d) => ({ ...d, moved_at: e.target.value }))}
                />
              </div>

              <div className="gt-f">
                <label className="gt-l" htmlFor="gt-note">Note</label>
                <textarea
                  id="gt-note"
                  value={draft.note}
                  onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
                  placeholder="Anything the office should know"
                />
              </div>
            </div>

            <div className="gt-sheet-foot">
              <button type="button" className="gt-cancel" onClick={closeSheet} disabled={!!busy}>
                Cancel
              </button>
              <button type="button" className="gt-send" onClick={send} disabled={!!busy}>
                {busy ? busy : sheet === "out" ? "Record going out" : "Record coming in"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {zoom ? (
        <div className="gt-lightbox" onClick={() => setZoom(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoom} alt="Challan" />
        </div>
      ) : null}
    </div>
  );
}
