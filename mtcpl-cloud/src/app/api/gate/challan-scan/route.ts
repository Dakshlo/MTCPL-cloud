// ──────────────────────────────────────────────────────────────────
// /api/gate/challan-scan — read a gate challan (mig 250)
//
// The gate man photographs the paper in his hand; this reads the party,
// the challan number and the item lines off it so he confirms instead
// of types. Sibling of /api/tools/bill-scan and /api/accounts/bill-scan
// and deliberately a third route: those read a SUPPLIER's bill for
// stock and for money. This reads OUR OWN outward challan, or a
// jobworker's return note, for a movement — no catalogue, no prices.
//
// ── Read-only ─────────────────────────────────────────────────────
//
// Writes nothing. It returns what it read, the composer shows it, and a
// server action records the crossing once a person has confirmed it. A
// photograph must never be able to put a line in the register on its
// own.
//
// ── What the model is and is not trusted with ─────────────────────
//
// Trusted: reading. Hand-written Hindi-English item names and a column
// of quantities is what it is good at.
//
// Not trusted: the direction. Whether this paper is an exit or an entry
// is the one field never taken from the page — the gate man has already
// pressed "going out" or "coming in" before the camera opens, and he is
// standing at the gate looking at the lorry. The model is told to
// report what the paper says, and we keep it only as a hint to show
// him, never as the answer.
//
// Env: ANTHROPIC_API_KEY (required)
//      GATE_SCAN_MODEL (optional — defaults to claude-sonnet-4-6, about
//      ₹2 a challan. A gate challan has no catalogue to match against,
//      which was the hard half of the tool scanner, so this starts at
//      the cheaper read; set it to claude-opus-4-8 if real challans
//      turn out to defeat it.)
// ──────────────────────────────────────────────────────────────────

import { NextResponse, type NextRequest } from "next/server";
import Anthropic from "@anthropic-ai/sdk";

import { requireAuth } from "@/lib/auth";
import { canUseGate } from "@/lib/gate-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** A hand-written challan with twenty lines and adaptive thinking is
 *  not a two-second job, and Vercel kills the default at 15s. */
export const maxDuration = 120;

const MAX_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

const SCHEMA = {
  type: "object",
  properties: {
    party: {
      type: ["string", "null"],
      description:
        "The OTHER party on the challan — the jobworker, shop, site or person the goods go to or come from. Never MTCPL / Mat Shree / Matshree itself, which is this company.",
    },
    challan_no: { type: ["string", "null"], description: "Challan / bill / DC number exactly as printed or written" },
    challan_date: { type: ["string", "null"], description: "Date on the paper as YYYY-MM-DD, or null" },
    vehicle_no: { type: ["string", "null"], description: "Vehicle / lorry number if written, e.g. RJ24GA1234" },
    purpose: {
      type: ["string", "null"],
      description:
        "Why the goods are moving, in two or three words, if the paper says: jobwork, repair, sale, return, sample, hire.",
    },
    direction_hint: {
      type: ["string", "null"],
      enum: ["out", "in", null],
      description:
        "What the PAPER suggests: 'out' if it reads as goods leaving this company, 'in' if it reads as goods arriving. Null if it is not clear. A hint only.",
    },
    items: {
      type: "array",
      description: "One entry per item line. Skip totals, tax lines and blank ruled rows.",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "The item as written, tidied up but not renamed or translated" },
          qty: { type: ["number", "null"], description: "Quantity as a number, or null if none is written" },
          unit: { type: ["string", "null"], description: "nos, pcs, kg, bag, set, cft, sft, mtr — as written" },
          remark: { type: ["string", "null"], description: "Size, marking or note against that line" },
        },
        required: ["name", "qty", "unit", "remark"],
        additionalProperties: false,
      },
    },
    unclear: {
      type: "array",
      description: "Short notes on anything genuinely unreadable, so the man can check those lines himself.",
      items: { type: "string" },
    },
  },
  required: ["party", "challan_no", "challan_date", "vehicle_no", "purpose", "direction_hint", "items", "unclear"],
  additionalProperties: false,
} as const;

