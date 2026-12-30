"use client";

/**
 * The employee's photo and ID card.
 *
 * The card is DRAWN, on a canvas, and that one drawing is what is shown,
 * downloaded and printed, so the three cannot differ. 54 × 86 mm, the size
 * of a bank card stood upright, at 600 dots an inch.
 *
 * On it: what somebody holding the card needs. Not on it: Aadhaar, bank or
 * salary, because a card gets lost. The QR holds only a random address
 * (see /e/[token]).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Mukta } from "next/font/google";
import { btnGhost, btnPrimary } from "./salary-client";
import { dayLong } from "./salary-format";
import { saveEmployeePhotoAction } from "./actions";
import { Veil } from "./_ui/salary-parts";
import type { SalaryEmployee } from "./salary-types";

/** The same letters on every computer, and it has Hindi. */
const mukta = Mukta({ subsets: ["latin", "devanagari"], weight: ["500", "700", "800"], display: "swap", preload: false });

export type Qr = { size: number; bits: string };

const COMPANY = {
  name: ["Mateshwari Temple", "Construction Pvt. Ltd."],
  address: ["G-109, RIICO Industrial Area, Sirohi Road,", "Pindwara, Dist. Sirohi, Rajasthan"],
  contact: "759 759 1188   |   temple@mtcpl.co",
};

/* ── The drawing ───────────────────────────────────────────────────── */

// Tenths of a millimetre.
const W = 540, H = 860;
const SCALE = 600 / 254;
const BROWN = "#2a2013", CREAM = "#fbf7ef", GOLD = "#c9973a", PALE = "#ecd295", INK = "#2d2410", SOFT = "#7a6a52";

type Ctx = CanvasRenderingContext2D;
type Art = { logo: HTMLImageElement | null; photo: HTMLImageElement | null };

function load(src: string, cors = false): Promise<HTMLImageElement | null> {
  return new Promise((done) => {
    const img = new Image();
    if (cors) img.crossOrigin = "anonymous";
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = src;
  });
}

const font = (weight: 500 | 700 | 800, size: number) => `${weight} ${size}px ${mukta.style.fontFamily}, sans-serif`;

/** Words onto at most `most` lines, letters made smaller until they fit. */
function fit(c: Ctx, text: string, weight: 500 | 700 | 800, size: number, width: number, most: number): { size: number; lines: string[] } {
  for (let s = size; ; s -= 1) {
    c.font = font(weight, s);
    const lines: string[] = [];
    for (const w of text.trim().split(/\s+/)) {
      const last = lines[lines.length - 1];
      if (last !== undefined && c.measureText(`${last} ${w}`).width <= width) lines[lines.length - 1] = `${last} ${w}`;
      else lines.push(w);
    }
    if (s <= 14 || (lines.length <= most && lines.every((l) => c.measureText(l).width <= width))) return { size: s, lines: lines.slice(0, most) };
  }
}

/** A cusped temple arch, the frame round the photo. */
function arch(c: Ctx, x: number, y: number, w: number, h: number) {
  const cx = x + w / 2, spring = y + h * 0.4, rx = w / 2, ry = h * 0.4;
  const at = (deg: number, k = 1) => [cx + Math.cos((deg * Math.PI) / 180) * rx * k, spring - Math.sin((deg * Math.PI) / 180) * ry * k] as const;
  const cusps = [180, 148, 114, 66, 32, 0];
  c.beginPath();
  c.moveTo(x, y + h);
  c.lineTo(x, spring);
  for (let i = 1; i < cusps.length; i++) {
    const to = at(cusps[i], i === cusps.length - 1 ? 1 : 0.95);
    if (i === 3) {
      // The middle one comes to a point.
      c.quadraticCurveTo(...at(104, 1.1), cx, y - ry * 0.09);
      c.quadraticCurveTo(...at(76, 1.1), ...to);
    } else c.quadraticCurveTo(...at((cusps[i - 1] + cusps[i]) / 2, 1.13), ...to);
  }
  c.lineTo(x + w, y + h);
  c.closePath();
}

function start(canvas: HTMLCanvasElement): Ctx {
  canvas.width = Math.round(W * SCALE);
  canvas.height = Math.round(H * SCALE);
  const c = canvas.getContext("2d")!;
  c.scale(SCALE, SCALE);
  c.imageSmoothingQuality = "high";
  c.textBaseline = "alphabetic";
  c.fillStyle = CREAM;
  c.fillRect(0, 0, W, H);
  return c;
}

