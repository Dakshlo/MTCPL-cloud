"use client";

/**
 * The employee's photo and ID card.
 *
 * The card is DRAWN, on a canvas, by the same lines of code for the screen
 * and for the file, so the two cannot differ. 54 × 86 mm, the size of a bank
 * card stood upright: in the file at 600 dots an inch, on the screen at the
 * screen's own size, because small letters shrunk from print size look torn.
 *
 * On it: what somebody holding the card needs. Not on it: Aadhaar, bank or
 * salary, because a card gets lost. The QR holds only a random address
 * (see /e/[token]).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Marcellus, Poppins } from "next/font/google";
import { btnGhost, btnPrimary } from "./salary-client";
import { dayLong } from "./salary-format";
import { saveEmployeePhotoAction } from "./actions";
import { Veil } from "./_ui/salary-parts";
import type { SalaryEmployee } from "./salary-types";

/** The same letters on every computer. Poppins has Hindi; Marcellus, cut like an inscription, is for the company's name. */
const poppins = Poppins({ subsets: ["latin", "devanagari"], weight: ["500", "600", "700"], display: "swap", preload: false });
const marcellus = Marcellus({ subsets: ["latin"], weight: "400", display: "swap", preload: false });

export type Qr = { size: number; bits: string };

const COMPANY = {
  name: "Mateshwari Temple Construction Pvt. Ltd.",
  address: ["G-109, RIICO Industrial Area, Sirohi Road,", "Pindwara, Dist. Sirohi, Rajasthan"],
  contact: "759 759 1188   |   temple@mtcpl.co",
};

/* ── The drawing ───────────────────────────────────────────────────── */

// Tenths of a millimetre.
const W = 540, H = 860, EDGE = 40;
const PRINT = 600 / 254;
const DARK = "#241a11", CREAM = "#fcf8f0", COPPER = "#c48f58", DEEP = "#8a5c31", PALE = "#eecfa6", INK = "#2a1f14", SOFT = "#77664f", RULE = "#e7dcca";

/** One petal of the flower in the logo, traced from it, pointing up from the flower's middle. Drawn, not a picture, so it prints sharp at any size. */
const PETAL = "M5 -2489l18 44 37 70 12 20 43 52 60 52 50 38 170 115 50 39 83 84 40 60 19 40 10 30 11 40 10 70 0 50-10 80-10 40-19 60-31 70-60 100-30 40-54 60-3-10 10-30 86-230 22-80 9-50 4-60-4-60-21-80-50-80-66-70-76-62-210-145-60-51-40-42-10-2-30 34-70 60-210 145-50 39-50 46-43 48-50 80-10 30-12 60-2 70 5 50 9 50 20 70 94 250 3 10-4 8-53-58-30-40-39-60-41-80-19-50-21-80-10-70 0-70 11-70 19-60 31-60 28-40 94-93 80-60 130-84 40-29 38-34 65-70 40-60 37-77zM15 -1884l43 69 50 100 49 120 41 130 20 100 2 90-2 20-10 40-19 40-24 25-30 19-60 20-40 7-30-93-10 12-39 80-11 3-40-12-40-18-30-22-20-21-24-40-9-50 0-40 8-90 11-60 20-80 24-67 38-93 40-80 62-108 6 8-3 70-22 80-55 140-20 60-19 100-2 40 2 30 13 40 20 28 20 17 50 18 40 2 20-3 30-10 30-20 23-32 11-40 1-60-12-80-20-70-57-140-19-60-12-70 0-40zM195 -1118l3 3-25 50-31 80-30 130-20 170-4 110-3 10-7 130-8 70-22 120-10 40-3 6-10 4 0 10 0-100-3-20 0-760 13-10 90-18 60-24zM-5 -1442l30 3 20 9 24 25 10 20 1 10-1 30-14 27-30 27-30 6-40-6-18-14-15-20-10-30 2-30 15-30 26-20zM-195 -1120l70 27 90 18 10 3 3 7 0 110-3 20 3 20 0 540-8 150-5 8-12-38-21-100-10-80-4-80-6-60-4-110-3-10-7-100-10-70-29-120-32-80-27-50z";
const PETAL_REACH = 2490;

type Ctx = CanvasRenderingContext2D;
type Art = { logo: HTMLImageElement | null; photo: HTMLImageElement | null };
type Weight = 500 | 600 | 700;