const PROMPT = `You are reading a goods challan photographed at the gate of a stone and
temple-construction factory in Rajasthan, India. The company is MTCPL —
also written Mat Shree, Matshree, M/s MTCPL. It is OUR company, so it is
never the "party": the party is whoever is on the other side of the
movement.

Read the paper and report what is on it.

Rules:
- Item names: tidy the handwriting, do not rename. "jagti jali" stays
  "jagti jali". Hindi written in Devanagari or in Roman letters stays as
  it is written. Never translate a stone or component name into English.
- Quantities: the number as written. If a line has no quantity, null —
  do not guess 1.
- If a quantity is struck through and rewritten, take the new one.
- Skip grand totals, tax lines, "carried forward" and empty ruled rows.
  Only real item lines.
- If you genuinely cannot read something, leave that field null and put
  a short note in "unclear" rather than inventing a plausible value. A
  blank the man fills in costs him five seconds; a confident wrong
  number goes into the month's register.
- direction_hint is a hint from the paper only. Do not try hard: null is
  a perfectly good answer.

Return only the JSON.`;

export async function POST(req: NextRequest) {
  try {
    return await handleScan(req);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    console.error("[/api/gate/challan-scan] crashed", e);
    return NextResponse.json({ ok: false, error: `Scan failed: ${msg}` }, { status: 500 });
  }
}

async function handleScan(req: NextRequest) {
  const { profile } = await requireAuth();
  if (!canUseGate(profile)) {
    return NextResponse.json({ ok: false, error: "Not allowed." }, { status: 403 });
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { ok: false, error: "Reading challans isn't set up yet." },
      { status: 503 },
    );
  }

  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ ok: false, error: "Take a photo of the challan first." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "That photo is over 10 MB — take it again." }, { status: 400 });
  }
  const mime = (file.type || "application/octet-stream").toLowerCase();
  const isPdf = mime === "application/pdf";
  if (!isPdf && !IMAGE_TYPES.has(mime)) {
    return NextResponse.json({ ok: false, error: "Use a photo or a PDF." }, { status: 400 });
  }

  const data = Buffer.from(await file.arrayBuffer()).toString("base64");
  const fileBlock = isPdf
    ? ({ type: "document", source: { type: "base64", media_type: "application/pdf", data } } as const)
    : ({
        type: "image",
        source: {
          type: "base64",
          media_type: mime as "image/jpeg" | "image/png" | "image/webp" | "image/gif",
          data,
        },
      } as const);

  const client = new Anthropic();
  const model = process.env.GATE_SCAN_MODEL || "claude-sonnet-4-6";

  const response = await client.messages.create({
    model,
    max_tokens: 8000,
    // Adaptive thinking: re-reading a crumpled hand-written column is
    // visibly better when it can look twice before answering.
    thinking: { type: "adaptive" },
    output_config: { format: { type: "json_schema", schema: SCHEMA } },
    messages: [{ role: "user", content: [fileBlock, { type: "text", text: PROMPT }] }],
  });

  if (response.stop_reason === "refusal") {
    return NextResponse.json(
      { ok: false, error: "The AI declined to read this one." },
      { status: 422 },
    );
  }

  const text = response.content.find((b) => b.type === "text")?.text ?? "";
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Couldn't read it clearly — a straighter photo in better light reads better." },
      { status: 422 },
    );
  }

  const str = (v: unknown, max: number) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const items = rawItems
    .map((r) => {
      const o = (r ?? {}) as Record<string, unknown>;
      const name = str(o.name, 160);
      if (!name) return null;
      const q = o.qty;
      return {
        name,
        qty: typeof q === "number" && Number.isFinite(q) ? q : null,
        unit: str(o.unit, 20),
        remark: str(o.remark, 200),
      };
    })
    .filter(Boolean)
    .slice(0, 60);

  const hint = parsed.direction_hint;
  return NextResponse.json({
    ok: true,
    read: {
      party: str(parsed.party, 160),
      challan_no: str(parsed.challan_no, 60),
      challan_date: str(parsed.challan_date, 10),
      vehicle_no: str(parsed.vehicle_no, 40)?.toUpperCase() ?? null,
      purpose: str(parsed.purpose, 60),
      direction_hint: hint === "out" || hint === "in" ? hint : null,
      items,
      unclear: (Array.isArray(parsed.unclear) ? parsed.unclear : [])
        .map((u) => str(u, 200))
        .filter(Boolean)
        .slice(0, 8),
    },
    model,
    usage: {
      input_tokens: response.usage?.input_tokens ?? null,
      output_tokens: response.usage?.output_tokens ?? null,
    },
  });
}