function drawFront(canvas: HTMLCanvasElement, e: SalaryEmployee, art: Art) {
  const c = start(canvas);
  c.fillStyle = BROWN;
  c.fillRect(0, 0, W, 352);
  c.fillStyle = GOLD;
  c.fillRect(0, 352, W, 5);

  if (art.logo) { const w = 212, h = (w * art.logo.height) / art.logo.width; c.drawImage(art.logo, (W - w) / 2, 28, w, h); }
  c.textAlign = "center";
  c.fillStyle = PALE;
  c.font = font(700, 24);
  c.fillText(COMPANY.name.join(" "), W / 2, 157, W - 40);

  const pw = 236, ph = 296, px = (W - pw) / 2, py = 206;
  arch(c, px - 13, py - 15, pw + 26, ph + 28);
  c.fillStyle = GOLD; c.fill();
  arch(c, px - 7, py - 8, pw + 14, ph + 15);
  c.fillStyle = CREAM; c.fill();
  c.save();
  arch(c, px, py, pw, ph);
  c.clip();
  if (art.photo) {
    const k = Math.max(pw / art.photo.width, (ph + 12) / art.photo.height);
    const w = art.photo.width * k, h = art.photo.height * k;
    c.drawImage(art.photo, W / 2 - w / 2, py - 12, w, h);
  } else {
    c.fillStyle = "#e9e0cf"; c.fillRect(px, py - 20, pw, ph + 20);
    c.fillStyle = "#c9b999";
    c.beginPath(); c.arc(W / 2, py + 138, 47, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.ellipse(W / 2, py + ph + 16, 92, 98, 0, Math.PI, 0); c.fill();
  }
  c.restore();

  const name = fit(c, e.name.toUpperCase(), 800, 42, W - 64, 2);
  const step = name.size * 1.08;
  let y = name.lines.length === 2 ? 566 : 584;
  c.fillStyle = INK;
  c.font = font(800, name.size);
  for (const l of name.lines) { c.fillText(l, W / 2, y); y += step; }
  y += name.lines.length === 2 ? -4 : 2;
  if (e.designation) {
    const d = fit(c, e.designation.toUpperCase(), 700, 27, W - 64, 1);
    c.fillStyle = "#96691a"; c.font = font(700, d.size); c.fillText(d.lines[0], W / 2, y); y += 36;
  }
  if (e.organization) {
    const o = fit(c, e.organization, 500, 25, W - 64, 1);
    c.fillStyle = SOFT; c.font = font(500, o.size); c.fillText(o.lines[0], W / 2, y);
  }

  c.fillStyle = GOLD;
  c.fillRect(0, 757, W, 5);
  c.fillStyle = BROWN;
  c.fillRect(0, 762, W, H - 762);
  c.fillStyle = PALE;
  c.font = font(800, 46);
  c.fillText(`ID ${e.code}`, W / 2, 827);
}

function drawBack(canvas: HTMLCanvasElement, e: SalaryEmployee, qr: Qr) {
  const c = start(canvas);
  c.fillStyle = BROWN;
  c.fillRect(0, 0, W, 30);
  c.fillStyle = GOLD;
  c.fillRect(0, 30, W, 5);

  const rows = ([
    ["Father / husband", e.fatherName], ["Phone", e.phone], ["Emergency phone", e.emergencyPhone], ["Blood group", e.bloodGroup], ["Joined on", dayLong(e.joinedOn)],
  ] as Array<[string, string | null]>).filter((r): r is [string, string] => !!r[1]);
  let y = 86;
  for (const [label, value] of rows) {
    c.textAlign = "left";
    c.fillStyle = SOFT; c.font = font(500, 23); c.fillText(label, 38, y);
    const v = fit(c, value, 700, 26, 262, 2);
    c.fillStyle = INK; c.font = font(700, v.size); v.lines.forEach((l, i) => c.fillText(l, 240, y + i * 27));
    y += (v.lines.length - 1) * 27;
    c.fillStyle = "#e6dcc8"; c.fillRect(38, y + 15, W - 76, 1.5);
    y += 52;
  }

  // Sits in the middle of whatever the details left free.
  const q = 212, qx = 38, qy = Math.round((y - 20 + 640 - q) / 2);
  const cell = q / qr.size;
  c.fillStyle = "#fff"; c.fillRect(qx, qy, q, q);
  c.strokeStyle = GOLD; c.lineWidth = 3; c.strokeRect(qx - 1.5, qy - 1.5, q + 3, q + 3);
  const pad = 14, k = (q - pad * 2) / (cell * qr.size);
  c.fillStyle = "#000";
  for (let i = 0; i < qr.bits.length; i++) if (qr.bits[i] === "1") c.fillRect(qx + pad + (i % qr.size) * cell * k, qy + pad + Math.floor(i / qr.size) * cell * k, cell * k + 0.25, cell * k + 0.25);

  const sx = 290, sw = W - 38 - sx;
  c.textAlign = "center";
  c.fillStyle = INK; c.font = font(800, 34); c.fillText(`ID ${e.code}`, sx + sw / 2, qy + 40);
  c.fillStyle = SOFT; c.fillRect(sx, qy + q - 34, sw, 2);
  c.font = font(500, 21); c.fillText("Authorised signature", sx + sw / 2, qy + q - 8);

  c.fillStyle = GOLD;
  c.fillRect(0, 657, W, 5);
  c.fillStyle = BROWN;
  c.fillRect(0, 662, W, H - 662);
  c.fillStyle = PALE; c.font = font(500, 21); c.fillText("If found, please return to", W / 2, 697);
  c.fillStyle = "#fff"; c.font = font(700, 25); c.fillText(COMPANY.name.join(" "), W / 2, 731, W - 40);
  c.fillStyle = "#e8dcc4"; c.font = font(500, 21);
  COMPANY.address.forEach((l, i) => c.fillText(l, W / 2, 763 + i * 27, W - 40));
  c.fillStyle = PALE; c.font = font(700, 23); c.fillText(COMPANY.contact, W / 2, 829, W - 40);
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
const png = (canvas: HTMLCanvasElement) => new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("empty"))), "image/png"));