function load(src: string, cors = false): Promise<HTMLImageElement | null> {
  return new Promise((done) => {
    const img = new Image();
    if (cors) img.crossOrigin = "anonymous";
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = src;
  });
}

const font = (weight: Weight, size: number) => `${weight} ${size}px ${poppins.style.fontFamily}, sans-serif`;
const engraved = (size: number) => `400 ${size}px ${marcellus.style.fontFamily}, serif`;

/** Words onto at most `most` lines, letters made smaller until they fit. */
function fit(c: Ctx, text: string, weight: Weight, size: number, width: number, most: number): { size: number; lines: string[] } {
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

/** Spaced-out capitals, in the font already set. Hindi letters join up, so they are never pulled apart. */
function spaced(c: Ctx, text: string, x: number, y: number, gap: number, width: number, centre = false) {
  const each = [...text].map((ch) => c.measureText(ch).width + gap);
  const whole = each.reduce((a, b) => a + b, 0) - gap;
  c.textAlign = centre ? "center" : "left";
  if (whole > width || !/^[\x20-\x7e]*$/.test(text)) { c.fillText(text, x, y, width); return; }
  c.textAlign = "left";
  let at = centre ? x - whole / 2 : x;
  [...text].forEach((ch, i) => { c.fillText(ch, at, y); at += each[i]; });
}

/** The logo's metal: light in the middle, darker to both ends. */
function metal(c: Ctx, x0: number, y0: number, x1: number, y1: number) {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, "#9a6b3f"); g.addColorStop(0.45, "#edbd85"); g.addColorStop(1, "#a8774a");
  return g;
}