export function IdCard({ employee: e, photoUrl, qr, onDetails }: { employee: SalaryEmployee; photoUrl: string | null; qr: Qr; onDetails: () => void }) {
  const front = useRef<HTMLCanvasElement>(null);
  const back = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"drawing" | "ready" | "nophoto">("drawing");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let gone = false;
    void (async () => {
      const [logo, photo] = await Promise.all([
        load("/logo-light.png"), photoUrl ? load(photoUrl, true) : null,
        ...([500, 700, 800] as const).map((w) => document.fonts.load(font(w, 40), "Aक").catch(() => null)),
      ] as [Promise<HTMLImageElement | null>, Promise<HTMLImageElement | null> | null]);
      if (gone || !front.current || !back.current) return;
      drawFront(front.current, e, { logo, photo });
      drawBack(back.current, e, qr);
      // A card without the face it should have must not be printed unnoticed.
      setState(photoUrl && !photo ? "nophoto" : "ready");
    })();
    return () => { gone = true; };
  }, [e, photoUrl, qr]);

  const file = `${e.code} ${e.name.replace(/[^\p{L}\p{N} ]/gu, "").trim()}`;
  const run = async (make: () => Promise<Blob>, ext: string) => {
    if (busy || state !== "ready") return;
    setBusy(true); setErr("");
    try { save(await make(), `${file}.${ext}`); } catch { setErr("It did not download. Try again."); }
    setBusy(false);
  };
  const pdf = async () => {
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.create();
    const pt = 72 / 254;
    for (const side of [front.current!, back.current!]) {
      const img = await doc.embedPng(await (await png(side)).arrayBuffer());
      doc.addPage([W * pt, H * pt]).drawImage(img, { x: 0, y: 0, width: W * pt, height: H * pt });
    }
    doc.setTitle(file);
    return new Blob([(await doc.save()) as BlobPart], { type: "application/pdf" });
  };
  const picture = async () => {
    const both = document.createElement("canvas");
    const { width: w, height: h } = front.current!;
    const m = Math.round(w * 0.06);
    both.width = w * 2 + m * 3; both.height = h + m * 2;
    const c = both.getContext("2d")!;
    c.fillStyle = "#fff"; c.fillRect(0, 0, both.width, both.height);
    c.drawImage(front.current!, m, m); c.drawImage(back.current!, w + m * 2, m);
    return png(both);
  };

  const lacks = [!photoUrl && "photo", !e.phone && "phone", !e.emergencyPhone && "emergency phone", !e.bloodGroup && "blood group"].filter(Boolean) as string[];
  const off = busy || state !== "ready";
  return (
    <section className="sp-box ic-box">
      <style>{`
.ic-box { margin-top: 18px; }
.ic { display: flex; flex-wrap: wrap; align-items: center; gap: 22px 34px; }
.ic-cards { display: flex; flex-wrap: wrap; gap: 20px; }
.ic-cards canvas { display: block; width: 243px; height: 387px; border-radius: 13px; box-shadow: 0 1px 2px rgba(45,36,16,.2), 0 10px 26px rgba(45,36,16,.16); }
[data-theme="dark"] .ic-cards canvas { outline: 1px solid rgba(201,151,58,.4); }
.ic-side { flex: 1 1 260px; max-width: 400px; font-size: 13px; line-height: 1.55; color: var(--muted); }
.ic-side b { display: block; font-size: 25px; font-weight: 800; letter-spacing: .01em; color: var(--text); }
.ic-side p { margin: 4px 0 0; }
.ic-btns { display: flex; flex-wrap: wrap; gap: 9px; margin: 16px 0 0; }
.ph { position: relative; flex: 0 0 auto; width: 88px; height: 110px; padding: 0; border: 1px solid var(--border); border-radius: 12px; background: var(--bg); overflow: hidden; cursor: pointer; font: inherit; }
.ph:focus-visible { outline: 3px solid var(--gold); outline-offset: 2px; }
.ph img { display: block; width: 100%; height: 100%; object-fit: cover; }
.ph i { display: grid; place-items: center; height: 82px; font-style: normal; font-size: 30px; font-weight: 800; color: var(--gold-dark); }
.ph span { position: absolute; left: 0; right: 0; bottom: 0; padding: 5px 0 6px; background: rgba(42,32,19,.82); color: #fff; font-size: 11.5px; font-weight: 700; }
.crop { position: relative; width: 240px; height: 300px; margin: 0 auto; border-radius: 12px; background: var(--bg); overflow: hidden; touch-action: none; cursor: grab; }
.crop img { position: absolute; left: 0; top: 0; max-width: none; transform-origin: 0 0; user-select: none; -webkit-user-drag: none; pointer-events: none; }
.zoom { display: flex; align-items: center; gap: 12px; margin: 14px auto 0; width: 240px; font-size: 12.5px; font-weight: 600; }
.zoom input { flex: 1; min-width: 0; accent-color: var(--gold-dark); }
@media (max-width: 560px) { .ic-cards { justify-content: center; width: 100%; } }
`}</style>
      <h2>ID card</h2>
      <div className="ic">
        <div className="ic-cards">
          <canvas ref={front} role="img" aria-label={`Front of the ID card of ${e.name}, number ${e.code}`} />
          <canvas ref={back} role="img" aria-label="Back of the ID card, with the QR code" />
        </div>
        <div className="ic-side">
          <b>ID {e.code}</b>
          <p>This number and the QR belong to {e.name} only. They never change, so the card stays right.</p>
          {lacks.length > 0 && <p>Not on the card yet: {lacks.join(", ")}. {lacks.some((l) => l !== "photo") && <button type="button" className="sl-retry" style={{ fontSize: 13, color: "var(--gold-dark)" }} onClick={onDetails}>Add details</button>}</p>}
          {state === "nophoto" && <p className="sl-bad">The photo did not load, so the card can&apos;t be downloaded. Reload the page.</p>}
          <div className="ic-btns">
            <button type="button" disabled={off} style={{ ...btnPrimary, opacity: off ? 0.55 : 1 }} onClick={() => run(pdf, "pdf")}>Download to print (PDF)</button>
            <button type="button" disabled={off} style={{ ...btnGhost, opacity: off ? 0.55 : 1 }} onClick={() => run(picture, "png")}>Download picture</button>
          </div>
          {err && <p className="sl-bad">{err}</p>}
          <p style={{ marginTop: 11, fontSize: 12.5 }}>The PDF is card size, 54 × 86 mm: front, then back.</p>
        </div>
      </div>
    </section>
  );
}