function box(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** The whole flower, cut off by the card's right edge into the half the logo has. */
function flower(c: Ctx, y: number, r: number, bottom: number, alpha: number) {
  const petal = new Path2D(PETAL);
  c.save();
  c.beginPath(); c.rect(0, 0, W, bottom); c.clip();
  c.globalAlpha = alpha;
  c.translate(W + 6, y);
  c.scale(r / PETAL_REACH, r / PETAL_REACH);
  for (let i = 0; i < 8; i++) {
    c.fillStyle = metal(c, 0, 0, 0, -PETAL_REACH);
    c.fill(petal, "evenodd");
    c.rotate(Math.PI / 4);
  }
  c.beginPath(); c.arc(0, 0, 140, 0, Math.PI * 2); c.fillStyle = COPPER; c.fill();
  c.restore();
}

function start(canvas: HTMLCanvasElement, scale: number): Ctx {
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const c = canvas.getContext("2d")!;
  c.scale(scale, scale);
  c.imageSmoothingQuality = "high";
  c.textBaseline = "alphabetic";
  c.fillStyle = CREAM;
  c.fillRect(0, 0, W, H);
  return c;
}

function drawFront(canvas: HTMLCanvasElement, scale: number, e: SalaryEmployee, art: Art) {
  const c = start(canvas, scale);
  const split = 452;
  const night = c.createLinearGradient(0, 0, W * 0.4, split);
  night.addColorStop(0, "#34261a"); night.addColorStop(1, "#1c130b");
  c.fillStyle = night;
  c.fillRect(0, 0, W, split);
  flower(c, 286, 236, split, 0.62);
  c.fillStyle = metal(c, 0, 0, W, 0);
  c.fillRect(0, split, W, 6);
  if (art.logo) { const w = 236; c.drawImage(art.logo, 34, 32, w, (w * art.logo.height) / art.logo.width); }

  // Four to five, the shape the photo is saved in.
  const pw = 260, ph = 325, px = 44, py = 174;
  c.save();
  // A shadow is measured in dots, not in the card's units.
  c.shadowColor = "rgba(20,12,5,.38)"; c.shadowBlur = 24 * scale; c.shadowOffsetY = 8 * scale;
  c.fillStyle = CREAM; box(c, px - 9, py - 9, pw + 18, ph + 18, 20); c.fill();
  c.restore();
  c.save();
  box(c, px, py, pw, ph, 13);
  c.clip();
  if (art.photo) {
    const k = Math.max(pw / art.photo.width, ph / art.photo.height);
    c.drawImage(art.photo, px + (pw - art.photo.width * k) / 2, py, art.photo.width * k, art.photo.height * k);
  } else {
    const g = c.createLinearGradient(0, py, 0, py + ph);
    g.addColorStop(0, "#efe7da"); g.addColorStop(1, "#ddd0bb");
    c.fillStyle = g; c.fillRect(px, py, pw, ph);
    c.fillStyle = "#bfae92";
    c.beginPath(); c.ellipse(px + pw / 2, py + ph * 0.41, pw * 0.17, ph * 0.165, 0, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.ellipse(px + pw / 2, py + ph * 1.04, pw * 0.36, ph * 0.36, 0, Math.PI, 0); c.fill();
  }
  c.restore();

  const name = fit(c, e.name.toUpperCase(), 700, 42, W - EDGE * 2, 2);
  let y = name.lines.length === 2 ? 567 : 580;
  c.textAlign = "left";
  c.fillStyle = INK;
  for (const l of name.lines) { c.fillText(l, EDGE - 2, y); y += name.size * 1.12; }
  if (e.designation) {
    c.fillStyle = DEEP; c.font = font(600, 23);
    spaced(c, e.designation.toUpperCase(), EDGE, y - 6, 2.2, W - EDGE * 2);
  }

  c.fillStyle = RULE;
  c.fillRect(EDGE, 685, W - EDGE * 2, 1.6);
  c.fillStyle = SOFT; c.font = font(500, 18);
  spaced(c, "ID NUMBER", EDGE, 718, 1.5, 220);
  if (e.organization) spaced(c, "UNIT", 300, 718, 1.5, 200);
  c.fillStyle = INK; c.textAlign = "left";
  c.font = font(700, 42); c.fillText(e.code, EDGE - 3, 762);
  if (e.organization) { const o = fit(c, e.organization, 600, 26, W - EDGE - 299, 1); c.fillText(o.lines[0], 299, 758); }

  c.fillStyle = DARK;
  c.fillRect(0, 790, W, H - 790);
  c.fillStyle = PALE; c.font = engraved(20.5);
  spaced(c, COMPANY.name.toUpperCase(), W / 2, 833, 0.4, W - 40, true);
}

function drawBack(canvas: HTMLCanvasElement, scale: number, e: SalaryEmployee, qr: Qr) {
  const c = start(canvas, scale);
  flower(c, 250, 330, 662, 0.12);
  c.fillStyle = DARK;
  c.fillRect(0, 0, W, 22);
  c.fillStyle = metal(c, 0, 0, W, 0);
  c.fillRect(0, 22, W, 5);

  let y = 72;
  const cell = ([label, value]: [string, string], x: number, width: number) => {
    c.fillStyle = SOFT; c.font = font(500, 17.5);
    spaced(c, label, x, y, 1.2, width);
    const v = fit(c, value, 600, 27, width, 1);
    c.fillStyle = INK; c.textAlign = "left"; c.font = font(600, v.size);
    c.fillText(v.lines[0], x - 1, y + 34, width);
  };
  const rule = () => { c.fillStyle = RULE; c.fillRect(EDGE, y + 53, W - EDGE * 2, 1.6); y += 88; };
  if (e.fatherName) { cell(["FATHER / HUSBAND", e.fatherName], EDGE, W - EDGE * 2); rule(); }
  // The rest two to a line.
  const rest = ([
    ["PHONE", e.phone], ["EMERGENCY PHONE", e.emergencyPhone], ["BLOOD GROUP", e.bloodGroup], ["JOINED ON", dayLong(e.joinedOn)],
  ] as Array<[string, string | null]>).filter((r): r is [string, string] => !!r[1]);
  for (let i = 0; i < rest.length; i += 2) {
    cell(rest[i], EDGE, rest[i + 1] ? 236 : W - EDGE * 2);
    if (rest[i + 1]) cell(rest[i + 1], 300, W - EDGE - 300);
    rule();
  }

  // As big as whatever the details left free allows, and in the middle of it.
  const room = 646 - (y - 28), q = Math.min(274, room - 24), qx = EDGE, qy = y - 28 + (room - q) / 2;
  c.fillStyle = "#fff"; box(c, qx, qy, q, q, 14); c.fill();
  c.strokeStyle = COPPER; c.lineWidth = 2.5; c.stroke();
  // Three squares of white all round, or some phones can't find it.
  const dot = q / (qr.size + 6);
  c.fillStyle = "#000";
  for (let i = 0; i < qr.bits.length; i++) if (qr.bits[i] === "1") c.fillRect(qx + ((i % qr.size) + 3) * dot, qy + (Math.floor(i / qr.size) + 3) * dot, dot + 0.25, dot + 0.25);

  const sx = qx + q + 24, sw = W - EDGE - sx;
  c.fillStyle = SOFT; c.font = font(500, 17.5); spaced(c, "SCAN TO CHECK", sx, qy + 20, 0.6, sw);
  c.fillStyle = INK; c.textAlign = "left"; c.font = font(700, 34); c.fillText(e.code, sx - 1, qy + 58, sw);
  c.fillStyle = "#a8977d"; c.fillRect(sx, qy + q - 32, sw, 1.8);
  c.fillStyle = SOFT; c.font = font(500, 17.5); c.fillText("Authorised signature", sx, qy + q - 7, sw);

  c.fillStyle = metal(c, 0, 0, W, 0);
  c.fillRect(0, 662, W, 5);
  c.fillStyle = DARK;
  c.fillRect(0, 667, W, H - 667);
  c.fillStyle = "#cdb08c"; c.font = font(500, 17.5); spaced(c, "IF FOUND, PLEASE RETURN TO", W / 2, 703, 1.4, W - 60, true);
  c.textAlign = "center";
  c.fillStyle = "#fff"; c.font = engraved(25); c.fillText(COMPANY.name, W / 2, 739, W - 50);
  c.fillStyle = "#dccbb2"; c.font = font(500, 19.5);
  COMPANY.address.forEach((l, i) => c.fillText(l, W / 2, 769 + i * 26, W - 50));
  c.fillStyle = PALE; c.font = font(600, 21); c.fillText(COMPANY.contact, W / 2, 832, W - 50);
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
  const art = useRef<Art>({ logo: null, photo: null });
  const [state, setState] = useState<"drawing" | "ready" | "nophoto">("drawing");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let gone = false;
    void (async () => {
      const [logo, photo] = await Promise.all([
        load("/logo-light.png"), photoUrl ? load(photoUrl, true) : null,
        ...[...([500, 600, 700] as const).map((w) => font(w, 40)), engraved(40)].map((f) => document.fonts.load(f, "Aक").catch(() => null)),
      ] as [Promise<HTMLImageElement | null>, Promise<HTMLImageElement | null> | null]);
      if (gone || !front.current || !back.current) return;
      art.current = { logo, photo };
      // Shown 270 wide, half of W.
      const scale = Math.max(2, window.devicePixelRatio || 1) / 2;
      drawFront(front.current, scale, e, art.current);
      drawBack(back.current, scale, e, qr);
      // A card without the face it should have must not be printed unnoticed.
      setState(photoUrl && !photo ? "nophoto" : "ready");
    })();
    return () => { gone = true; };
  }, [e, photoUrl, qr]);

  const file = `${e.code} ${e.name.replace(/[^\p{L}\p{M}\p{N} ]/gu, "").trim()}`;
  const run = async (make: () => Promise<Blob>, ext: string) => {
    if (busy || state !== "ready") return;
    setBusy(true); setErr("");
    try { save(await make(), `${file}.${ext}`); } catch { setErr("It did not download. Try again."); }
    setBusy(false);
  };
  const sides = () => {
    const [a, b] = [document.createElement("canvas"), document.createElement("canvas")];
    drawFront(a, PRINT, e, art.current);
    drawBack(b, PRINT, e, qr);
    return [a, b];
  };
  const pdf = async () => {
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.create();
    const pt = 72 / 254;
    for (const side of sides()) {
      const img = await doc.embedPng(await (await png(side)).arrayBuffer());
      doc.addPage([W * pt, H * pt]).drawImage(img, { x: 0, y: 0, width: W * pt, height: H * pt });
    }
    doc.setTitle(file);
    return new Blob([(await doc.save()) as BlobPart], { type: "application/pdf" });
  };
  const picture = async () => {
    const both = document.createElement("canvas");
    const cards = sides();
    const { width: w, height: h } = cards[0];
    const m = Math.round(w * 0.06);
    both.width = w * 2 + m * 3; both.height = h + m * 2;
    const c = both.getContext("2d")!;
    c.fillStyle = "#fff"; c.fillRect(0, 0, both.width, both.height);
    // Round corners here only: the PDF is cut to shape by the printer.
    cards.forEach((side, i) => {
      const x = m + i * (w + m);
      c.save(); box(c, x, m, w, h, w * 0.055); c.clip(); c.drawImage(side, x, m); c.restore();
    });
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
.ic-cards canvas { display: block; width: 270px; height: 430px; border-radius: 15px; box-shadow: 0 1px 2px rgba(45,36,16,.2), 0 10px 26px rgba(45,36,16,.16); }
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