/* ── The photo ─────────────────────────────────────────────────────── */

// The frame on screen, and what is saved from it.
const FW = 240, FH = 300, OUT = 2.8;

export function PhotoButton({ id, name, url }: { id: string; name: string; url: string | null }) {
  const pick = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<string | null>(null);
  const shut = useCallback(() => setFile((f) => { if (f) URL.revokeObjectURL(f); return null; }), []);
  const initials = name.replace(/^(mr|mrs|ms|shri|smt)\.?\s+/i, "").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <>
      <button type="button" className="ph" onClick={() => pick.current?.click()} aria-label={url ? `Change the photo of ${name}` : `Add a photo of ${name}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {url ? <img src={url} alt="" /> : <i>{initials}</i>}
        <span>{url ? "Change" : "Add photo"}</span>
      </button>
      <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setFile(URL.createObjectURL(f)); }} />
      {file && <CropPhoto id={id} name={name} src={file} onClose={shut} />}
    </>
  );
}

/** Drag and zoom until the face fills the frame; phones never centre it. */
function CropPhoto({ id, name, src, onClose }: { id: string; name: string; src: string; onClose: () => void }) {
  const router = useRouter();
  const img = useRef<HTMLImageElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const grab = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  const base = size ? Math.max(FW / size.w, FH / size.h) : 1;
  const inside = (v: { zoom: number; x: number; y: number }) => {
    const w = (size?.w ?? 0) * base * v.zoom, h = (size?.h ?? 0) * base * v.zoom;
    return { zoom: v.zoom, x: Math.min(0, Math.max(FW - w, v.x)), y: Math.min(0, Math.max(FH - h, v.y)) };
  };
  const zoomTo = (zoom: number) => setView((v) => {
    const k = zoom / v.zoom;
    return inside({ zoom, x: FW / 2 - (FW / 2 - v.x) * k, y: FH / 2 - (FH / 2 - v.y) * k });
  });

  async function keep() {
    if (!size || !img.current || busy) return;
    setBusy(true); setErr("");
    try {
      const out = document.createElement("canvas");
      out.width = FW * OUT; out.height = FH * OUT;
      const c = out.getContext("2d")!;
      c.imageSmoothingQuality = "high";
      c.fillStyle = "#fff"; c.fillRect(0, 0, out.width, out.height);
      const k = base * view.zoom * OUT;
      c.drawImage(img.current, view.x * OUT, view.y * OUT, size.w * k, size.h * k);
      const blob = await new Promise<Blob | null>((r) => out.toBlob(r, "image/jpeg", 0.9));
      if (!blob) throw new Error();
      const fd = new FormData();
      fd.set("id", id);
      fd.set("photo", blob, "photo.jpg");
      const res = await saveEmployeePhotoAction(fd);
      if (!res.ok) { setErr(res.error); setBusy(false); return; }
      router.refresh();
      onClose();
    } catch {
      setErr("The photo did not save. Check the connection and try again.");
      setBusy(false);
    }
  }

  return (
    <Veil>
      <div className="sl-sheet" style={{ width: "min(400px, 100%)" }} role="dialog" aria-modal="true" aria-label={`Photo of ${name}`}>
        <header><h2>Photo of {name}</h2><p>Drag it so the face is in the middle.</p></header>
        <div className="sl-sheet-body">
          <div
            className="crop"
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); grab.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y }; }}
            onPointerMove={(e) => { const g = grab.current; if (g) setView((v) => inside({ zoom: v.zoom, x: g.x + e.clientX - g.px, y: g.y + e.clientY - g.py })); }}
            onPointerUp={() => { grab.current = null; }} onPointerCancel={() => { grab.current = null; }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              ref={img} src={src} alt="" draggable={false}
              style={size ? { width: size.w, height: size.h, transform: `translate(${view.x}px, ${view.y}px) scale(${base * view.zoom})` } : { visibility: "hidden" }}
              onLoad={(e) => {
                const w = e.currentTarget.naturalWidth, h = e.currentTarget.naturalHeight, b = Math.max(FW / w, FH / h);
                setSize({ w, h });
                // Faces are in the upper half of a standing photo.
                setView({ zoom: 1, x: (FW - w * b) / 2, y: (FH - h * b) * 0.25 });
              }}
              onError={() => setErr("This picture can't be opened here. Choose a JPG or PNG photo.")}
            />
          </div>
          <label className="zoom">Zoom<input type="range" min={1} max={4} step={0.02} value={view.zoom} disabled={!size} onChange={(e) => zoomTo(Number(e.target.value))} /></label>
          {err && <p className="sl-bad" style={{ margin: "12px 0 0", fontSize: 13, textAlign: "center" }}>{err}</p>}
        </div>
        <footer>
          <span />
          <button type="button" onClick={onClose} disabled={busy} style={btnGhost}>Cancel</button>
          <button type="button" onClick={keep} disabled={!size || busy} style={{ ...btnPrimary, opacity: !size || busy ? 0.55 : 1 }}>{busy ? "Saving…" : "Save photo"}</button>
        </footer>
      </div>
    </Veil>
  );
}
