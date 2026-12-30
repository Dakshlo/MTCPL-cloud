"use server";

// Migration 028 — Accounting / Finance server actions.
//
// All "use server" exports — Next.js refuses non-async exports here.
// Result shape `{ ok: true } | { ok: false; error: string }` matches
// the cutting-approval actions (commit 246f0e7). Form-action wrappers
// that need void semantics live alongside (suffixed `FormAction`)
// and just consume the result + redirect.
//
// State machines: see CLAUDE_HANDOFF/04_modules.md → Accounts.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { requireAuth } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { notify } from "@/lib/notifications";
import {
  canAddBillVendors,
  canApplyAdvanceToBill,
  canApproveBills,
  canApproveDebit,
  canConfirmPayments,
  canFinalAudit,
  canHoldBill,
  canEditPaidBill,
  canManageAccounts,
  canManageBillVendors,
  canMarkPaid,
  canRecordAdvance,
  canRenameBillVendor,
  canSettleBills,
  canSettleWithDebit,
  canSubmitBills,
  canUnapplyAdvance,
} from "@/lib/accounts-permissions";

type ActionResult = { ok: true } | { ok: false; error: string };

async function refreshAccountsPaths() {
  revalidatePath("/accounts");
  revalidatePath("/accounts/bills");
  revalidatePath("/accounts/approvals");
  revalidatePath("/accounts/pay-today");
  revalidatePath("/accounts/payments");
  revalidatePath("/accounts/vendors");
  // Mig 090 — owner's bank-decline approval queue.
  revalidatePath("/accounts/bank-declines");
}

/** Postgres unique-violation code. Used to surface a friendly
 *  duplicate-bill error instead of leaking the raw constraint name. */
const PG_UNIQUE_VIOLATION = "23505";

/**
 * Daksh May 2026 — sanity-check the bill_date before it lands in the
 * DB. The trigger came from a real incident: an accountant typed "22
 * Feb 102025" (six-digit year — typo for 2025) into the date input,
 * the form happily submitted it, and the bill came out tagged
 * `T-102025-523`. The amount + everything else was right; only the
 * year was junk, and by then the token was burned in.
 *
 * Three guards layered:
 *   1. Strict YYYY-MM-DD shape. Rejects 6-digit years outright
 *      (the regex demands exactly 4 digits before the first dash).
 *   2. Year in [2015, currentYear + 1]. 2015 floors out anything
 *      truly historic; currentYear+1 ceilings out the "year 102025"
 *      class of bugs without blocking accountants entering a bill in
 *      late December for an early-January date.
 *   3. The whole string must round-trip through Date — catches
 *      things like 2026-02-30 (no Feb 30th) that pass the regex.
 *
 * Returns null on success, or a user-facing error string on failure.
 */
function validateBillDate(billDate: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(billDate)) {
    return "Bill date must be in YYYY-MM-DD format (4-digit year).";
  }
  const year = parseInt(billDate.slice(0, 4), 10);
  const currentYear = new Date().getFullYear();
  const MIN_YEAR = 2015;
  const MAX_YEAR = currentYear + 1;
  if (year < MIN_YEAR || year > MAX_YEAR) {
    return `Bill date year ${year} looks wrong — use a year between ${MIN_YEAR} and ${MAX_YEAR}.`;
  }
  const parsed = new Date(`${billDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return "Bill date is not a valid calendar date.";
  }
  // Re-render the parsed date back to YYYY-MM-DD and compare. Catches
  // shape-valid but calendar-invalid combos that JS silently rolls
  // forward (e.g. 2026-02-30 → 2026-03-02).
  const roundtrip = parsed.toISOString().slice(0, 10);
  if (roundtrip !== billDate) {
    return `Bill date ${billDate} isn't a real calendar date (closest valid: ${roundtrip}).`;
  }
  return null;
}

// ──────────────────────────────────────────────────────────────────
// Mig 099 — scanned bill documents (photo / PDF) in private Storage
// ──────────────────────────────────────────────────────────────────
//
// A supplier's bill scan is uploaded (optionally) at creation and shown
// on the bill detail page. Stored in the private `bill_documents` bucket;
// the path is saved on bills.document_path. Reads go through a short-lived
// signed URL minted server-side (same pattern as carving review photos).
const BILL_DOC_BUCKET = "bill_documents";
const BILL_DOC_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
const BILL_DOC_MIME_ALLOW = new Set<string>([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
]);
function billDocExt(mime: string): string {
  switch (mime) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/heic":
      return "heic";
    case "image/heif":
      return "heif";
    case "application/pdf":
      return "pdf";
    default:
      return "bin";
  }
}
/** Validate a candidate bill-document file (mime + size). Returns a
 *  user-facing error string, or null when OK. */
function validateBillDocument(file: File): string | null {
  const mime = (file.type || "").toLowerCase();
  if (!BILL_DOC_MIME_ALLOW.has(mime)) {
    return "Bill document must be a photo (JPG / PNG / WebP / HEIC) or a PDF.";
  }
  if (file.size === 0) return "Bill document file is empty.";
  if (file.size > BILL_DOC_MAX_BYTES) return "Bill document too large (max 10 MB).";
  return null;
}
/** Upload a bill document to the private bucket; returns the stored path +
 *  mime. Throws on failure. */
async function uploadBillDocument(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  billId: string,
  file: File,
): Promise<{ path: string; mime: string }> {
  const mime = (file.type || "").toLowerCase();
  const err = validateBillDocument(file);
  if (err) throw new Error(err);
  const path = `${billId}/${randomUUID()}.${billDocExt(mime)}`;
  const buffer = Buffer.from(await file.arrayBuffer());
  const { error } = await admin.storage
    .from(BILL_DOC_BUCKET)
    .upload(path, buffer, { contentType: mime, cacheControl: "3600", upsert: false });
  if (error) throw new Error(`Document upload failed: ${error.message}`);
  return { path, mime };
}
/** Mint a short-lived signed URL to view a bill document (any authed
 *  user). Returns null if the path is missing/invalid. */
export async function getSignedBillDocumentUrl(path: string): Promise<string | null> {
  await requireAuth();
  if (!path || typeof path !== "string") return null;
  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.storage.from(BILL_DOC_BUCKET).createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}
/** Owner/dev attach or replace a bill's scanned document from the detail
 *  page. Redirect-style (used by a plain <form action>). */
export async function uploadBillDocumentAction(formData: FormData) {
  const { profile } = await requireAuth();
  const billId = String(formData.get("bill_id") || "").trim();
  // Per Daksh — attach/replace later is owner-only for now.
  if (profile.role !== "owner" && profile.role !== "developer") {
    redirect(`/accounts/bills/${billId}?docerr=${encodeURIComponent("Only the owner can attach a bill document.")}`);
  }
  if (!billId) redirect("/accounts/bills?docerr=Missing+bill");
  const doc = formData.get("bill_document");
  if (!(doc instanceof File) || doc.size === 0) {
    redirect(`/accounts/bills/${billId}?docerr=${encodeURIComponent("Pick a file to upload.")}`);
  }
  const file = doc as File;
  const err = validateBillDocument(file);
  if (err) redirect(`/accounts/bills/${billId}?docerr=${encodeURIComponent(err)}`);
  const admin = createAdminSupabaseClient();
  try {
    const meta = await uploadBillDocument(admin, billId, file);
    await admin
      .from("bills")
      .update({
        document_path: meta.path,
        document_mime: meta.mime,
        document_uploaded_at: new Date().toISOString(),
        document_uploaded_by: profile.id,
      })
      .eq("id", billId);
    await logAudit(profile.id, "bill_document_uploaded", "bill", billId, { mime: meta.mime });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    redirect(`/accounts/bills/${billId}?docerr=${encodeURIComponent(msg)}`);
  }
  await refreshAccountsPaths();
  redirect(`/accounts/bills/${billId}?doc=1`);
}

/** Owner/dev remove a bill's scanned document — deletes the stored file
 *  and clears the columns so the field is empty again. Redirect-style. */
export async function removeBillDocumentAction(formData: FormData) {
  const { profile } = await requireAuth();
  const billId = String(formData.get("bill_id") || "").trim();
  if (profile.role !== "owner" && profile.role !== "developer") {
    redirect(`/accounts/bills/${billId}?docerr=${encodeURIComponent("Only the owner can remove a bill document.")}`);
  }
  if (!billId) redirect("/accounts/bills?docerr=Missing+bill");
  const admin = createAdminSupabaseClient();
  // Look up the current object path so we can delete the stored file too.
  const { data: row } = await admin.from("bills").select("document_path").eq("id", billId).maybeSingle();
  const path = (row as { document_path?: string | null } | null)?.document_path ?? null;
  if (path) {
    // Best-effort storage cleanup — never block the unlink on a storage hiccup.
    try {
      await admin.storage.from(BILL_DOC_BUCKET).remove([path]);
    } catch {
      /* ignore — the DB unlink below is what matters */
    }
  }
  await admin
    .from("bills")
    .update({
      document_path: null,
      document_mime: null,
      document_uploaded_at: null,
      document_uploaded_by: null,
    })
    .eq("id", billId);
  await logAudit(profile.id, "bill_document_removed", "bill", billId, {});
  await refreshAccountsPaths();
  redirect(`/accounts/bills/${billId}?doc=removed`);
}

// ──────────────────────────────────────────────────────────────────
// Bill submission
// ──────────────────────────────────────────────────────────────────

export async function submitBillAction(
  formData: FormData,
): Promise<
  | { ok: true; billId: string; token: string }
  // Mig 042 follow-on (Daksh): "don't show that duplicate bill
  // [banner] down when it's duplicate" — instead surface a small
  // centered peek. The action now tags the duplicate with an
  // errorCode so the client can render a focused modal rather than
  // the generic inline error banner.
  | { ok: false; error: string; errorCode?: "DUPLICATE_BILL" }
> {
  const { profile } = await requireAuth();
  if (!canSubmitBills(profile)) {
    return { ok: false, error: "You do not have permission to submit bills." };
  }
  const supabase = createAdminSupabaseClient();

  const billVendorId = String(formData.get("bill_vendor_id") || "").trim();
  const vendorBillNo = String(formData.get("vendor_bill_no") || "").trim();
  const billDate = String(formData.get("bill_date") || "").trim();
  const description = String(formData.get("description") || "").trim();
  const costHead = String(formData.get("cost_head") || "").trim() || null;
  const amountSubtotalRaw = String(formData.get("amount_subtotal") || "0");

  // Mig 062 — bills.block_cft. Only meaningful for block-purchase
  // vendors; ignored otherwise (the form only sends it when the
  // selected vendor's category lies in the Block Purchase group).
  // Empty string / 0 means "no CFT recorded" → null in DB.
  const blockCftRaw = String(formData.get("block_cft") || "").trim();
  const blockCftNum = blockCftRaw === "" ? null : Number(blockCftRaw);
  const blockCft =
    blockCftNum != null && Number.isFinite(blockCftNum) && blockCftNum > 0
      ? blockCftNum
      : null;

  // Migration 042 — tax breakdown. The form sends CGST/SGST/IGST
  // separately; gst_percent is computed as their sum so the existing
  // amount_gst / amount_total generated columns keep working
  // unchanged. TDS/TCS percent are direct inputs gated on the
  // vendor's tds_applicable / tcs_applicable flags.
  const cgstPercent = Number(formData.get("cgst_percent") || 0);
  const sgstPercent = Number(formData.get("sgst_percent") || 0);
  const igstPercent = Number(formData.get("igst_percent") || 0);
  const tdsPercent = Number(formData.get("tds_percent") || 0);
  const tcsPercent = Number(formData.get("tcs_percent") || 0);

  // Mig 081 follow-on (Daksh) — round amount_subtotal to integer
  // rupees at write time. Daksh: "from now onward new data will
  // be in round-offs. If number is 100.3 then 100, if 100.7 then
  // 101." Math.round = round half away from zero, matching the
  // spec. Old rows are not touched — only the subtotal of the
  // bill being inserted right now gets rounded. The generated
  // amount_gst / amount_total columns in Postgres will still be
  // computed by % math and may carry a paise tail; the display
  // layer's Money component rounds those at render time. Two
  // layers of defence — stored entries are clean, and stale
  // .paise tails (from pre-mig-081 rows or GST % math) display
  // as integers anyway.
  const amountSubtotal = Math.round(Number(amountSubtotalRaw) || 0);
  const taxOk = (n: number) => Number.isFinite(n) && n >= 0 && n <= 100;
  const gstPercent =
    Number.isFinite(cgstPercent) && Number.isFinite(sgstPercent) && Number.isFinite(igstPercent)
      ? cgstPercent + sgstPercent + igstPercent
      : Number(formData.get("gst_percent") || 0);

  if (!billVendorId) return { ok: false, error: "Pick a beneficiary." };
  if (!vendorBillNo) return { ok: false, error: "Vendor's bill number is required." };
  if (!billDate) return { ok: false, error: "Bill date is required." };
  // Daksh May 2026 — catches the "22 Feb 102025" class of typo
  // before the token (T-YYYY-N) bakes a 6-digit year into the row.
  {
    const dateErr = validateBillDate(billDate);
    if (dateErr) return { ok: false, error: dateErr };
  }
  if (!description) return { ok: false, error: "Description is required." };
  if (!Number.isFinite(amountSubtotal) || amountSubtotal <= 0) {
    return { ok: false, error: "Subtotal amount must be greater than zero." };
  }
  if (!taxOk(cgstPercent) || !taxOk(sgstPercent) || !taxOk(igstPercent)) {
    return { ok: false, error: "CGST / SGST / IGST must each be between 0 and 100." };
  }
  if (!Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 100) {
    return { ok: false, error: "Total GST (CGST + SGST + IGST) must be between 0 and 100." };
  }
  if (!taxOk(tdsPercent)) {
    return { ok: false, error: "TDS% must be between 0 and 100." };
  }
  if (!taxOk(tcsPercent)) {
    return { ok: false, error: "TCS% must be between 0 and 100." };
  }

  // Mig 099 — validate the optional scanned bill document up front so a
  // bad file is rejected before the bill row is created.
  const billDocFile = formData.get("bill_document");
  if (billDocFile instanceof File && billDocFile.size > 0) {
    const docErr = validateBillDocument(billDocFile);
    if (docErr) return { ok: false, error: docErr };
  }

  try {
    const { data: inserted, error } = await supabase
      .from("bills")
      .insert({
        bill_vendor_id: billVendorId,
        vendor_bill_no: vendorBillNo,
        bill_date: billDate,
        description,
        cost_head: costHead,
        amount_subtotal: amountSubtotal,
        gst_percent: gstPercent,
        cgst_percent: cgstPercent,
        sgst_percent: sgstPercent,
        igst_percent: igstPercent,
        tds_percent: tdsPercent,
        tcs_percent: tcsPercent,
        block_cft: blockCft,
        status: "pending_approval",
        submitted_by: profile.id,
      })
      .select("id, token, amount_total")
      .single();

    if (error) {
      if (error.code === PG_UNIQUE_VIOLATION) {
        // Migration 039: uniqueness is scoped to (vendor, bill_no,
        // financial_year). The same bill_no IS allowed in a different
        // FY. Tagged with errorCode so the client renders a tight
        // center-peek instead of the long inline banner.
        return {
          ok: false,
          errorCode: "DUPLICATE_BILL",
          error: "Duplicate bill — already exists for this vendor in the same financial year.",
        };
      }
      return { ok: false, error: error.message };
    }
    if (!inserted) return { ok: false, error: "Bill creation returned no row." };

    const billId = inserted.id as string;
    const token = inserted.token as string;
    const totalAmount = Number(inserted.amount_total ?? 0);

    // Mig 099 — now that we have the bill id (for the storage path), upload
    // the attached scan and stamp the document columns. Non-fatal: the bill
    // already exists, so a storage hiccup just means "no document yet" and
    // the owner can attach it later from the detail page.
    if (billDocFile instanceof File && billDocFile.size > 0) {
      try {
        const meta = await uploadBillDocument(supabase, billId, billDocFile);
        await supabase
          .from("bills")
          .update({
            document_path: meta.path,
            document_mime: meta.mime,
            document_uploaded_at: new Date().toISOString(),
            document_uploaded_by: profile.id,
          })
          .eq("id", billId);
      } catch (e) {
        console.warn("[submitBillAction] bill document upload failed (non-fatal)", e);
      }
    }

    void Promise.all([
      logAudit(profile.id, "bill_submitted", "bill", billId, {
        token,
        bill_vendor_id: billVendorId,
        vendor_bill_no: vendorBillNo,
        amount_subtotal: amountSubtotal,
        gst_percent: gstPercent,
        cgst_percent: cgstPercent,
        sgst_percent: sgstPercent,
        igst_percent: igstPercent,
        tds_percent: tdsPercent,
        tcs_percent: tcsPercent,
        amount_total: totalAmount,
      }),
      notify(
        "bill_pending_approval",
        `Bill ${token} submitted — ₹${totalAmount.toLocaleString("en-IN")}`,
        {
          message: `Awaiting owner approval. Vendor bill no ${vendorBillNo}.`,
          entityType: "bill",
          entityId: billId,
          actorId: profile.id,
          targetRoles: ["owner", "developer"],
        },
      ),
    ]).catch((e) =>
      console.warn("[submitBillAction] audit/notify failed (non-fatal)", e),
    );

    await refreshAccountsPaths();
    return { ok: true, billId, token };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[submitBillAction] FAILED", { error: msg });
    return { ok: false, error: msg };
  }
}

// ──────────────────────────────────────────────────────────────────
// Owner approval / rejection
// ──────────────────────────────────────────────────────────────────

export async function approveBillAction(formData: FormData): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canApproveBills(profile)) {
    return { ok: false, error: "You do not have permission to approve bills." };
  }
  const supabase = createAdminSupabaseClient();
  const billId = String(formData.get("bill_id") || "").trim();
  if (!billId) return { ok: false, error: "Missing bill_id." };

  const now = new Date().toISOString();
  const { data: updated, error } = await supabase
    .from("bills")
    .update({
      status: "approved",
      approved_by: profile.id,
      approved_at: now,
      rejection_note: null,
      rejected_by: null,
      rejected_at: null,
      updated_at: now,
    })
    .eq("id", billId)
    .eq("status", "pending_approval")
    .select("id, token, bill_vendor_id, submitted_by, amount_total")
    .single();

  if (error) return { ok: false, error: error.message };
  if (!updated) {
    return {
      ok: false,
      error: "Bill is no longer in pending_approval — refresh and retry.",
    };
  }

  const token = updated.token as string;
  const submitterId = (updated.submitted_by as string | null) ?? null;
  const total = Number(updated.amount_total ?? 0);

  void Promise.all([
    logAudit(profile.id, "bill_approved", "bill", billId, {
      token,
      amount_total: total,
    }),
    notify(
      "bill_approved",
      `Bill ${token} approved`,
      {
        message: `₹${total.toLocaleString("en-IN")} — now in the accountant's due list.`,
        entityType: "bill",
        entityId: billId,
        actorId: profile.id,
        targetRoles: submitterId
          ? ["accountant", "developer"]
          : ["accountant", "developer", "biller"],
      },
    ),
  ]).catch((e) => console.warn("[approveBillAction] cleanup failed", e));

  await refreshAccountsPaths();
  return { ok: true };
}

/** Form-action wrapper for `<form action>` usage on the detail page.
 *  Redirects on success or appends ?error= on failure — mirrors
 *  approveCutFormAction. */
export async function approveBillFormAction(formData: FormData) {
  const result = await approveBillAction(formData);
  const billId = String(formData.get("bill_id") || "");
  if (!result.ok) {
    redirect(
      `/accounts/bills/${encodeURIComponent(billId)}?error=${encodeURIComponent(result.error)}`,
    );
  }
  redirect("/accounts/approvals");
}

export async function rejectBillAction(formData: FormData): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canApproveBills(profile)) {
    return { ok: false, error: "You do not have permission to reject bills." };
  }
  const supabase = createAdminSupabaseClient();
  const billId = String(formData.get("bill_id") || "").trim();
  const note = String(formData.get("note") || "").trim() || null;
  if (!billId) return { ok: false, error: "Missing bill_id." };

  const now = new Date().toISOString();
  const { data: updated, error } = await supabase
    .from("bills")
    .update({
      status: "rejected",
      rejected_by: profile.id,
      rejected_at: now,
      rejection_note: note,
      updated_at: now,
    })
    .eq("id", billId)
    .eq("status", "pending_approval")
    .select("id, token, submitted_by")
    .single();

  if (error) return { ok: false, error: error.message };
  if (!updated) {
    return {
      ok: false,
      error: "Bill is no longer in pending_approval — refresh and retry.",
    };
  }

  void Promise.all([
    logAudit(profile.id, "bill_rejected", "bill", billId, {
      token: updated.token,
      note,
    }),
    notify(
      "bill_rejected",
      `Bill ${updated.token} sent back for edit`,
      {
        message: note ?? "Approver requested changes.",
        entityType: "bill",
        entityId: billId,
        actorId: profile.id,
        // Mig 058 follow-on (Daksh): added accountant + final_auditor
        // so the originating submitter (now the accountant under the
        // mig 037 model — biller stays for legacy compat) gets the
        // notification bell ping. They previously had to scroll
        // All Bills to find a rejected one.
        targetRoles: ["biller", "developer", "accountant", "accountant_star"],
      },
    ),
  ]).catch((e) => console.warn("[rejectBillAction] cleanup failed", e));

  await refreshAccountsPaths();
  return { ok: true };
}

// ──────────────────────────────────────────────────────────────────
// Bill edits
// ──────────────────────────────────────────────────────────────────

/**
 * Edit a bill in-flight. Three legal paths:
 *   1. The original biller (or any user with submit rights) editing
 *      their own bill while it sits in `rejected`. Save flips status
 *      back to `pending_approval` and clears the rejection note.
 *   2. An approver (crosscheck / owner / can_approve_bills) editing
 *      while the bill is in `pending_approval`. In-place edit, status
 *      unchanged — approver can edit-then-approve in one sitting.
 *   3. The owner (canConfirmPayments) editing while the bill is in
 *      `approved` — i.e. correcting a typo on a bill that's already
 *      in the due-bills list. Locked the moment any non-cancelled
 *      payment row exists. Mig 042 follow-on per Daksh: "even when
 *      any entry need to be edited in due bills only owner can edit
 *      it. and if account want to edit it will need to ask for
 *      permission from owner."
 *
 * Status is preserved on approved-bill edits (still 'approved' after
 * save). Only the rejected-edit path transitions back to
 * pending_approval.
 */
export async function editBillAction(
  formData: FormData,
): Promise<
  | { ok: true }
  | { ok: false; error: string; errorCode?: "DUPLICATE_BILL" }
> {
  const { profile } = await requireAuth();
  const supabase = createAdminSupabaseClient();
  const billId = String(formData.get("bill_id") || "").trim();
  if (!billId) return { ok: false, error: "Missing bill_id." };

  const { data: bill, error: loadErr } = await supabase
    .from("bills")
    // NOTE: one single string literal, not a concatenation — Supabase
    // infers the row type from the select text, and splitting it over
    // `+` collapses every column to GenericStringError.
    .select("id, token, status, submitted_by, bill_date, vendor_bill_no, bill_vendor_id, amount_subtotal, amount_paid, amount_payable_to_vendor, partial_rejection_amount, gst_percent, cgst_percent, sgst_percent, igst_percent, tds_percent, tcs_percent")
    .eq("id", billId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!bill) return { ok: false, error: "Bill not found." };

  const isApprover = canApproveBills(profile);
  const isSubmitter = bill.submitted_by === profile.id;
  const isBillerLike = canSubmitBills(profile);
  // canConfirmPayments == owner / dev / can_approve_bills override.
  // Accountant is intentionally excluded — they can't edit a due
  // bill on their own; they have to ask the owner.
  const isOwnerLike = canConfirmPayments(profile);

  let nextStatus: "pending_approval" | undefined;
  if (bill.status === "pending_approval") {
    // Daksh (Mig 058 follow-on): widened so the accountant /
    // submitter can fix a typo while the bill is still in audit —
    // the owner shouldn't have to reject + re-edit for every
    // small correction.
    //
    // BUT: bill_date and vendor_bill_no are locked. The token
    // (T-YYYY-N) embeds the bill_date year, and the natural-key
    // UNIQUE constraint includes vendor_bill_no — both fields
    // define the bill's identity. If the accountant needs to
    // change either, they cancel + recreate so the token regenerates
    // cleanly (a new sequence number, the right year).
    if (!isApprover && !isSubmitter && !isBillerLike) {
      return {
        ok: false,
        error:
          "You don't have permission to edit this bill while it's pending approval.",
      };
    }
    const newDateRaw = String(formData.get("bill_date") || "").trim();
    const newVendorBillNoRaw = String(formData.get("vendor_bill_no") || "").trim();
    const currentDateStr = bill.bill_date ? String(bill.bill_date) : "";
    const currentVendorNo = bill.vendor_bill_no ? String(bill.vendor_bill_no) : "";
    if (newDateRaw && newDateRaw !== currentDateStr) {
      return {
        ok: false,
        error:
          "Bill date is locked while pending approval — it's part of the token (" +
          (bill.token || "T-?") +
          "). To use a different date, cancel this bill and create a new one.",
      };
    }
    if (newVendorBillNoRaw && newVendorBillNoRaw !== currentVendorNo) {
      return {
        ok: false,
        error:
          "Vendor invoice number is locked while pending approval. To change it, cancel this bill and create a new one.",
      };
    }
    nextStatus = undefined; // stays in pending_approval
  } else if (bill.status === "rejected") {
    if (!isApprover && !isSubmitter && !isBillerLike) {
      return {
        ok: false,
        error: "Only the original biller or an approver can edit a rejected bill.",
      };
    }
    nextStatus = "pending_approval";
  } else if (bill.status === "approved") {
    if (!isOwnerLike) {
      return {
        ok: false,
        error:
          "Only the owner can edit a bill once it's in the due-bills list. Ask the owner to make the correction.",
      };
    }
    nextStatus = undefined; // stays in approved
  } else {
    return {
      ok: false,
      error: `Bill is not in an editable state (status: ${bill.status}).`,
    };
  }

  // ── Bills that already have payment activity ──────────────────
  // Daksh Nov 2026. This used to be a flat refusal telling you to
  // find a developer, which is exactly what happened — corrections
  // were made by hand in SQL. The owner can now do it here, under
  // one hard rule enforced further down: the bill may go UP freely,
  // but it can never be cut below the money that has already left
  // the bank. The amount checks need the submitted fields, so they
  // sit after the reads; permission and status are decided here.
  const { count: nonCancelledPayments } = await supabase
    .from("bill_payments")
    .select("*", { count: "exact", head: true })
    .eq("bill_id", billId)
    .neq("status", "cancelled");
  const hasPaymentActivity = (nonCancelledPayments ?? 0) > 0;
  const paidSoFar = Number(bill.amount_paid) || 0;

  if (hasPaymentActivity) {
    if (!canEditPaidBill(profile)) {
      return {
        ok: false,
        error:
          "A payment has already been made against this bill — only the owner can correct it now.",
      };
    }
    if (bill.status !== "approved") {
      return {
        ok: false,
        error:
          `A bill with payment activity can only be corrected from the due list (this one is ${bill.status}).`,
      };
    }
  }

  // Read updated fields. Empty strings mean "leave unchanged"? No —
  // require the form to send the full set; partial edits are not a
  // use-case yet.
  const vendorBillNo = String(formData.get("vendor_bill_no") || "").trim();
  const billDate = String(formData.get("bill_date") || "").trim();
  const description = String(formData.get("description") || "").trim();
  const costHead = String(formData.get("cost_head") || "").trim() || null;
  // Mig 081 follow-on (Daksh) — same rounding rule on edit as on
  // insert. Keeps the "from now onward" promise: if a user edits
  // a bill and types 4374.55 in the subtotal field, we silently
  // round to 4375 instead of preserving the paise.
  const amountSubtotal = Math.round(Number(formData.get("amount_subtotal") || 0));
  const billVendorId = String(formData.get("bill_vendor_id") || "").trim();

  // Mig 062 — block CFT (only set for block-purchase bills).
  const blockCftRawEdit = String(formData.get("block_cft") || "").trim();
  const blockCftNumEdit = blockCftRawEdit === "" ? null : Number(blockCftRawEdit);
  const blockCftEdit =
    blockCftNumEdit != null && Number.isFinite(blockCftNumEdit) && blockCftNumEdit > 0
      ? blockCftNumEdit
      : null;

  // Mig 042 — tax breakdown
  const cgstPercent = Number(formData.get("cgst_percent") || 0);
  const sgstPercent = Number(formData.get("sgst_percent") || 0);
  const igstPercent = Number(formData.get("igst_percent") || 0);
  const tdsPercent = Number(formData.get("tds_percent") || 0);
  const tcsPercent = Number(formData.get("tcs_percent") || 0);
  const taxOk = (n: number) => Number.isFinite(n) && n >= 0 && n <= 100;
  const gstPercent =
    Number.isFinite(cgstPercent) && Number.isFinite(sgstPercent) && Number.isFinite(igstPercent)
      ? cgstPercent + sgstPercent + igstPercent
      : Number(formData.get("gst_percent") || 0);

  if (!billVendorId || !vendorBillNo || !billDate || !description) {
    return { ok: false, error: "All fields are required to save the edit." };
  }
  // Same date sanity-check as the submit path. Edits on rejected
  // bills typically reuse the original date (which is already valid),
  // but a biller re-keying the date during a fix could still hit the
  // 6-digit-year typo — so guard it here too.
  {
    const dateErr = validateBillDate(billDate);
    if (dateErr) return { ok: false, error: dateErr };
  }
  if (!Number.isFinite(amountSubtotal) || amountSubtotal <= 0) {
    return { ok: false, error: "Subtotal must be greater than zero." };
  }
  if (!taxOk(cgstPercent) || !taxOk(sgstPercent) || !taxOk(igstPercent)) {
    return { ok: false, error: "CGST / SGST / IGST must each be between 0 and 100." };
  }
  if (!Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 100) {
    return { ok: false, error: "Total GST (CGST + SGST + IGST) must be between 0 and 100." };
  }
  if (!taxOk(tdsPercent) || !taxOk(tcsPercent)) {
    return { ok: false, error: "TDS / TCS must each be between 0 and 100." };
  }

  // ── The floor, on a bill that is already part paid ────────────
  // What the vendor ends up owed must still cover what they have
  // already been given. The arithmetic mirrors the DB's generated
  // amount_payable_to_vendor exactly — base = subtotal minus any
  // partial rejection, GST and TDS on base, TCS on base + GST — so
  // the check and the stored value cannot disagree.
  const editReason = String(formData.get("edit_reason") || "").trim();
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const inr = (n: number) =>
    "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

  if (hasPaymentActivity) {
    if (editReason.length < 3) {
      return {
        ok: false,
        error: "Give a reason for changing a bill that has already been part paid.",
      };
    }
    // The vendor is NOT changeable here. The money already went to
    // the firm named on this bill; repointing it would silently
    // hand their payments to somebody else.
    if (billVendorId !== String(bill.bill_vendor_id ?? "")) {
      return {
        ok: false,
        error:
          "The vendor can't be changed once a payment has been made against this bill. Reverse the payment first, or raise a separate bill.",
      };
    }
    const base = amountSubtotal - (Number(bill.partial_rejection_amount) || 0);
    const gstAmt = r2((base * gstPercent) / 100);
    const tdsAmt = r2((base * tdsPercent) / 100);
    const tcsAmt = r2(((base + gstAmt) * tcsPercent) / 100);
    const newPayable = r2(base + gstAmt - tdsAmt + tcsAmt);
    if (newPayable < paidSoFar) {
      return {
        ok: false,
        error:
          `Already paid ${inr(paidSoFar)} on this bill. This change would drop the payable to ` +
          `${inr(newPayable)}, below what the vendor has been given — the bill can go up, ` +
          `but not below what has already left the bank. Reverse a payment first if that is what you mean to do.`,
      };
    }
  }

  const now = new Date().toISOString();
  const updatePayload: Record<string, unknown> = {
    bill_vendor_id: billVendorId,
    vendor_bill_no: vendorBillNo,
    bill_date: billDate,
    description,
    cost_head: costHead,
    amount_subtotal: amountSubtotal,
    gst_percent: gstPercent,
    cgst_percent: cgstPercent,
    sgst_percent: sgstPercent,
    igst_percent: igstPercent,
    tds_percent: tdsPercent,
    tcs_percent: tcsPercent,
    block_cft: blockCftEdit,
    updated_at: now,
  };
  if (nextStatus) {
    updatePayload.status = nextStatus;
    updatePayload.rejection_note = null;
    updatePayload.rejected_by = null;
    updatePayload.rejected_at = null;
  }

  const { error: updErr } = await supabase
    .from("bills")
    .update(updatePayload)
    .eq("id", billId)
    .eq("status", bill.status);
  if (updErr) {
    if (updErr.code === PG_UNIQUE_VIOLATION) {
      return {
        ok: false,
        errorCode: "DUPLICATE_BILL",
        error: "Duplicate bill — already exists for this vendor in the same financial year.",
      };
    }
    return { ok: false, error: updErr.message };
  }

  // Measured, not computed. The floor above was checked before the
  // write; a payment confirmed in that gap could still have put the
  // bill underwater. Re-read what the database actually stored and,
  // if it went negative, put the money fields back exactly as they
  // were rather than leave a vendor retrospectively overpaid.
  if (hasPaymentActivity) {
    const { data: after } = await supabase
      .from("bills")
      .select("amount_outstanding, amount_paid")
      .eq("id", billId)
      .maybeSingle();
    if (after && Number(after.amount_outstanding) < 0) {
      await supabase
        .from("bills")
        .update({
          amount_subtotal: bill.amount_subtotal,
          gst_percent: bill.gst_percent,
          cgst_percent: bill.cgst_percent,
          sgst_percent: bill.sgst_percent,
          igst_percent: bill.igst_percent,
          tds_percent: bill.tds_percent,
          tcs_percent: bill.tcs_percent,
          updated_at: new Date().toISOString(),
        })
        .eq("id", billId);
      return {
        ok: false,
        error:
          `A payment landed while you were editing — ${inr(Number(after.amount_paid) || 0)} is now paid on ` +
          `this bill, which the new amount would not cover. The amounts have been put back as they were; ` +
          `reopen the bill and try again.`,
      };
    }
  }

  void Promise.all([
    logAudit(
      profile.id,
      hasPaymentActivity ? "bill_edited_after_payment" : "bill_edited",
      "bill",
      billId,
      {
        token: bill.token,
        from_status: bill.status,
        to_status: nextStatus ?? bill.status,
        ...(hasPaymentActivity
          ? {
              reason: editReason,
              paid_so_far: paidSoFar,
              subtotal_from: Number(bill.amount_subtotal) || 0,
              subtotal_to: amountSubtotal,
              payable_from: Number(bill.amount_payable_to_vendor) || 0,
            }
          : {}),
      },
    ),
    nextStatus === "pending_approval"
      ? notify(
          "bill_resubmitted",
          `Bill ${bill.token} resubmitted for approval`,
          {
            message: "Biller has applied edits.",
            entityType: "bill",
            entityId: billId,
            actorId: profile.id,
            targetRoles: ["owner", "developer"],
          },
        )
      : Promise.resolve(),
  ]).catch((e) => console.warn("[editBillAction] cleanup failed", e));

  await refreshAccountsPaths();
  return { ok: true };
}

export async function cancelBillAction(formData: FormData): Promise<ActionResult> {
  const { profile } = await requireAuth();
  // Daksh (Mig 058 follow-on): widened so accountants / billers
  // can cancel their own pending/rejected bills. Use case: typo'd
  // the bill date → token has wrong year. Cancel + recreate is
  // the documented workaround for date/vendor_bill_no changes.
  // Owner / dev keep full reach (any status not already paid).
  const isPrivileged =
    profile.role === "developer" || profile.role === "owner";
  if (!isPrivileged && !canSubmitBills(profile)) {
    return { ok: false, error: "You don't have permission to cancel bills." };
  }
  const supabase = createAdminSupabaseClient();
  const billId = String(formData.get("bill_id") || "").trim();
  if (!billId) return { ok: false, error: "Missing bill_id." };

  const { data: bill } = await supabase
    .from("bills")
    .select("id, token, status")
    .eq("id", billId)
    .maybeSingle();
  if (!bill) return { ok: false, error: "Bill not found." };
  // Paid bills are always off-limits — money moved, cancel is a
  // book-keeping problem that needs a real correction, not a status
  // flip. Owner / dev should reverse the payment first.
  if (bill.status === "fully_paid") {
    return {
      ok: false,
      error:
        "This bill is fully paid — cancel is blocked. " +
        "If the payment was wrong, reverse it from Payment History first, " +
        "then the bill can be cancelled.",
    };
  }
  // Daksh May 2026 — owner / developer can now cancel APPROVED bills
  // (the due-bills queue). Use case: a wrong bill landed in the queue
  // — wrong vendor / wrong amount / wrong token year — and editing
  // doesn't regenerate the token. They cancel and the accountant
  // submits a fresh row with correct details. Non-paid bills only;
  // the payment-row check below blocks cancel when a payment is
  // in flight.
  if (bill.status === "approved" && !isPrivileged) {
    return {
      ok: false,
      error:
        "Only the owner or a developer can cancel a bill once it's in the due-bills queue. " +
        "Ask them to do it from the bill detail page.",
    };
  }
  // Non-privileged users can only cancel pending / rejected bills.
  // Privileged users (owner / dev) also reach approved bills above.
  if (
    !isPrivileged &&
    bill.status !== "pending_approval" &&
    bill.status !== "rejected"
  ) {
    return {
      ok: false,
      error: `Bills in '${bill.status}' state can only be cancelled by an owner or developer.`,
    };
  }

  const { count } = await supabase
    .from("bill_payments")
    .select("*", { count: "exact", head: true })
    .eq("bill_id", billId)
    .neq("status", "cancelled");
  if ((count ?? 0) > 0) {
    return { ok: false, error: "Cannot cancel a bill with active payment rows." };
  }

  const now = new Date().toISOString();
  const { error: updErr } = await supabase
    .from("bills")
    .update({
      status: "cancelled",
      cancelled_by: profile.id,
      cancelled_at: now,
      updated_at: now,
    })
    .eq("id", billId);
  if (updErr) return { ok: false, error: updErr.message };

  void logAudit(profile.id, "bill_cancelled", "bill", billId, { token: bill.token });
  await refreshAccountsPaths();
  return { ok: true };
}

// ──────────────────────────────────────────────────────────────────
// Partial rejection (debit-note math) — migration 045
// ──────────────────────────────────────────────────────────────────
// Use case: vendor invoiced ₹100k of material, only ₹60k is good.
// We mark a ₹40k partial rejection on the bill. The generated
// amount_payable_to_vendor + amount_outstanding columns recompute
// off the surviving ₹60k subtotal (factoring GST + TDS + TCS).
//
// Per Daksh: no new approval gate — the crosscheck role verifies
// rejections via the existing bill audit trail. Notification fans
// out to owner + crosscheck so Mafat sees it in his queue.

export async function markPartialRejectionAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canManageAccounts(profile)) {
    return {
      ok: false,
      error: "Only the owner / accountant / developer can mark a partial rejection.",
    };
  }
  const supabase = createAdminSupabaseClient();

  const billId = String(formData.get("bill_id") || "").trim();
  const amtRaw = String(formData.get("partial_rejection_amount") || "").trim();
  const note = String(formData.get("partial_rejection_note") || "").trim();
  const amount = Number(amtRaw);

  if (!billId) return { ok: false, error: "Missing bill_id." };
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "Rejection amount must be greater than zero." };
  }
  if (!note || note.length < 3) {
    return {
      ok: false,
      error: "Please add a short note explaining why this material was rejected.",
    };
  }

  // Race-guard: bill must be 'approved' AND have no 'paid' payments.
  // (We allow 'pending_approval' too — if the rejection is known
  // before the bill is approved, the approver should be able to see
  // the adjusted payable while reviewing.)
  const { data: bill } = await supabase
    .from("bills")
    .select("id, token, status, amount_subtotal, partial_rejection_amount")
    .eq("id", billId)
    .maybeSingle();
  if (!bill) return { ok: false, error: "Bill not found." };
  if (!["approved", "pending_approval"].includes(bill.status)) {
    return {
      ok: false,
      error: `Cannot mark rejection on a ${bill.status} bill. Only approved or pending bills.`,
    };
  }
  if (amount > Number(bill.amount_subtotal)) {
    return {
      ok: false,
      error: `Rejection (₹${amount.toLocaleString("en-IN")}) cannot exceed the bill subtotal (₹${Number(
        bill.amount_subtotal,
      ).toLocaleString("en-IN")}).`,
    };
  }

  // Lock: once any payment has hit 'paid', the rejection is frozen.
  const { count: paidCount } = await supabase
    .from("bill_payments")
    .select("*", { count: "exact", head: true })
    .eq("bill_id", billId)
    .eq("status", "paid");
  if ((paidCount ?? 0) > 0) {
    return {
      ok: false,
      error: "Cannot change rejection — a payment has already been marked paid.",
    };
  }

  const now = new Date().toISOString();
  const { error: updErr } = await supabase
    .from("bills")
    .update({
      partial_rejection_amount: amount,
      partial_rejection_note: note,
      partial_rejection_at: now,
      partial_rejection_by: profile.id,
      updated_at: now,
    })
    .eq("id", billId);
  if (updErr) return { ok: false, error: updErr.message };

  const wasUpdate = Number(bill.partial_rejection_amount ?? 0) > 0;
  void logAudit(
    profile.id,
    wasUpdate ? "bill_partial_rejection_updated" : "bill_partial_rejection_marked",
    "bill",
    billId,
    {
      token: bill.token,
      amount_rejected: amount,
      previous_amount: Number(bill.partial_rejection_amount ?? 0),
      note,
    },
  );
  void notify(
    "bill_partial_rejection",
    `Partial rejection on ${bill.token}`,
    {
      message: `₹${amount.toLocaleString("en-IN")} marked as rejected. ${note}`,
      entityType: "bill",
      entityId: billId,
      actorId: profile.id,
      // Crosscheck + owner see it. Accountant doesn't need a notif —
      // they're typically the one marking it.
      targetRoles: ["crosscheck", "owner", "developer"],
    },
  );
  await refreshAccountsPaths();
  return { ok: true };
}

export async function clearPartialRejectionAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canManageAccounts(profile)) {
    return {
      ok: false,
      error: "Only the owner / accountant / developer can clear a partial rejection.",
    };
  }
  const supabase = createAdminSupabaseClient();

  const billId = String(formData.get("bill_id") || "").trim();
  if (!billId) return { ok: false, error: "Missing bill_id." };

  const { data: bill } = await supabase
    .from("bills")
    .select("id, token, partial_rejection_amount")
    .eq("id", billId)
    .maybeSingle();
  if (!bill) return { ok: false, error: "Bill not found." };
  if (Number(bill.partial_rejection_amount ?? 0) === 0) {
    return { ok: false, error: "Nothing to clear — bill has no partial rejection." };
  }

  // Same paid-lock check as the marking action — once cash has
  // moved, the rejection event is frozen.
  const { count: paidCount } = await supabase
    .from("bill_payments")
    .select("*", { count: "exact", head: true })
    .eq("bill_id", billId)
    .eq("status", "paid");
  if ((paidCount ?? 0) > 0) {
    return {
      ok: false,
      error: "Cannot clear rejection — a payment has already been marked paid.",
    };
  }

  const previousAmount = Number(bill.partial_rejection_amount);
  const now = new Date().toISOString();
  const { error: updErr } = await supabase
    .from("bills")
    .update({
      partial_rejection_amount: 0,
      partial_rejection_note: null,
      partial_rejection_at: null,
      partial_rejection_by: null,
      updated_at: now,
    })
    .eq("id", billId);
  if (updErr) return { ok: false, error: updErr.message };

  void logAudit(
    profile.id,
    "bill_partial_rejection_cleared",
    "bill",
    billId,
    { token: bill.token, previous_amount: previousAmount },
  );
  void notify(
    "bill_partial_rejection_cleared",
    `Partial rejection cleared on ${bill.token}`,
    {
      message: `Previous rejection of ₹${previousAmount.toLocaleString("en-IN")} cleared.`,
      entityType: "bill",
      entityId: billId,
      actorId: profile.id,
      targetRoles: ["crosscheck", "owner", "developer"],
    },
  );
  await refreshAccountsPaths();
  return { ok: true };
}

// ──────────────────────────────────────────────────────────────────
// Bill hold-amount (mig 072, Daksh May 2026)
// ──────────────────────────────────────────────────────────────────
//
// Owner withholds a slice of an approved bill's payable amount.
// Accountant can then only propose the un-held portion. Hold is
// idempotent — re-holding overwrites (audit log keeps history).
// ──────────────────────────────────────────────────────────────────

export async function holdBillAmountAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canHoldBill(profile)) {
    return { ok: false, error: "Only owner / developer can hold a bill." };
  }
  const supabase = createAdminSupabaseClient();

  const billId = String(formData.get("bill_id") ?? "").trim();
  const amountRaw = String(formData.get("amount") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim() || null;
  if (!billId) return { ok: false, error: "Missing bill id." };
  const amount = Number(amountRaw);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "Hold amount must be a positive number." };
  }

  // Load the current state — outstanding is our cap (we can't hold
  // more than what's still owed), and we need amount_total for the
  // schema-level check the trigger enforces too.
  const { data: bill, error: loadErr } = await supabase
    .from("bills")
    .select(
      "id, token, status, amount_total, amount_paid, amount_outstanding, held_amount, cancelled_at",
    )
    .eq("id", billId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!bill) return { ok: false, error: "Bill not found." };
  const b = bill as {
    id: string;
    token: string;
    status: string;
    amount_total: number | string;
    amount_paid: number | string;
    amount_outstanding: number | string;
    held_amount: number | string;
    cancelled_at: string | null;
  };
  if (b.cancelled_at) {
    return { ok: false, error: "Cannot hold a cancelled bill." };
  }
  if (b.status !== "approved" && b.status !== "pending_approval") {
    return {
      ok: false,
      error: `Hold only applies to approved or pending bills (this one is ${b.status}).`,
    };
  }
  const outstanding = Number(b.amount_outstanding ?? 0);
  if (amount > outstanding + 0.005) {
    return {
      ok: false,
      error: `Hold (₹${amount.toLocaleString("en-IN")}) cannot exceed outstanding (₹${outstanding.toLocaleString("en-IN")}).`,
    };
  }

  const now = new Date().toISOString();
  const previousHeld = Number(b.held_amount ?? 0);
  const { error: updErr } = await supabase
    .from("bills")
    .update({
      held_amount: amount,
      held_reason: reason,
      held_at: now,
      held_by: profile.id,
    })
    .eq("id", billId);
  if (updErr) return { ok: false, error: updErr.message };

  await logAudit(profile.id, "bill_held", "bill", billId, {
    token: b.token,
    previous_held: previousHeld,
    new_held: amount,
    reason,
  });
  await refreshAccountsPaths();
  return { ok: true };
}

export async function releaseBillHoldAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canHoldBill(profile)) {
    return { ok: false, error: "Only owner / developer can release a hold." };
  }
  const supabase = createAdminSupabaseClient();

  const billId = String(formData.get("bill_id") ?? "").trim();
  const releaseNote = String(formData.get("release_note") ?? "").trim() || null;
  if (!billId) return { ok: false, error: "Missing bill id." };

  const { data: bill, error: loadErr } = await supabase
    .from("bills")
    .select("id, token, held_amount, held_reason")
    .eq("id", billId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!bill) return { ok: false, error: "Bill not found." };
  const b = bill as {
    id: string;
    token: string;
    held_amount: number | string;
    held_reason: string | null;
  };
  if (Number(b.held_amount ?? 0) <= 0) {
    return { ok: false, error: "Bill has no active hold to release." };
  }

  const { error: updErr } = await supabase
    .from("bills")
    .update({
      held_amount: 0,
      held_reason: null,
      held_at: null,
      held_by: null,
    })
    .eq("id", billId);
  if (updErr) return { ok: false, error: updErr.message };

  await logAudit(profile.id, "bill_hold_released", "bill", billId, {
    token: b.token,
    released_amount: Number(b.held_amount ?? 0),
    previous_reason: b.held_reason,
    release_note: releaseNote,
  });
  await refreshAccountsPaths();
  return { ok: true };
}

// Form-action wrappers so the buttons can <form action={...}> without
// the client-component overhead. Mirrors approveBillFormAction etc.
export async function holdBillAmountFormAction(formData: FormData) {
  const res = await holdBillAmountAction(formData);
  if (!res.ok) {
    const billId = String(formData.get("bill_id") ?? "");
    redirect(`/accounts/bills/${billId}?error=${encodeURIComponent(res.error)}`);
  }
  const billId = String(formData.get("bill_id") ?? "");
  redirect(`/accounts/bills/${billId}?toast=Hold+applied`);
}

export async function releaseBillHoldFormAction(formData: FormData) {
  const res = await releaseBillHoldAction(formData);
  if (!res.ok) {
    const billId = String(formData.get("bill_id") ?? "");
    redirect(`/accounts/bills/${billId}?error=${encodeURIComponent(res.error)}`);
  }
  const billId = String(formData.get("bill_id") ?? "");
  redirect(`/accounts/bills/${billId}?toast=Hold+released`);
}

// ──────────────────────────────────────────────────────────────────
// Payment proposal / confirmation / execution
// ──────────────────────────────────────────────────────────────────

export async function proposePaymentsAction(formData: FormData): Promise<
  | { ok: true; batchId: string; rowsCreated: number; skipped: string[] }
  | { ok: false; error: string }
> {
  const { profile } = await requireAuth();
  if (!canManageAccounts(profile)) {
    return { ok: false, error: "You do not have permission to propose payments." };
  }
  const supabase = createAdminSupabaseClient();

  let billIds: string[];
  let proposedAmounts: Record<string, number>;
  try {
    billIds = JSON.parse(String(formData.get("bill_ids") || "[]")) as string[];
    proposedAmounts = JSON.parse(
      String(formData.get("proposed_amounts") || "{}"),
    ) as Record<string, number>;
  } catch {
    return { ok: false, error: "Bad payload — expected JSON bill_ids + proposed_amounts." };
  }
  if (!Array.isArray(billIds) || billIds.length === 0) {
    return { ok: false, error: "Pick at least one bill to propose." };
  }

  // Pull each bill's current state + check no open payment row already.
  // Mig 072 — also pull held_amount so we can clamp the proposable
  // amount to (outstanding - held) and refuse proposals on bills
  // where the entire outstanding is held.
  const { data: bills, error: loadErr } = await supabase
    .from("bills")
    .select("id, token, status, amount_outstanding, held_amount")
    .in("id", billIds);
  if (loadErr) return { ok: false, error: loadErr.message };

  // Daksh May 2026 — was `["proposed", "confirmed"]`, missed
  // bank_rejected (mig 052). Also dropped the `.in("bill_id",
  // billIds)` filter — billIds with hundreds of UUIDs makes the
  // URL exceed PostgREST/Kong's ~8 KB limit, causing the query to
  // fail silently. We just fetch every in-flight bill_id (typically
  // <100 across the whole org) and check membership in-memory.
  // See accounts/page.tsx for the longer write-up — same fix.
  const { data: openPayments, error: openErr } = await supabase
    .from("bill_payments")
    .select("bill_id")
    .in("status", ["proposed", "confirmed", "bank_rejected"]);
  if (openErr) {
    return { ok: false, error: `In-flight check failed: ${openErr.message}` };
  }
  const billsWithOpen = new Set((openPayments ?? []).map((r) => r.bill_id as string));

  const batchId = randomUUID();
  const now = new Date().toISOString();
  const rowsToInsert: Array<Record<string, unknown>> = [];
  const skipped: string[] = [];

  for (const b of bills ?? []) {
    const billId = b.id as string;
    const token = b.token as string;
    const outstanding = Number(b.amount_outstanding ?? 0);
    // Mig 072 — proposable = outstanding minus the owner-held slice.
    // A bill with held >= outstanding is paused entirely until owner
    // releases (or reduces) the hold.
    const held = Number(b.held_amount ?? 0);
    const proposable = Math.max(0, outstanding - held);
    if (b.status !== "approved") {
      skipped.push(`${token} (not approved)`);
      continue;
    }
    if (outstanding <= 0) {
      skipped.push(`${token} (no outstanding)`);
      continue;
    }
    if (proposable <= 0) {
      skipped.push(`${token} (fully held by owner — release hold first)`);
      continue;
    }
    if (billsWithOpen.has(billId)) {
      skipped.push(`${token} (already has open payment)`);
      continue;
    }
    const requested = proposedAmounts[billId];
    // Clamp to the post-hold proposable ceiling, not raw outstanding,
    // so the accountant can never propose money that's been held.
    let amount =
      Number.isFinite(requested) && requested > 0
        ? Math.min(Number(requested), proposable)
        : proposable;
    // Ghost-paise guard (Daksh, Jun 2026). The accountant proposes in
    // whole rupees, but `proposable` can carry paise from tax. If the
    // requested amount is short of the proposable ceiling by under ₹1,
    // settle the full proposable so no sub-rupee residual is left to
    // keep the bill stuck in Due Bills. (Mirror of the client guard in
    // dashboard-client.tsx handlePropose.)
    if (proposable - amount > 0 && proposable - amount < 1) {
      amount = proposable;
    }
    rowsToInsert.push({
      bill_id: billId,
      status: "proposed",
      proposed_amount: amount,
      proposed_by: profile.id,
      proposed_at: now,
      proposal_batch_id: batchId,
    });
  }

  if (rowsToInsert.length === 0) {
    return {
      ok: false,
      error:
        skipped.length > 0
          ? `Nothing to propose — ${skipped.join("; ")}.`
          : "No bills matched the proposal criteria.",
    };
  }

  const { error: insErr } = await supabase.from("bill_payments").insert(rowsToInsert);
  if (insErr) return { ok: false, error: insErr.message };

  void Promise.all([
    logAudit(profile.id, "payments_proposed", "bill_payments_batch", batchId, {
      rows_created: rowsToInsert.length,
      bill_ids: rowsToInsert.map((r) => r.bill_id),
      skipped,
    }),
    notify(
      "payments_proposed",
      `${rowsToInsert.length} bill(s) proposed for payment`,
      {
        message: "Awaiting owner confirmation on the Pay Today screen.",
        entityType: "bill_payments_batch",
        entityId: batchId,
        actorId: profile.id,
        targetRoles: ["owner", "developer"],
      },
    ),
  ]).catch((e) => console.warn("[proposePaymentsAction] cleanup failed", e));

  await refreshAccountsPaths();
  return { ok: true, batchId, rowsCreated: rowsToInsert.length, skipped };
}

export async function confirmPaymentsAction(formData: FormData): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canConfirmPayments(profile)) {
    return { ok: false, error: "You do not have permission to confirm payments." };
  }
  const supabase = createAdminSupabaseClient();

  const batchId = String(formData.get("batch_id") || "").trim();
  if (!batchId) return { ok: false, error: "Missing batch_id." };

  let confirmedIds: string[];
  try {
    confirmedIds = JSON.parse(String(formData.get("confirmed_payment_ids") || "[]")) as string[];
  } catch {
    return { ok: false, error: "Bad payload — expected JSON confirmed_payment_ids." };
  }

  const { data: batchRows, error: loadErr } = await supabase
    .from("bill_payments")
    .select("id, status, bill_id")
    .eq("proposal_batch_id", batchId)
    .eq("status", "proposed");
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!batchRows || batchRows.length === 0) {
    return { ok: false, error: "No proposed rows found for this batch." };
  }

  const now = new Date().toISOString();
  const confirmSet = new Set(confirmedIds);
  const toConfirm = batchRows.filter((r) => confirmSet.has(r.id as string));
  const toCancel = batchRows.filter((r) => !confirmSet.has(r.id as string));

  if (toConfirm.length > 0) {
    const { error } = await supabase
      .from("bill_payments")
      .update({
        status: "confirmed",
        confirmed_by: profile.id,
        confirmed_at: now,
        updated_at: now,
      })
      .in(
        "id",
        toConfirm.map((r) => r.id as string),
      )
      .eq("status", "proposed");
    if (error) return { ok: false, error: error.message };
  }

  if (toCancel.length > 0) {
    await supabase
      .from("bill_payments")
      .update({
        status: "cancelled",
        cancelled_by: profile.id,
        cancelled_at: now,
        cancel_reason: "owner_unticked",
        updated_at: now,
      })
      .in(
        "id",
        toCancel.map((r) => r.id as string),
      )
      .eq("status", "proposed");
  }

  void Promise.all([
    logAudit(profile.id, "payments_confirmed", "bill_payments_batch", batchId, {
      confirmed_ids: toConfirm.map((r) => r.id),
      cancelled_ids: toCancel.map((r) => r.id),
    }),
    notify(
      "payments_confirmed",
      `Owner confirmed ${toConfirm.length} payment(s)`,
      {
        message:
          toCancel.length > 0
            ? `${toCancel.length} proposal(s) un-ticked. Process the confirmed list.`
            : "Process the confirmed list.",
        entityType: "bill_payments_batch",
        entityId: batchId,
        actorId: profile.id,
        targetRoles: ["accountant", "developer"],
      },
    ),
  ]).catch((e) => console.warn("[confirmPaymentsAction] cleanup failed", e));

  await refreshAccountsPaths();
  return { ok: true };
}

export async function markPaymentPaidAction(formData: FormData): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canMarkPaid(profile)) {
    return { ok: false, error: "Only the accountant or a developer can mark a payment paid." };
  }
  const supabase = createAdminSupabaseClient();

  const paymentId = String(formData.get("payment_id") || "").trim();
  // Mig 042 follow-on (Daksh): paid_amount is no longer trusted from
  // the form. We re-read proposed_amount from the DB row below and
  // use that as the actual paid_amount. The form field is kept so
  // legacy clients don't error, but its value is intentionally
  // ignored — defense in depth against a hand-crafted POST that
  // tries to bypass the locked Mark Paid input.
  const _formPaidAmountIgnored = formData.get("paid_amount");
  void _formPaidAmountIgnored;
  const methodRaw = String(formData.get("payment_method") || "").trim();
  const referenceTrimmed = String(formData.get("payment_reference") || "").trim();
  const reference = referenceTrimmed || null;
  const note = String(formData.get("payment_note") || "").trim() || null;

  if (!paymentId) return { ok: false, error: "Missing payment_id." };
  const validMethods = new Set([
    "cash",
    "cheque",
    "neft",
    "rtgs",
    "upi",
    "imps",
    "card",
    "other",
  ]);
  if (!validMethods.has(methodRaw)) {
    return { ok: false, error: "Pick a valid payment method." };
  }
  // Mig 042 — per Daksh: UTR / reference is mandatory for every
  // non-cash payment method. Cash legitimately has no reference, so
  // it's the one exception. The voucher won't print without a
  // reference, so enforce at the action level too.
  if (methodRaw !== "cash" && !referenceTrimmed) {
    const methodLabel = methodRaw.toUpperCase();
    return {
      ok: false,
      error: `${methodLabel} requires a reference (UTR / cheque no / UPI txn id). Cash is the only method that can leave the field blank.`,
    };
  }

  const { data: payment, error: loadErr } = await supabase
    .from("bill_payments")
    .select("id, status, bill_id, proposed_amount, hdfc_csv_downloaded_at")
    .eq("id", paymentId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!payment) return { ok: false, error: "Payment row not found." };
  // Mig 052 — Mark Paid is also the manual-rescue path for
  // bank_rejected rows. The vendor was paid by cash / RTGS done
  // outside HDFC bulk after the file bounced, and the accountant
  // wants to close the loop without re-proposing. Same paid_amount
  // (= proposed_amount), same audit trail.
  if (payment.status !== "confirmed" && payment.status !== "bank_rejected") {
    return {
      ok: false,
      error: `Payment is not in a markable state (current: ${payment.status}). Only confirmed or bank-rejected payments can be marked paid.`,
    };
  }

  // Mig 042 follow-on — paid_amount equals proposed_amount, period.
  // Owner confirmed an amount; that's what gets paid. To pay any
  // different value, the only legal path is:
  //   1. Owner sends the proposal back to due (cancelPaymentAction).
  //   2. Accountant proposes again with the corrected amount.
  //   3. Owner re-confirms.
  //   4. Accountant marks paid (and lands back here with the new
  //      proposed_amount).
  const paidAmount = Number(payment.proposed_amount);
  if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
    return {
      ok: false,
      error: "Proposed amount is invalid — refresh and ask the owner to re-confirm.",
    };
  }

  // Sanity check kept for safety: paid_amount cannot exceed the
  // bill's current outstanding. With the lock above, this should
  // only trip if another payment marked the bill fully-paid first.
  const { data: billRow } = await supabase
    .from("bills")
    .select("amount_outstanding, token")
    .eq("id", payment.bill_id as string)
    .maybeSingle();
  const outstanding = Number(billRow?.amount_outstanding ?? 0);
  if (paidAmount > outstanding) {
    return {
      ok: false,
      error: `Proposal ₹${paidAmount.toLocaleString("en-IN")} exceeds the bill's current outstanding ₹${outstanding.toLocaleString("en-IN")}. Another payment may have already settled this bill — refresh.`,
    };
  }

  const now = new Date().toISOString();
  // Daksh (June 2026) — the official payment date is the day the HDFC
  // bulk file was generated (= the day money actually moved), NOT the
  // day the accountant clicks Mark Paid. They mark done a day later on
  // purpose (buffer to confirm which of a 10-vendor batch cleared), so
  // paid_at must anchor to hdfc_csv_downloaded_at. Cash / manual rescue
  // payments have no bank file → fall back to now. The "marked done"
  // moment is still preserved in updated_at + the payment_paid audit row.
  const paidAt =
    (payment as { hdfc_csv_downloaded_at?: string | null }).hdfc_csv_downloaded_at ?? now;
  const { error: updErr } = await supabase
    .from("bill_payments")
    .update({
      status: "paid",
      paid_amount: paidAmount,
      payment_method: methodRaw,
      payment_reference: reference,
      payment_note: note,
      paid_by: profile.id,
      paid_at: paidAt,
      updated_at: now,
    })
    .eq("id", paymentId)
    .eq("status", "confirmed");
  if (updErr) return { ok: false, error: updErr.message };

  // Mig 053 follow-on (Daksh, May 2026): the original `void
  // Promise.all([...])` fire-and-forget pattern silently killed the
  // email + audit on Vercel — serverless functions terminate the
  // request handler as soon as `return` fires, and any unawaited
  // promise dies with it. Now we AWAIT the cleanup work so logs +
  // emails actually run to completion. Adds ~300–800ms to Mark Paid
  // (PDF gen + Resend HTTP) but guarantees the audit row + the
  // vendor email both happen, and any failure is observable.
  try {
    await Promise.all([
      logAudit(profile.id, "payment_paid", "bill_payment", paymentId, {
        bill_id: payment.bill_id,
        paid_amount: paidAmount,
        method: methodRaw,
        reference,
        token: billRow?.token ?? null,
      }),
      notify(
        "payment_paid",
        `Payment recorded — ₹${paidAmount.toLocaleString("en-IN")}`,
        {
          message: billRow?.token
            ? `Against bill ${billRow.token}. Method: ${methodRaw.toUpperCase()}.`
            : `Method: ${methodRaw.toUpperCase()}.`,
          entityType: "bill_payment",
          entityId: paymentId,
          actorId: profile.id,
          targetRoles: ["owner", "developer"],
        },
      ),
      sendVendorPaymentEmail(paymentId, payment.bill_id as string, profile.id),
      sendVendorPaymentWhatsApp(paymentId, payment.bill_id as string, profile.id),
    ]);
  } catch (e) {
    // Cleanup failures must NOT bubble up — the payment is already
    // marked paid in the DB. Log + move on. The audit + email helpers
    // both internally catch their own errors; this catch is a final
    // safety net for the Promise.all wrapper itself.
    console.warn("[markPaymentPaidAction] cleanup failed", e);
  }

  await refreshAccountsPaths();
  return { ok: true };
}

// ──────────────────────────────────────────────────────────────────
// Vendor payment email — sends after successful Mark Paid
// ──────────────────────────────────────────────────────────────────
// Fetches bill + vendor + payment, builds the HTML body + PDF
// attachment, calls Resend. Logs to audit_logs whether the email
// went through or was skipped. NEVER throws — outer caller is
// fire-and-forget.

async function sendVendorPaymentEmail(
  paymentId: string,
  billId: string,
  actorId: string,
): Promise<void> {
  try {
    // Mig 053 follow-on (Daksh, May 2026): beacon entry log so we can
    // SEE the function ran at all, even if everything else inside
    // silently dies. Plus all the audit logAudits below switched from
    // `void` (fire-and-forget) to `await` — on Vercel serverless the
    // `void` pattern silently dropped the audit rows the moment the
    // outer Promise.all resolved, leaving us blind to why no email
    // was firing. Now every code path records WHY.
    await logAudit(
      actorId,
      "vendor_payment_email_attempt",
      "bill_payment",
      paymentId,
      {
        bill_id: billId,
        has_resend_key: Boolean(process.env.RESEND_API_KEY),
        has_email_from: Boolean(process.env.EMAIL_FROM),
      },
    );

    // Early-return when the email provider isn't configured. Saves
    // ~100ms of pointless PDF generation per Mark Paid. The audit
    // entry still gets written so you can see how many emails
    // would have gone out once the API key lands.
    if (!process.env.RESEND_API_KEY) {
      await logAudit(
        actorId,
        "vendor_payment_email_skipped",
        "bill_payment",
        paymentId,
        { reason: "RESEND_API_KEY not configured" },
      );
      return;
    }

    const admin = createAdminSupabaseClient();
    const [{ data: paymentRow }, { data: billRow }, { data: actorRow }] = await Promise.all([
      admin
        .from("bill_payments")
        .select("paid_amount, payment_method, payment_reference, payment_note, paid_at, paid_by")
        .eq("id", paymentId)
        .maybeSingle(),
      admin
        .from("bills")
        .select(
          "token, vendor_bill_no, bill_date, description, cost_head, " +
            "bill_vendors(id, name, email, address, gstin, pan, bank_account, ifsc)",
        )
        .eq("id", billId)
        .maybeSingle(),
      admin
        .from("profiles")
        .select("full_name")
        .eq("id", actorId)
        .maybeSingle(),
    ]);

    if (!paymentRow || !billRow) {
      console.warn("[sendVendorPaymentEmail] missing rows", { paymentId, billId });
      return;
    }

    type VendorEmbed = {
      id: string;
      name: string;
      email: string | null;
      address: string | null;
      gstin: string | null;
      pan: string | null;
      bank_account: string | null;
      ifsc: string | null;
    };
    const billRowAny = billRow as unknown as {
      token: string;
      vendor_bill_no: string;
      bill_date: string;
      description: string;
      cost_head: string | null;
      bill_vendors: VendorEmbed | VendorEmbed[] | null;
    };
    const vendor = Array.isArray(billRowAny.bill_vendors)
      ? billRowAny.bill_vendors[0]
      : billRowAny.bill_vendors;

    if (!vendor || !vendor.email) {
      // Vendor has no email — nothing to send. Quiet skip.
      await logAudit(actorId, "vendor_payment_email_skipped", "bill_payment", paymentId, {
        reason: vendor ? "vendor has no email on record" : "vendor row missing",
      });
      return;
    }

    const { sendEmail, buildVoucherEmailHtml, buildVoucherEmailText } =
      await import("@/lib/email");
    const { buildVoucherPdf } = await import("@/lib/voucher-pdf");
    const { numberToIndianWords } = await import(
      "@/lib/number-to-words"
    );

    const paidAmount = Number(
      (paymentRow as { paid_amount?: number | null }).paid_amount ?? 0,
    );
    const amountInWords = numberToIndianWords(paidAmount);

    // Company info — kept in sync with the on-screen voucher
    // (src/app/(app)/accounts/payments/[id]/voucher/voucher-view.tsx).
    // If MTCPL's registered office moves, update BOTH places.
    const company = {
      name: "MATESHWARI TEMPLE CONSTRUCTION PVT LTD",
      addressLines: [
        "Opposite Ajari Fatak",
        "Pindwara, Sirohi",
        "Rajasthan",
      ],
    };

    const actorName =
      (actorRow as { full_name?: string | null } | null)?.full_name ?? null;

    // ── Build the PDF attachment ─────────────────────────────────
    const pdfBytes = await buildVoucherPdf({
      company,
      vendor: {
        name: vendor.name,
        address: vendor.address,
        gstin: vendor.gstin,
        pan: vendor.pan,
        bankAccount: vendor.bank_account,
        ifsc: vendor.ifsc,
      },
      bill: {
        token: billRowAny.token,
        vendorBillNo: billRowAny.vendor_bill_no,
        billDate: billRowAny.bill_date,
        description: billRowAny.description,
        costHead: billRowAny.cost_head,
      },
      payment: {
        paymentId,
        paidAmount,
        paymentMethod:
          (paymentRow as { payment_method?: string | null }).payment_method ?? null,
        paymentReference:
          (paymentRow as { payment_reference?: string | null }).payment_reference ?? null,
        paymentNote:
          (paymentRow as { payment_note?: string | null }).payment_note ?? null,
        paidAt:
          (paymentRow as { paid_at?: string | null }).paid_at ?? null,
        paidByName: actorName,
      },
      amountInWords,
    });
    const pdfBase64 = Buffer.from(pdfBytes).toString("base64");

    // Daksh — the previous remote-URL approach (NEXT_PUBLIC_APP_URL +
    // /logo-dark.png) didn't render in mobile Gmail; the email
    // showed a broken-image placeholder. Switched to CID inline:
    // read the logo bytes from public/ here, attach as inline
    // content with content_id "mtcpl-logo", reference in the HTML
    // as <img src="cid:mtcpl-logo">. Works in every email client.
    let logoBase64: string | null = null;
    try {
      const { readFile } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const bytes = await readFile(join(process.cwd(), "public", "logo-dark.png"));
      logoBase64 = Buffer.from(bytes).toString("base64");
    } catch (e) {
      console.warn("[vendor-email] logo not loaded, email will show first-letter chip", e);
    }
    const logoCid = logoBase64 ? "mtcpl-logo" : undefined;

    // ── Send ────────────────────────────────────────────────────
    const html = buildVoucherEmailHtml({
      vendorName: vendor.name,
      billToken: billRowAny.token,
      vendorBillNo: billRowAny.vendor_bill_no,
      paidAmount,
      amountInWords,
      paymentMethod:
        (paymentRow as { payment_method?: string | null }).payment_method ?? null,
      paymentReference:
        (paymentRow as { payment_reference?: string | null }).payment_reference ?? null,
      paidAtIso:
        (paymentRow as { paid_at?: string | null }).paid_at ?? null,
      companyName: company.name,
      companyAddressLines: company.addressLines,
      logoCid,
    });
    const text = buildVoucherEmailText({
      vendorName: vendor.name,
      billToken: billRowAny.token,
      vendorBillNo: billRowAny.vendor_bill_no,
      paidAmount,
      amountInWords,
      paymentMethod:
        (paymentRow as { payment_method?: string | null }).payment_method ?? null,
      paymentReference:
        (paymentRow as { payment_reference?: string | null }).payment_reference ?? null,
      paidAtIso:
        (paymentRow as { paid_at?: string | null }).paid_at ?? null,
      companyName: company.name,
    });

    const result = await sendEmail({
      to: vendor.email,
      subject: `Payment received — Bill ${billRowAny.token} — ₹${paidAmount.toLocaleString("en-IN")}`,
      html,
      text,
      attachments: [
        {
          filename: `voucher-${billRowAny.token}.pdf`,
          content: pdfBase64,
        },
        // Inline logo (CID-referenced from the email HTML). Omitted
        // when the public/logo-dark.png file couldn't be read — the
        // body falls back to a first-letter chip in that case.
        ...(logoBase64
          ? [
              {
                filename: "mtcpl-logo.png",
                content: logoBase64,
                contentId: "mtcpl-logo",
              },
            ]
          : []),
      ],
    });

    await logAudit(
      actorId,
      result.ok
        ? "vendor_payment_email_sent"
        : result.skipped
          ? "vendor_payment_email_skipped"
          : "vendor_payment_email_failed",
      "bill_payment",
      paymentId,
      {
        to: vendor.email,
        provider_id: result.ok ? result.id : null,
        error: !result.ok ? result.error : null,
        skipped: !result.ok && result.skipped ? true : false,
      },
    );
  } catch (e) {
    // Catch-all so the markPaymentPaidAction outer Promise.all
    // never sees an unhandled rejection. Also capture the failure
    // as an audit row so we can see WHY the email didn't go —
    // previously this just console.warn'd into Vercel logs that
    // most users can't see.
    console.warn("[sendVendorPaymentEmail] failed", e);
    try {
      await logAudit(
        actorId,
        "vendor_payment_email_failed",
        "bill_payment",
        paymentId,
        {
          error: e instanceof Error ? e.message : String(e),
          stack:
            e instanceof Error
              ? e.stack?.split("\n").slice(0, 5).join("\n")
              : undefined,
        },
      );
    } catch {
      // logAudit itself can fail — final swallow.
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// Vendor payment WhatsApp — sends after successful Mark Paid, ALONGSIDE
// the email (email is unchanged). Same voucher PDF, delivered as a
// WhatsApp document via an approved MSG91 template. Stays dormant until
// MSG91_WA_VOUCHER_TEMPLATE is set in the environment, so it can ship
// before the Meta template clears review. Mirrors sendVendorPaymentEmail's
// fetch + PDF build. NEVER throws — outer caller is fire-and-forget.
// ──────────────────────────────────────────────────────────────────
// Build the approved-template payload for a payment's voucher WhatsApp: fetch
// rows, render the PDF, upload it, and assemble header + body_1..7. Returns the
// normalised vendor phone too (may be null) so the caller picks recipients.
// Shared by the real send AND the developer "send test" so the test message is
// byte-identical to what a vendor receives.
type VendorWaPayload = {
  templateName: string;
  components: Record<string, { type: string; value: string; filename?: string }>;
  to: string | null;
  vendorName: string;
  token: string;
  amount: number;
};

async function buildVendorPaymentWaPayload(
  paymentId: string,
  billId: string,
  actorId: string,
): Promise<{ ok: true; payload: VendorWaPayload } | { ok: false; reason: string }> {
  const templateName = process.env.MSG91_WA_VOUCHER_TEMPLATE;
  if (!templateName || !process.env.MSG91_AUTH_KEY) {
    return {
      ok: false,
      reason: !templateName
        ? "MSG91_WA_VOUCHER_TEMPLATE not configured"
        : "MSG91_AUTH_KEY not configured",
    };
  }

  const admin = createAdminSupabaseClient();
  const [{ data: paymentRow }, { data: billRow }, { data: actorRow }] = await Promise.all([
    admin
      .from("bill_payments")
      .select("paid_amount, payment_method, payment_reference, payment_note, paid_at, paid_by")
      .eq("id", paymentId)
      .maybeSingle(),
    admin
      .from("bills")
      .select(
        "token, vendor_bill_no, bill_date, description, cost_head, " +
          "bill_vendors(id, name, phone, address, gstin, pan, bank_account, ifsc)",
      )
      .eq("id", billId)
      .maybeSingle(),
    admin.from("profiles").select("full_name").eq("id", actorId).maybeSingle(),
  ]);
  if (!paymentRow || !billRow) return { ok: false, reason: "payment/bill row missing" };

  type VendorEmbed = {
    id: string; name: string; phone: string | null; address: string | null;
    gstin: string | null; pan: string | null; bank_account: string | null; ifsc: string | null;
  };
  const billRowAny = billRow as unknown as {
    token: string; vendor_bill_no: string; bill_date: string; description: string;
    cost_head: string | null; bill_vendors: VendorEmbed | VendorEmbed[] | null;
  };
  const vendor = Array.isArray(billRowAny.bill_vendors)
    ? billRowAny.bill_vendors[0]
    : billRowAny.bill_vendors;
  if (!vendor) return { ok: false, reason: "vendor row missing" };

  const { normalizeIndianMobile } = await import("@/lib/wa-send");
  const to = normalizeIndianMobile(vendor.phone);

  const { buildVoucherPdf } = await import("@/lib/voucher-pdf");
  const { numberToIndianWords } = await import(
    "@/lib/number-to-words"
  );
  const paidAmount = Number((paymentRow as { paid_amount?: number | null }).paid_amount ?? 0);
  const amountInWords = numberToIndianWords(paidAmount);
  const actorName = (actorRow as { full_name?: string | null } | null)?.full_name ?? null;
  const company = {
    name: "MATESHWARI TEMPLE CONSTRUCTION PVT LTD",
    addressLines: ["Opposite Ajari Fatak", "Pindwara, Sirohi", "Rajasthan"],
  };
  const method = (paymentRow as { payment_method?: string | null }).payment_method ?? null;
  const reference = (paymentRow as { payment_reference?: string | null }).payment_reference ?? null;
  const paidAtIso = (paymentRow as { paid_at?: string | null }).paid_at ?? null;

  // Same voucher the email attaches.
  const pdfBytes = await buildVoucherPdf({
    company,
    vendor: {
      name: vendor.name, address: vendor.address, gstin: vendor.gstin,
      pan: vendor.pan, bankAccount: vendor.bank_account, ifsc: vendor.ifsc,
    },
    bill: {
      token: billRowAny.token, vendorBillNo: billRowAny.vendor_bill_no,
      billDate: billRowAny.bill_date, description: billRowAny.description, costHead: billRowAny.cost_head,
    },
    payment: {
      paymentId, paidAmount, paymentMethod: method, paymentReference: reference,
      paymentNote: (paymentRow as { payment_note?: string | null }).payment_note ?? null,
      paidAt: paidAtIso, paidByName: actorName,
    },
    amountInWords,
  });

  // WhatsApp documents need a public URL — upload to the same public bucket the
  // daily report uses (random path, unguessable).
  const objectPath = `vouchers/${billRowAny.token}/${crypto.randomUUID()}.pdf`;
  const { error: upErr } = await admin.storage
    .from("whatsapp_reports")
    .upload(objectPath, Buffer.from(pdfBytes), { contentType: "application/pdf", upsert: false });
  if (upErr) return { ok: false, reason: `voucher upload failed: ${upErr.message}` };
  const pdfUrl = admin.storage.from("whatsapp_reports").getPublicUrl(objectPath).data.publicUrl;

  const paidDateLabel = paidAtIso
    ? new Date(paidAtIso).toLocaleDateString("en-IN", {
        timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric",
      })
    : "-";

  return {
    ok: true,
    payload: {
      templateName,
      to,
      vendorName: vendor.name,
      token: billRowAny.token,
      amount: paidAmount,
      components: {
        header_1: { type: "document", value: pdfUrl, filename: `Payment-Voucher-${billRowAny.token}.pdf` },
        body_1: { type: "text", value: vendor.name },
        body_2: { type: "text", value: paidAmount.toLocaleString("en-IN") },
        body_3: { type: "text", value: billRowAny.vendor_bill_no || "-" }, // vendor's own bill no
        body_4: { type: "text", value: billRowAny.token },                  // our MTCPL token / ref
        body_5: { type: "text", value: paidDateLabel },
        body_6: { type: "text", value: (method ?? "").toUpperCase() || "-" },
        body_7: { type: "text", value: reference || "-" },
      },
    },
  };
}

// Real vendor send (fires on Mark Paid) — to the vendor + the owner carbon-copy.
// NEVER throws — outer caller is fire-and-forget.
//
// `resend` is a voucher being sent again later: the voucher still names
// whoever paid it, not whoever pressed the button, and the owner is not sent
// a copy, or one catch-up would put ninety messages on one phone.
async function sendVendorPaymentWhatsApp(
  paymentId: string,
  billId: string,
  actorId: string,
  resend?: { paidBy: string },
): Promise<{ sent: true } | { sent: false; reason: string }> {
  try {
    const built = await buildVendorPaymentWaPayload(paymentId, billId, resend?.paidBy ?? actorId);
    if (!built.ok) {
      await logAudit(actorId, "vendor_payment_wa_skipped", "bill_payment", paymentId, { reason: built.reason });
      return { sent: false, reason: built.reason };
    }
    const { templateName, components, to, token, amount } = built.payload;
    if (!to) {
      await logAudit(actorId, "vendor_payment_wa_skipped", "bill_payment", paymentId, {
        reason: "vendor phone missing/invalid",
      });
      return { sent: false, reason: "This vendor has no valid phone number." };
    }

    // Carbon-copy (Daksh): the owner gets an identical 1:1 copy of every vendor
    // message — separate sends, so each vendor only ever sees their own and
    // never sees the CC. Developer-toggleable in Settings; best-effort, so a CC
    // hiccup never blocks the vendor's message.
    const recipients = [to];
    try {
      const { getVendorCcRecipient } = await import("@/lib/wa-vendor-cc");
      const cc = resend ? null : await getVendorCcRecipient();
      if (cc && !recipients.includes(cc)) recipients.push(cc);
    } catch {
      /* CC is best-effort */
    }

    const { sendWhatsAppTemplate } = await import("@/lib/wa-send");
    await sendWhatsAppTemplate({ to: recipients, templateName, components });

    await logAudit(actorId, "vendor_payment_wa_sent", "bill_payment", paymentId, {
      to,
      cc: recipients.slice(1), // owner carbon-copy, if enabled
      token,
      amount,
      ...(resend ? { resent: true } : {}),
    });
    return { sent: true };
  } catch (e) {
    console.warn("[sendVendorPaymentWhatsApp] failed", e);
    try {
      await logAudit(actorId, "vendor_payment_wa_failed", "bill_payment", paymentId, {
        error: e instanceof Error ? e.message : String(e),
      });
    } catch {
      /* final swallow */
    }
    return { sent: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Send vouchers WhatsApp refused earlier (/accounts/missed-vouchers).
 *
 * A few at a time: each one builds a PDF, and the screen shows the count as
 * it goes. What may be sent is worked out here again, never taken from the
 * browser, so a payment already sent, reversed, or not on the list is left.
 */
export async function resendMissedVouchersAction(
  paymentIds: string[],
): Promise<{ ok: true; results: Array<{ paymentId: string; sent: boolean; reason?: string }> } | { ok: false; error: string }> {
  const { MISSED_VOUCHER_ROLES, getMissedVouchers } = await import("@/lib/missed-vouchers");
  const { profile } = await requireAuth([...MISSED_VOUCHER_ROLES]);
  if (!Array.isArray(paymentIds) || paymentIds.length === 0 || paymentIds.length > 5) {
    return { ok: false, error: "Send up to 5 at a time." };
  }
  const open = new Set((await getMissedVouchers()).map((m) => m.paymentId));
  const ids = [...new Set(paymentIds.map(String))].filter((id) => open.has(id));
  const { data, error } = ids.length
    ? await createAdminSupabaseClient().from("bill_payments").select("id, bill_id, paid_by").in("id", ids)
    : { data: [], error: null };
  if (error) return { ok: false, error: error.message };

  const results = await Promise.all((data ?? []).map(async (p) => {
    const r = await sendVendorPaymentWhatsApp(
      p.id as string, p.bill_id as string, profile.id, { paidBy: (p.paid_by as string | null) ?? profile.id },
    );
    return { paymentId: p.id as string, sent: r.sent, reason: r.sent ? undefined : r.reason };
  }));
  for (const id of paymentIds) {
    if (!results.some((r) => r.paymentId === id)) {
      results.push({ paymentId: id, sent: false, reason: "Already sent, or no longer a paid payment." });
    }
  }
  return { ok: true, results };
}

// ──────────────────────────────────────────────────────────────────
// DEVELOPER-only test: send the real voucher for a chosen recent payment to the
// carbon-copy number ONLY (never the vendor), so the owner can verify the
// WhatsApp end-to-end — template, PDF, formatting — without messaging a vendor.
// ──────────────────────────────────────────────────────────────────
export async function sendVendorCcTestAction(
  formData: FormData,
): Promise<{ ok: true; to: string; vendor: string } | { ok: false; error: string }> {
  const { profile } = await requireAuth(["developer"]);
  const paymentId = String(formData.get("paymentId") || "").trim();
  if (!paymentId) return { ok: false, error: "Pick a payment to test." };

  const { getVendorCcSetting } = await import("@/lib/wa-vendor-cc");
  const { normalizeIndianMobile, sendWhatsAppTemplate } = await import("@/lib/wa-send");
  const cc = normalizeIndianMobile((await getVendorCcSetting()).number);
  if (!cc) return { ok: false, error: "Set a valid carbon-copy number above first." };

  const admin = createAdminSupabaseClient();
  const { data: payRow } = await admin
    .from("bill_payments")
    .select("bill_id")
    .eq("id", paymentId)
    .maybeSingle();
  const billId = (payRow as { bill_id?: string } | null)?.bill_id;
  if (!billId) return { ok: false, error: "That payment no longer exists." };

  const built = await buildVendorPaymentWaPayload(paymentId, billId, profile.id);
  if (!built.ok) return { ok: false, error: built.reason };

  try {
    await sendWhatsAppTemplate({
      to: [cc], // owner ONLY — the vendor is never messaged by a test
      templateName: built.payload.templateName,
      components: built.payload.components,
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  await logAudit(profile.id, "vendor_payment_wa_test_sent", "bill_payment", paymentId, {
    to: cc,
    vendor: built.payload.vendorName,
    token: built.payload.token,
  });
  return { ok: true, to: cc, vendor: built.payload.vendorName };
}

// Mig 048 follow-on (Daksh, June 2026) — DEVELOPER-ONLY "allow one more
// download". Once a batch's HDFC CSV is downloaded its rows lock
// (hdfc_csv_downloaded_at set) and can't be re-downloaded — the guard that
// stops a batch being paid twice. If a download was lost or the bank file
// must be regenerated, a developer can re-open exactly ONE batch: this NULLs
// the two lock columns for that batch's confirmed rows (the canonical mig-048
// unlock recipe), so the accountant/owner can download the CSV once more —
// the next CSV download re-stamps + re-locks automatically. Touches ONLY the
// lock columns; amount / status / paid_at are never written.
export async function devUnlockHdfcBatchAction(formData: FormData): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (profile.role !== "developer") {
    return { ok: false, error: "Only a developer can re-allow an HDFC CSV download." };
  }
  const supabase = createAdminSupabaseClient();
  const batchId = String(formData.get("batch_id") || "").trim();
  if (!batchId) return { ok: false, error: "Missing batch id." };

  const now = new Date().toISOString();
  let q = supabase
    .from("bill_payments")
    .update({ hdfc_csv_downloaded_at: null, hdfc_csv_downloaded_by: null, updated_at: now })
    .eq("status", "confirmed")
    .not("hdfc_csv_downloaded_at", "is", null);
  // The UI groups legacy null-batch rows under the synthetic "unbatched" key.
  q = batchId === "unbatched" ? q.is("proposal_batch_id", null) : q.eq("proposal_batch_id", batchId);
  const { data, error } = await q.select("id");
  if (error) return { ok: false, error: error.message };
  const rowsUnlocked = (data ?? []).length;
  if (rowsUnlocked === 0) {
    return { ok: false, error: "Nothing to re-open — this batch isn't locked." };
  }

  await logAudit(profile.id, "hdfc_csv_unlocked", "bill_payment_batch", batchId, { rows_unlocked: rowsUnlocked });
  await refreshAccountsPaths();
  return { ok: true };
}

export async function cancelPaymentAction(formData: FormData): Promise<ActionResult> {
  const { profile } = await requireAuth();
  // Mig 042 follow-on — only owner / dev can send a proposed or
  // confirmed payment back to due. The accountant used to be able
  // to abort their own proposal; Daksh removed that to close the
  // "shady work" gate (once proposed, only owner decides).
  if (!canConfirmPayments(profile)) {
    return {
      ok: false,
      error:
        "Only the owner can send a payment back to due. Ask the owner to send it back, then re-propose with the corrected amount.",
    };
  }
  const supabase = createAdminSupabaseClient();
  const paymentId = String(formData.get("payment_id") || "").trim();
  const reason = String(formData.get("cancel_reason") || "").trim() || null;
  if (!paymentId) return { ok: false, error: "Missing payment_id." };

  const now = new Date().toISOString();
  const { data: updated, error } = await supabase
    .from("bill_payments")
    .update({
      status: "cancelled",
      cancelled_by: profile.id,
      cancelled_at: now,
      cancel_reason: reason,
      updated_at: now,
    })
    .eq("id", paymentId)
    // Mig 052 — bank_rejected also goes back to due via this same
    // path. "↩ Send to due" on a rejected row is the final give-up
    // exit: row flips to cancelled, bill drops back into the
    // outstanding pool, accountant can re-propose later.
    .in("status", ["proposed", "confirmed", "bank_rejected"])
    .select("id, bill_id")
    .single();

  if (error) return { ok: false, error: error.message };
  if (!updated) {
    return {
      ok: false,
      error: "Payment is no longer cancellable (likely already paid or cancelled).",
    };
  }

  void logAudit(profile.id, "payment_cancelled", "bill_payment", paymentId, {
    bill_id: updated.bill_id,
    reason,
  });
  await refreshAccountsPaths();
  return { ok: true };
}

// ──────────────────────────────────────────────────────────────────
// Mig 052 — bank-rejected payment lifecycle
// ──────────────────────────────────────────────────────────────────
// Pattern: HDFC bulk file is uploaded. Bank processes each row
// independently. Some succeed, some fail (wrong IFSC, account
// closed, beneficiary-name mismatch, NSF, etc.). The accountant
// flags the failed rows here so they leave the "Confirmed" section
// without going all the way back to "due" (which would lose the
// proposal/confirm history). Rejected rows wait in a holding
// section on Pay Today until the accountant chooses: try again
// (re-propose), mark paid manually, or send back to due.
// ──────────────────────────────────────────────────────────────────

export async function bankRejectPaymentAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canMarkPaid(profile)) {
    return {
      ok: false,
      error:
        "Only the accountant / owner can mark a payment bank-rejected.",
    };
  }
  const supabase = createAdminSupabaseClient();

  const paymentId = String(formData.get("payment_id") || "").trim();
  const reason = String(formData.get("rejection_reason") || "").trim();
  if (!paymentId) return { ok: false, error: "Missing payment_id." };
  if (reason.length < 3) {
    return {
      ok: false,
      error:
        "Tell us why the bank refused this payment (min 3 chars). e.g. 'Wrong IFSC', 'Account closed', 'Insufficient funds'.",
    };
  }

  // Confirm the row is currently 'confirmed' — bank can only refuse
  // a row that was actually sent. proposed rows haven't reached the
  // bank yet, paid rows are done, cancelled is cancelled.
  const { data: payment, error: loadErr } = await supabase
    .from("bill_payments")
    .select("id, status, bill_id, proposed_amount")
    .eq("id", paymentId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!payment) return { ok: false, error: "Payment row not found." };
  if (payment.status !== "confirmed") {
    return {
      ok: false,
      error: `Payment is not in 'confirmed' state (current: ${payment.status}). Only confirmed payments can be marked bank-rejected.`,
    };
  }

  const now = new Date().toISOString();
  const { error: updErr } = await supabase
    .from("bill_payments")
    .update({
      status: "bank_rejected",
      bank_rejected_at: now,
      bank_rejected_by: profile.id,
      bank_rejection_reason: reason,
      updated_at: now,
    })
    .eq("id", paymentId);

  if (updErr) return { ok: false, error: updErr.message };

  void logAudit(profile.id, "payment_bank_rejected", "bill_payment", paymentId, {
    bill_id: payment.bill_id,
    proposed_amount: Number(payment.proposed_amount),
    reason,
  });
  await refreshAccountsPaths();
  return { ok: true };
}

// ──────────────────────────────────────────────────────────────────
// Mig 090 — Pay Today confirmed-row exits split by download state
// ──────────────────────────────────────────────────────────────────
//   • NOT-yet-downloaded batch (no bank money initiated) → the
//     accountant can send a confirmed payment straight back to Due
//     with sendConfirmedBackToDueAction.
//   • DOWNLOADED batch (CSV is in HDFC) → the only exit is a
//     BANK-DECLINE REQUEST that the OWNER must approve:
//       requestBankDeclineAction (accountant) → pending
//       approveBankDeclineAction (owner) → payment cancelled → bill to due
//       rejectBankDeclineAction  (owner) → stays confirmed
// ──────────────────────────────────────────────────────────────────

/** Send a CONFIRMED but NOT-yet-downloaded payment back to Due.
 *  Allowed for the accountant (canMarkPaid) because no bank money has
 *  moved yet — the CSV was never generated. Hard-blocked once the row
 *  is in a downloaded HDFC file (those must go through the owner
 *  bank-decline approval instead). */
export async function sendConfirmedBackToDueAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canMarkPaid(profile)) {
    return { ok: false, error: "You don't have permission to send payments back to due." };
  }
  const supabase = createAdminSupabaseClient();
  const paymentId = String(formData.get("payment_id") || "").trim();
  const reason = String(formData.get("reason") || "").trim() || null;
  if (!paymentId) return { ok: false, error: "Missing payment_id." };

  const { data: payment, error: loadErr } = await supabase
    .from("bill_payments")
    .select("id, status, bill_id, hdfc_csv_downloaded_at")
    .eq("id", paymentId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!payment) return { ok: false, error: "Payment row not found." };
  if (payment.status !== "confirmed") {
    return { ok: false, error: `Payment is not confirmed (current: ${payment.status}).` };
  }
  if ((payment as { hdfc_csv_downloaded_at?: string | null }).hdfc_csv_downloaded_at) {
    return {
      ok: false,
      error:
        "This payment is already in a downloaded HDFC file. Use “Bank declined” (owner approval) instead of sending it back to due.",
    };
  }

  const now = new Date().toISOString();
  const { data: updated, error } = await supabase
    .from("bill_payments")
    .update({
      status: "cancelled",
      cancelled_by: profile.id,
      cancelled_at: now,
      cancel_reason: reason ?? "Sent back to due (not yet sent to bank)",
      updated_at: now,
    })
    .eq("id", paymentId)
    .eq("status", "confirmed")
    .is("hdfc_csv_downloaded_at", null)
    .select("id, bill_id")
    .single();
  if (error) return { ok: false, error: error.message };
  if (!updated) {
    return { ok: false, error: "Payment is no longer eligible (it may have just been downloaded)." };
  }

  void logAudit(profile.id, "payment_back_to_due", "bill_payment", paymentId, {
    bill_id: updated.bill_id,
    reason,
  });
  await refreshAccountsPaths();
  return { ok: true };
}

/** Accountant requests a bank-decline on a DOWNLOADED confirmed
 *  payment. Does NOT change status — sets bank_decline_status =
 *  'pending' so the row shows "Decline in approval" and the owner
 *  sees it in the Bank Declines queue. */
export async function requestBankDeclineAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canMarkPaid(profile)) {
    return { ok: false, error: "You don't have permission to flag bank declines." };
  }
  const supabase = createAdminSupabaseClient();
  const paymentId = String(formData.get("payment_id") || "").trim();
  const reason = String(formData.get("rejection_reason") || "").trim();
  if (!paymentId) return { ok: false, error: "Missing payment_id." };
  if (reason.length < 3) {
    return {
      ok: false,
      error:
        "Tell us why the bank refused this payment (min 3 chars). e.g. 'Wrong IFSC', 'Account closed', 'Insufficient funds'.",
    };
  }

  const { data: payment, error: loadErr } = await supabase
    .from("bill_payments")
    .select("id, status, bill_id, proposed_amount, hdfc_csv_downloaded_at, bank_decline_status")
    .eq("id", paymentId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!payment) return { ok: false, error: "Payment row not found." };
  if (payment.status !== "confirmed") {
    return { ok: false, error: `Payment is not confirmed (current: ${payment.status}).` };
  }
  if (!(payment as { hdfc_csv_downloaded_at?: string | null }).hdfc_csv_downloaded_at) {
    return {
      ok: false,
      error:
        "This batch's HDFC file hasn't been downloaded yet — send it back to due instead of bank-declining.",
    };
  }
  const declineStatus = (payment as { bank_decline_status?: string | null }).bank_decline_status;
  if (declineStatus === "pending") {
    return { ok: false, error: "A bank-decline for this payment is already awaiting owner approval." };
  }

  const now = new Date().toISOString();
  const { data: updated, error } = await supabase
    .from("bill_payments")
    .update({
      bank_decline_status: "pending",
      bank_decline_reason: reason,
      bank_decline_requested_at: now,
      bank_decline_requested_by: profile.id,
      bank_decline_resolved_at: null,
      bank_decline_resolved_by: null,
      updated_at: now,
    })
    .eq("id", paymentId)
    .eq("status", "confirmed")
    .select("id, bill_id")
    .single();
  if (error) return { ok: false, error: error.message };
  if (!updated) return { ok: false, error: "Couldn't submit the decline — try again." };

  void logAudit(profile.id, "bank_decline_requested", "bill_payment", paymentId, {
    bill_id: updated.bill_id,
    proposed_amount: Number(payment.proposed_amount),
    reason,
  });
  await refreshAccountsPaths();
  return { ok: true };
}

/** OWNER approves a pending bank-decline → the payment is cancelled
 *  and its bill drops back into Due Bills. */
export async function approveBankDeclineAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canConfirmPayments(profile)) {
    return { ok: false, error: "Only the owner can approve a bank decline." };
  }
  const supabase = createAdminSupabaseClient();
  const paymentId = String(formData.get("payment_id") || "").trim();
  if (!paymentId) return { ok: false, error: "Missing payment_id." };

  const { data: payment, error: loadErr } = await supabase
    .from("bill_payments")
    .select("id, status, bill_id, bank_decline_status, bank_decline_reason")
    .eq("id", paymentId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!payment) return { ok: false, error: "Payment row not found." };
  if ((payment as { bank_decline_status?: string | null }).bank_decline_status !== "pending") {
    return { ok: false, error: "This decline is no longer pending approval." };
  }

  const now = new Date().toISOString();
  const reason = (payment as { bank_decline_reason?: string | null }).bank_decline_reason ?? "";
  // Approve = mark the decline approved AND cancel the payment so the
  // bill returns to due (same effect as the existing back-to-due path,
  // the recalc trigger reopens the bill's outstanding).
  const { data: updated, error } = await supabase
    .from("bill_payments")
    .update({
      bank_decline_status: "approved",
      bank_decline_resolved_at: now,
      bank_decline_resolved_by: profile.id,
      status: "cancelled",
      cancelled_by: profile.id,
      cancelled_at: now,
      cancel_reason: `Bank declined (owner approved): ${reason}`,
      updated_at: now,
    })
    .eq("id", paymentId)
    .eq("status", "confirmed")
    .eq("bank_decline_status", "pending")
    .select("id, bill_id")
    .single();
  if (error) return { ok: false, error: error.message };
  if (!updated) return { ok: false, error: "This decline was already resolved." };

  void logAudit(profile.id, "bank_decline_approved", "bill_payment", paymentId, {
    bill_id: updated.bill_id,
    reason,
  });
  await refreshAccountsPaths();
  return { ok: true };
}

/** OWNER rejects a pending bank-decline → nothing moves; the payment
 *  stays confirmed (the accountant may request again later). */
export async function rejectBankDeclineAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canConfirmPayments(profile)) {
    return { ok: false, error: "Only the owner can reject a bank decline." };
  }
  const supabase = createAdminSupabaseClient();
  const paymentId = String(formData.get("payment_id") || "").trim();
  const note = String(formData.get("note") || "").trim() || null;
  if (!paymentId) return { ok: false, error: "Missing payment_id." };

  const now = new Date().toISOString();
  const { data: updated, error } = await supabase
    .from("bill_payments")
    .update({
      bank_decline_status: "rejected",
      bank_decline_resolved_at: now,
      bank_decline_resolved_by: profile.id,
      updated_at: now,
    })
    .eq("id", paymentId)
    .eq("status", "confirmed")
    .eq("bank_decline_status", "pending")
    .select("id, bill_id")
    .single();
  if (error) return { ok: false, error: error.message };
  if (!updated) return { ok: false, error: "This decline was already resolved." };

  void logAudit(profile.id, "bank_decline_rejected", "bill_payment", paymentId, {
    bill_id: updated.bill_id,
    note,
  });
  await refreshAccountsPaths();
  return { ok: true };
}

/** Create a fresh `proposed` payment row for the same bill, linked
 *  to the bank_rejected row via previous_payment_id. The new row
 *  joins the proposed pool — the owner confirms it in a future
 *  batch (the existing batching UI handles "which group" selection
 *  by ticking proposed rows together before confirming).
 *
 *  The original bank_rejected row stays as-is, preserving the
 *  rejection history. The retry chain can be walked via
 *  previous_payment_id (see migration 052 diagnostic notes). */
export async function retryBankRejectedPaymentAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canMarkPaid(profile)) {
    return {
      ok: false,
      error: "Only the accountant / owner can re-propose a bank-rejected payment.",
    };
  }
  const supabase = createAdminSupabaseClient();

  const paymentId = String(formData.get("payment_id") || "").trim();
  if (!paymentId) return { ok: false, error: "Missing payment_id." };

  const { data: rejected, error: loadErr } = await supabase
    .from("bill_payments")
    .select("id, status, bill_id, proposed_amount")
    .eq("id", paymentId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!rejected) return { ok: false, error: "Payment row not found." };
  if (rejected.status !== "bank_rejected") {
    return {
      ok: false,
      error: `Only bank-rejected payments can be retried (current: ${rejected.status}).`,
    };
  }

  // Sanity: don't propose more than the bill's current outstanding.
  // If another payment closed the bill between rejection and retry
  // (e.g. cash settlement), surface a clear error rather than
  // creating a phantom proposal.
  const { data: billRow } = await supabase
    .from("bills")
    .select("amount_outstanding, token")
    .eq("id", rejected.bill_id as string)
    .maybeSingle();
  const outstanding = Number(billRow?.amount_outstanding ?? 0);
  const proposedAmount = Number(rejected.proposed_amount);
  if (outstanding <= 0) {
    return {
      ok: false,
      error:
        "This bill has no outstanding balance — it was settled by another payment. Send the rejected row to due to clean it up.",
    };
  }
  const retryAmount = Math.min(proposedAmount, outstanding);

  const now = new Date().toISOString();
  const { data: created, error: insErr } = await supabase
    .from("bill_payments")
    .insert({
      bill_id: rejected.bill_id,
      status: "proposed",
      proposed_amount: retryAmount,
      proposed_by: profile.id,
      proposed_at: now,
      previous_payment_id: rejected.id,
    })
    .select("id")
    .single();
  if (insErr) return { ok: false, error: insErr.message };

  void logAudit(profile.id, "payment_retry_proposed", "bill_payment", created.id, {
    bill_id: rejected.bill_id,
    proposed_amount: retryAmount,
    previous_payment_id: rejected.id,
  });
  await refreshAccountsPaths();
  return { ok: true };
}

// ──────────────────────────────────────────────────────────────────
// Mig 053 — Final Audit (UTR / bank-statement recheck)
// ──────────────────────────────────────────────────────────────────
// After a payment is marked paid, the final auditor cross-checks
// the recorded UTR/reference against the actual bank statement.
// Two terminal actions: verify (all good) or flag (capture reason
// for owner attention; money already moved, so no reversal).
// ──────────────────────────────────────────────────────────────────

export async function verifyFinalAuditAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canFinalAudit(profile)) {
    return {
      ok: false,
      error: "Only the final auditor, owner, or developer can verify payments.",
    };
  }
  const supabase = createAdminSupabaseClient();

  const paymentId = String(formData.get("payment_id") || "").trim();
  if (!paymentId) return { ok: false, error: "Missing payment_id." };

  const { data: payment, error: loadErr } = await supabase
    .from("bill_payments")
    .select("id, status, bill_id, final_audit_status, paid_amount, payment_reference")
    .eq("id", paymentId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!payment) return { ok: false, error: "Payment row not found." };
  if (payment.status !== "paid") {
    return {
      ok: false,
      error: `Only paid payments can be verified (current: ${payment.status}).`,
    };
  }
  if (payment.final_audit_status !== "pending") {
    return {
      ok: false,
      error: `Payment is already ${payment.final_audit_status} — re-verification not supported.`,
    };
  }

  const now = new Date().toISOString();
  const { error: updErr } = await supabase
    .from("bill_payments")
    .update({
      final_audit_status: "verified",
      final_audit_at: now,
      final_audit_by: profile.id,
      updated_at: now,
    })
    .eq("id", paymentId);

  if (updErr) return { ok: false, error: updErr.message };

  void logAudit(
    profile.id,
    "payment_final_audit_verified",
    "bill_payment",
    paymentId,
    {
      bill_id: payment.bill_id,
      paid_amount: Number(payment.paid_amount ?? 0),
      payment_reference: payment.payment_reference,
    },
  );
  await refreshAccountsPaths();
  return { ok: true };
}

/**
 * Mig 053 follow-on (Daksh, Oct 2026) — verify MANY payments in one go.
 *
 * Why: the queue reached 1,390 payments (₹8.6 crore). Verifying one row
 * re-rendered the whole page, and that page fetches every pending row,
 * so each single tick cost a full reload of 1,390 rows. Virendra asked
 * to tick several and confirm once.
 *
 * This is the same check as verifyFinalAuditAction, applied to a list.
 * It is NOT a shortcut past the check — the auditor still has to have
 * matched each UTR against the statement; it only removes the reload
 * between one row and the next.
 *
 * Safety:
 *  - the role gate is identical (canFinalAudit);
 *  - every id is re-read server-side; anything not `paid` + `pending` is
 *    skipped and REPORTED, never silently stamped;
 *  - the UPDATE carries `.eq("final_audit_status", "pending")`, so if
 *    another auditor verified a row between the read and the write, this
 *    call cannot overwrite their stamp;
 *  - bounded per call, and the client sends the queue in chunks.
 *
 * Verifying never touches bills.amount_outstanding — exactly like the
 * single-row action, it only stamps final_audit_* on bill_payments.
 */
const BULK_VERIFY_MAX = 300;

export type BulkVerifyResult =
  | { ok: true; verified: number; skipped: Array<{ id: string; reason: string }> }
  | { ok: false; error: string };

export async function verifyFinalAuditBulkAction(
  formData: FormData,
): Promise<BulkVerifyResult> {
  const { profile } = await requireAuth();
  if (!canFinalAudit(profile)) {
    return {
      ok: false,
      error: "Only the final auditor, owner, or developer can verify payments.",
    };
  }
  const supabase = createAdminSupabaseClient();

  let ids: string[] = [];
  try {
    const parsed = JSON.parse(String(formData.get("payment_ids") || "[]"));
    if (Array.isArray(parsed)) {
      ids = [...new Set(parsed.map((x) => String(x || "").trim()).filter(Boolean))];
    }
  } catch {
    return { ok: false, error: "Could not read the selected payments." };
  }
  if (ids.length === 0) return { ok: false, error: "Nothing selected." };
  if (ids.length > BULK_VERIFY_MAX) {
    return {
      ok: false,
      error: `Too many at once — send at most ${BULK_VERIFY_MAX} per batch.`,
    };
  }

  const { data: rows, error: loadErr } = await supabase
    .from("bill_payments")
    .select("id, status, bill_id, final_audit_status, paid_amount, payment_reference")
    .in("id", ids);
  if (loadErr) return { ok: false, error: loadErr.message };

  type Row = {
    id: string;
    status: string;
    bill_id: string;
    final_audit_status: string;
    paid_amount: number | string | null;
    payment_reference: string | null;
  };
  const found = new Map<string, Row>();
  for (const r of (rows ?? []) as Row[]) found.set(r.id, r);

  const eligible: Row[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];
  for (const id of ids) {
    const r = found.get(id);
    if (!r) { skipped.push({ id, reason: "not found" }); continue; }
    if (r.status !== "paid") { skipped.push({ id, reason: `not paid (${r.status})` }); continue; }
    if (r.final_audit_status !== "pending") {
      skipped.push({ id, reason: `already ${r.final_audit_status}` });
      continue;
    }
    eligible.push(r);
  }

  if (eligible.length === 0) {
    await refreshAccountsPaths();
    return { ok: true, verified: 0, skipped };
  }

  const now = new Date().toISOString();
  const { data: updated, error: updErr } = await supabase
    .from("bill_payments")
    .update({
      final_audit_status: "verified",
      final_audit_at: now,
      final_audit_by: profile.id,
      updated_at: now,
    })
    .in("id", eligible.map((r) => r.id))
    // Race guard — only rows STILL pending are stamped, so a row another
    // auditor just verified or flagged keeps their decision.
    .eq("final_audit_status", "pending")
    .eq("status", "paid")
    .select("id");
  if (updErr) return { ok: false, error: updErr.message };

  const stamped = new Set(((updated ?? []) as Array<{ id: string }>).map((r) => r.id));
  for (const r of eligible) {
    if (!stamped.has(r.id)) {
      skipped.push({ id: r.id, reason: "changed while verifying — left alone" });
    }
  }

  // One insert for the whole batch; logAudit() is per-row and 300 round
  // trips would undo the point of batching. Same action name and detail
  // shape as the single-row path, plus the batch size, so the log reads
  // identically whichever button was used.
  if (stamped.size > 0) {
    try {
      await supabase.from("audit_logs").insert(
        eligible
          .filter((r) => stamped.has(r.id))
          .map((r) => ({
            user_id: profile.id,
            action: "payment_final_audit_verified",
            entity_type: "bill_payment",
            entity_id: r.id,
            details: {
              bill_id: r.bill_id,
              paid_amount: Number(r.paid_amount ?? 0),
              payment_reference: r.payment_reference,
              bulk: true,
              batch_size: stamped.size,
            },
          })),
      );
    } catch {
      // Audit logging must never break the main flow (see lib/audit.ts).
    }
  }

  await refreshAccountsPaths();
  return { ok: true, verified: stamped.size, skipped };
}

export async function flagFinalAuditAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canFinalAudit(profile)) {
    return {
      ok: false,
      error: "Only the final auditor, owner, or developer can flag payments.",
    };
  }
  const supabase = createAdminSupabaseClient();

  const paymentId = String(formData.get("payment_id") || "").trim();
  const reason = String(formData.get("flag_reason") || "").trim();
  const note = String(formData.get("flag_note") || "").trim() || null;

  if (!paymentId) return { ok: false, error: "Missing payment_id." };
  if (reason.length < 3) {
    return {
      ok: false,
      error:
        "Flag reason required (min 3 chars). Tell us what you spotted — UTR mismatch, wrong amount, wrong vendor, etc.",
    };
  }

  const { data: payment, error: loadErr } = await supabase
    .from("bill_payments")
    .select("id, status, bill_id, final_audit_status, paid_amount, payment_reference")
    .eq("id", paymentId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!payment) return { ok: false, error: "Payment row not found." };
  if (payment.status !== "paid") {
    return {
      ok: false,
      error: `Only paid payments can be flagged (current: ${payment.status}).`,
    };
  }
  if (payment.final_audit_status !== "pending") {
    return {
      ok: false,
      error: `Payment is already ${payment.final_audit_status} — re-audit not supported.`,
    };
  }

  const now = new Date().toISOString();
  const { error: updErr } = await supabase
    .from("bill_payments")
    .update({
      final_audit_status: "flagged",
      final_audit_at: now,
      final_audit_by: profile.id,
      final_audit_flag_reason: reason,
      final_audit_flag_note: note,
      updated_at: now,
    })
    .eq("id", paymentId);

  if (updErr) return { ok: false, error: updErr.message };

  void logAudit(
    profile.id,
    "payment_final_audit_flagged",
    "bill_payment",
    paymentId,
    {
      bill_id: payment.bill_id,
      paid_amount: Number(payment.paid_amount ?? 0),
      payment_reference: payment.payment_reference,
      reason,
      note,
    },
  );
  await refreshAccountsPaths();
  return { ok: true };
}

// ──────────────────────────────────────────────────────────────────
// Bill-vendor CRUD
// ──────────────────────────────────────────────────────────────────

export async function upsertBillVendorAction(formData: FormData): Promise<
  | { ok: true; vendorId: string }
  | { ok: false; error: string }
> {
  const { profile } = await requireAuth();
  const id = String(formData.get("id") || "").trim() || null;

  // Create vs update have different permission gates:
  //   • CREATE — biller can add a new vendor mid-bill-entry, so the
  //     gate is the broader canAddBillVendors.
  //   • UPDATE — editing an existing vendor still requires the full
  //     canManageBillVendors (dev / owner / accountant). Billers
  //     don't have UI access to edit vendors anyway.
  const isCreate = !id;
  const allowed = isCreate
    ? canAddBillVendors(profile)
    : canManageBillVendors(profile);
  if (!allowed) {
    return { ok: false, error: "You do not have permission to manage bill vendors." };
  }
  const supabase = createAdminSupabaseClient();
  const name = String(formData.get("name") || "").trim();
  if (!name) return { ok: false, error: "Vendor name is required." };

  // Migration 040 — parse payment_terms_days. Empty string or invalid
  // input falls back to NULL (= use app-level default). Negative or
  // unreasonably large values are clamped to NULL too.
  const rawTermsDays = String(formData.get("payment_terms_days") || "").trim();
  let paymentTermsDays: number | null = null;
  if (rawTermsDays !== "") {
    const parsed = Number(rawTermsDays);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 365) {
      paymentTermsDays = Math.round(parsed);
    }
  }

  // Migration 042 — TDS / TCS applicability.
  // Follow-on (Daksh): the two flags are MUTUALLY EXCLUSIVE per
  // vendor and the default percent is no longer stored on the
  // vendor row. The accountant enters the rate on each bill. Form
  // already enforces single-pick; this is the server-side guard.
  const tdsApplicable = String(formData.get("tds_applicable") || "") === "1";
  const tcsApplicable = String(formData.get("tcs_applicable") || "") === "1";
  if (tdsApplicable && tcsApplicable) {
    return {
      ok: false,
      error:
        "A vendor can be flagged for TDS or TCS, but not both. Pick one.",
    };
  }
  // Defaults are always NULL'd — no per-vendor default rate.
  const defaultTdsPercent = null;
  const defaultTcsPercent = null;

  const payload: Record<string, unknown> = {
    name,
    // Mig 066 — optional nickname (owner name / informal handle) so
    // multi-firm vendors are easy to identify. Capped at 100 chars
    // server-side as a belt-and-braces; the form caps at 100 too.
    nickname:
      String(formData.get("nickname") || "").trim().slice(0, 100) || null,
    category: String(formData.get("category") || "").trim() || null,
    gstin: String(formData.get("gstin") || "").trim() || null,
    pan: String(formData.get("pan") || "").trim() || null,
    address: String(formData.get("address") || "").trim() || null,
    phone: String(formData.get("phone") || "").trim() || null,
    email: String(formData.get("email") || "").trim() || null,
    bank_name: String(formData.get("bank_name") || "").trim() || null,
    bank_account: String(formData.get("bank_account") || "").trim() || null,
    ifsc: String(formData.get("ifsc") || "").trim() || null,
    // Mig 047 — HDFC's bulk payment file requires the bene name to
    // match what HDFC has registered. Server-side belt-and-braces: cap
    // to 20 chars (the form already truncates to 20 client-side).
    hdfc_bene_name:
      String(formData.get("hdfc_bene_name") || "").trim().slice(0, 20) || null,
    upi_id: String(formData.get("upi_id") || "").trim() || null,
    notes: String(formData.get("notes") || "").trim() || null,
    tds_applicable: tdsApplicable,
    tcs_applicable: tcsApplicable,
    default_tds_percent: defaultTdsPercent,
    default_tcs_percent: defaultTcsPercent,
    payment_terms_days: paymentTermsDays,
    updated_at: new Date().toISOString(),
    updated_by: profile.id,
  };

  try {
    if (id) {
      // Strip `name` from the UPDATE payload when the actor can't
      // rename. Server is the source of truth — even if a client
      // sent the old name in the form, we don't trust it here.
      // Owner + developer can rename; accountant cannot. (Biller
      // can't even reach this branch — they can only CREATE.)
      const updatePayload: Record<string, unknown> = { ...payload };
      if (!canRenameBillVendor(profile)) {
        delete updatePayload.name;
      }
      const { error } = await supabase
        .from("bill_vendors")
        .update(updatePayload)
        .eq("id", id);
      if (error) {
        if (error.code === PG_UNIQUE_VIOLATION) {
          return { ok: false, error: "Another vendor already uses this name." };
        }
        return { ok: false, error: error.message };
      }
      void logAudit(profile.id, "bill_vendor_updated", "bill_vendor", id, {
        name,
        renamed: canRenameBillVendor(profile),
      });
      await refreshAccountsPaths();
      return { ok: true, vendorId: id };
    }

    payload.created_by = profile.id;
    payload.is_active = true;
    const { data: inserted, error } = await supabase
      .from("bill_vendors")
      .insert(payload)
      .select("id")
      .single();
    if (error) {
      if (error.code === PG_UNIQUE_VIOLATION) {
        return { ok: false, error: "A vendor with this name already exists." };
      }
      return { ok: false, error: error.message };
    }
    const newId = inserted!.id as string;
    void logAudit(profile.id, "bill_vendor_created", "bill_vendor", newId, { name });
    await refreshAccountsPaths();
    return { ok: true, vendorId: newId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg };
  }
}

// ── Mig 082 — user-creatable bill-vendor categories ────────────────
//
// Auth gate: same posture as createBillVendorAction (anyone who can
// add a vendor can also add a category — the picker surfaces the
// "+ Create new category" button alongside the vendor add form).
//
// Auto-pick a pill colour from a rotating 12-tone palette so a fresh
// custom category never collides visually with another. The slug
// ("custom_my_category") is derived from the label so existing
// vendor.category rows tagged with it survive a label rename.

const CUSTOM_CATEGORY_PALETTE: Array<{ fg: string; bg: string }> = [
  { fg: "#1d4ed8", bg: "#dbeafe" }, // blue
  { fg: "#6d28d9", bg: "#ede9fe" }, // violet
  { fg: "#0e7490", bg: "#cffafe" }, // cyan
  { fg: "#15803d", bg: "#dcfce7" }, // green
  { fg: "#b45309", bg: "#fef3c7" }, // amber
  { fg: "#b91c1c", bg: "#fee2e2" }, // red
  { fg: "#9d174d", bg: "#fce7f3" }, // pink
  { fg: "#a16207", bg: "#fef9c3" }, // yellow
  { fg: "#7c2d12", bg: "#ffedd5" }, // orange
  { fg: "#5b21b6", bg: "#ede9fe" }, // deep violet
  { fg: "#065f46", bg: "#d1fae5" }, // emerald
  { fg: "#4b5563", bg: "#e5e7eb" }, // slate (fallback)
];

function slugifyCategoryLabel(label: string): string {
  return (
    "custom_" +
    label
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 50)
  );
}

export async function createBillVendorCustomCategoryAction(
  formData: FormData,
): Promise<
  | { ok: true; value: string; label: string; pill_fg: string; pill_bg: string }
  | { ok: false; error: string }
> {
  const { profile } = await requireAuth();
  if (!canAddBillVendors(profile)) {
    return {
      ok: false,
      error: "You do not have permission to add bill-vendor categories.",
    };
  }
  const label = String(formData.get("label") || "").trim();
  if (!label) return { ok: false, error: "Category name is required." };
  if (label.length > 60) {
    return { ok: false, error: "Category name must be 60 characters or fewer." };
  }
  const slug = slugifyCategoryLabel(label);
  if (slug.length <= "custom_".length + 1) {
    return {
      ok: false,
      error: "Use letters / numbers — the slug came out empty.",
    };
  }

  const admin = createAdminSupabaseClient();

  // Pick a colour deterministically from the palette based on how
  // many custom categories already exist — so the next-created
  // category visually differs from the most-recent one.
  const { count: existingCount } = await admin
    .from("bill_vendor_custom_categories")
    .select("value", { count: "exact", head: true });
  const palette =
    CUSTOM_CATEGORY_PALETTE[
      (existingCount ?? 0) % CUSTOM_CATEGORY_PALETTE.length
    ];

  const { error } = await admin
    .from("bill_vendor_custom_categories")
    .insert({
      value: slug,
      label,
      pill_fg: palette.fg,
      pill_bg: palette.bg,
      created_by: profile.id,
      is_active: true,
    });
  if (error) {
    if (error.code === PG_UNIQUE_VIOLATION) {
      return {
        ok: false,
        error: "A category with that name already exists.",
      };
    }
    return { ok: false, error: error.message };
  }

  void logAudit(
    profile.id,
    "bill_vendor_custom_category_created",
    "bill_vendor_custom_category",
    slug,
    { label, pill_fg: palette.fg, pill_bg: palette.bg },
  );

  await refreshAccountsPaths();
  return {
    ok: true,
    value: slug,
    label,
    pill_fg: palette.fg,
    pill_bg: palette.bg,
  };
}

export async function archiveBillVendorAction(formData: FormData): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canManageBillVendors(profile)) {
    return { ok: false, error: "You do not have permission to archive bill vendors." };
  }
  const supabase = createAdminSupabaseClient();
  const id = String(formData.get("id") || "").trim();
  const reactivate = String(formData.get("reactivate") || "") === "1";
  if (!id) return { ok: false, error: "Missing vendor id." };

  const { error } = await supabase
    .from("bill_vendors")
    .update({
      is_active: reactivate,
      updated_at: new Date().toISOString(),
      updated_by: profile.id,
    })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };

  void logAudit(
    profile.id,
    reactivate ? "bill_vendor_reactivated" : "bill_vendor_archived",
    "bill_vendor",
    id,
    {},
  );
  await refreshAccountsPaths();
  return { ok: true };
}

// ──────────────────────────────────────────────────────────────────
// Void form-action wrappers for direct `<form action={...}>` usage.
// Server actions that return result tuples can't be passed directly
// because the form-action prop wants `void | Promise<void>`. These
// wrappers call the underlying action + redirect on the appropriate
// path (with `?error=...` on failure so the toast banner can surface
// the message).
// ──────────────────────────────────────────────────────────────────

export async function cancelBillFormAction(formData: FormData) {
  const result = await cancelBillAction(formData);
  const billId = String(formData.get("bill_id") || "");
  if (!result.ok) {
    redirect(
      `/accounts/bills/${encodeURIComponent(billId)}?error=${encodeURIComponent(result.error)}`,
    );
  }
  redirect("/accounts/bills");
}

/** Form-action wrapper around clearPartialRejectionAction — keeps the
 *  bill detail page's `<form action={...}>` happy (those need void
 *  returns). Stays on the bill page so the user sees the cleared
 *  state inline. */
export async function clearPartialRejectionFormAction(formData: FormData) {
  const result = await clearPartialRejectionAction(formData);
  const billId = String(formData.get("bill_id") || "");
  if (!result.ok) {
    redirect(
      `/accounts/bills/${encodeURIComponent(billId)}?error=${encodeURIComponent(result.error)}`,
    );
  }
  // Stay on the bill page — user just cleared an attribute, not
  // archived the bill.
  redirect(`/accounts/bills/${encodeURIComponent(billId)}`);
}

export async function archiveBillVendorFormAction(formData: FormData) {
  const result = await archiveBillVendorAction(formData);
  if (!result.ok) {
    redirect(`/accounts/vendors?error=${encodeURIComponent(result.error)}`);
  }
  redirect("/accounts/vendors");
}

// ──────────────────────────────────────────────────────────────────
// Vendor private notes (mig 050) — passphrase-gated scratchpad
// ──────────────────────────────────────────────────────────────────
// Text-only per-vendor notes. Role-gated to developer/owner, with a
// passphrase prompt before content is loaded or saved. Each action
// logs to audit_logs so the feature is auditable end-to-end.

type Profile = Awaited<ReturnType<typeof requireAuth>>["profile"];

function canAccessPrivateNotes(p: Profile): boolean {
  // Daksh (May 2026): accountant added — they manage vendors day-to-day
  // and need parity with owner/dev access for private notes.
  // Mig 053 follow-on: final_auditor has full accountant powers and
  // also needs the private-notes / royalty view to do their job.
  // Mig 061 follow-on (Daksh): crosscheck added — they verify
  // pending bills and need to see vendor private notes + edit the
  // royalty program (royalty points received / paid). Same access
  // as accountant for this surface.
  return (
    p.role === "developer" ||
    p.role === "owner" ||
    p.role === "accountant" ||
    p.role === "accountant_star" ||
    p.role === "crosscheck"
  );
}

type PassphraseRow = {
  algo: string;
  salt: string;
  hash: string | null;
};

async function readPassphraseRow(): Promise<PassphraseRow | null> {
  const admin = createAdminSupabaseClient();
  const { data } = await admin
    .from("system_settings")
    .select("value")
    .eq("key", "vendor_notes_password")
    .maybeSingle();
  if (!data) return null;
  const v = (data as { value: unknown }).value;
  if (!v || typeof v !== "object") return null;
  const cast = v as Record<string, unknown>;
  if (typeof cast.algo !== "string" || typeof cast.salt !== "string") {
    return null;
  }
  return {
    algo: cast.algo,
    salt: cast.salt,
    hash: typeof cast.hash === "string" ? cast.hash : null,
  };
}

/** Returns whether the passphrase has been set yet. Used by the
 *  modal to decide between "SET passphrase" and "ENTER passphrase"
 *  modes. Doesn't reveal the hash itself. */
export async function getVendorNotesPassphraseStatusAction(): Promise<
  { ok: true; isSet: boolean } | { ok: false; error: string }
> {
  const { profile } = await requireAuth();
  if (!canAccessPrivateNotes(profile)) {
    return { ok: false, error: "Not authorised." };
  }
  const row = await readPassphraseRow();
  if (!row) return { ok: false, error: "Passphrase row not seeded — run migration 050." };
  return { ok: true, isSet: row.hash !== null };
}

/** Sets (or rotates) the passphrase. When the existing hash is
 *  non-null, the caller must supply `current_plain` and it must
 *  verify. When existing hash is null (first-use), `current_plain`
 *  is ignored — the very first set is open to whoever has
 *  developer/owner access. */
export async function setVendorNotesPassphraseAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canAccessPrivateNotes(profile)) {
    return { ok: false, error: "Not authorised." };
  }
  const newPlain = String(formData.get("new_plain") || "").trim();
  const currentPlain = String(formData.get("current_plain") || "").trim();

  if (newPlain.length < 6) {
    return { ok: false, error: "Passphrase must be at least 6 characters." };
  }
  if (newPlain.length > 200) {
    return { ok: false, error: "Passphrase too long (max 200 characters)." };
  }

  const row = await readPassphraseRow();
  if (!row) {
    return { ok: false, error: "Passphrase row missing — contact a developer." };
  }

  const { verifyPassphrase, hashPassphrase } = await import("@/lib/private-notes");

  // If a hash already exists, the caller must verify the current
  // passphrase before rotation. First-time set (hash === null) is
  // allowed without verification.
  if (row.hash !== null) {
    if (!currentPlain) {
      return { ok: false, error: "Enter the current passphrase to rotate it." };
    }
    if (!verifyPassphrase(currentPlain, row.salt, row.hash)) {
      return { ok: false, error: "Current passphrase is incorrect." };
    }
  }

  const newHash = hashPassphrase(newPlain, row.salt);
  const admin = createAdminSupabaseClient();
  const { error } = await admin
    .from("system_settings")
    .update({
      value: { algo: row.algo, salt: row.salt, hash: newHash },
      updated_at: new Date().toISOString(),
      updated_by: profile.id,
    })
    .eq("key", "vendor_notes_password");
  if (error) return { ok: false, error: error.message };

  void logAudit(
    profile.id,
    row.hash === null
      ? "vendor_notes_passphrase_set"
      : "vendor_notes_passphrase_rotated",
    "system_setting",
    "vendor_notes_password",
    {},
  );
  return { ok: true };
}

/** Verifies the supplied passphrase. Doesn't touch any notes; pure
 *  authn check. Returns ok:true if valid. */
export async function verifyVendorNotesPassphraseAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canAccessPrivateNotes(profile)) {
    return { ok: false, error: "Not authorised." };
  }
  const plain = String(formData.get("plain") || "");
  if (!plain) return { ok: false, error: "Passphrase required." };

  const row = await readPassphraseRow();
  if (!row || row.hash === null) {
    return { ok: false, error: "Passphrase has not been set yet." };
  }

  const { verifyPassphrase } = await import("@/lib/private-notes");
  if (!verifyPassphrase(plain, row.salt, row.hash)) {
    return { ok: false, error: "Incorrect passphrase." };
  }
  return { ok: true };
}

/** Reads a vendor's private note. Caller must re-prove the
 *  passphrase on every read (not just the unlock-once-per-session
 *  flag on the client) so a stolen auth cookie alone can't pull
 *  content. */
export async function getVendorPrivateNoteAction(
  formData: FormData,
): Promise<
  | { ok: true; content: string; updatedAt: string | null; updatedByName: string | null }
  | { ok: false; error: string }
> {
  const { profile } = await requireAuth();
  if (!canAccessPrivateNotes(profile)) {
    return { ok: false, error: "Not authorised." };
  }
  const vendorId = String(formData.get("vendor_id") || "").trim();
  const plain = String(formData.get("passphrase") || "");
  if (!vendorId) return { ok: false, error: "Missing vendor_id." };

  const row = await readPassphraseRow();
  if (!row || row.hash === null) {
    return { ok: false, error: "Passphrase has not been set yet." };
  }
  const { verifyPassphrase } = await import("@/lib/private-notes");
  if (!verifyPassphrase(plain, row.salt, row.hash)) {
    return { ok: false, error: "Incorrect passphrase." };
  }

  const admin = createAdminSupabaseClient();
  const { data: note } = await admin
    .from("vendor_private_notes")
    .select("content, updated_at, updated_by")
    .eq("bill_vendor_id", vendorId)
    .maybeSingle();
  const content = (note as { content?: string } | null)?.content ?? "";
  const updatedAt = (note as { updated_at?: string } | null)?.updated_at ?? null;
  const updatedById = (note as { updated_by?: string | null } | null)?.updated_by ?? null;

  let updatedByName: string | null = null;
  if (updatedById) {
    const { data: prof } = await admin
      .from("profiles")
      .select("full_name")
      .eq("id", updatedById)
      .maybeSingle();
    updatedByName = (prof as { full_name?: string } | null)?.full_name ?? null;
  }

  void logAudit(profile.id, "vendor_note_viewed", "bill_vendor", vendorId, {
    content_length: content.length,
  });
  return { ok: true, content, updatedAt, updatedByName };
}

/** Saves (insert or update) a vendor's private note. Re-checks
 *  passphrase. Audit log captures content_length only, never the
 *  actual content. */
export async function saveVendorPrivateNoteAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canAccessPrivateNotes(profile)) {
    return { ok: false, error: "Not authorised." };
  }
  const vendorId = String(formData.get("vendor_id") || "").trim();
  const content = String(formData.get("content") || "");
  const plain = String(formData.get("passphrase") || "");
  if (!vendorId) return { ok: false, error: "Missing vendor_id." };
  if (content.length > 10000) {
    return { ok: false, error: "Note is too long (max 10,000 characters)." };
  }

  const row = await readPassphraseRow();
  if (!row || row.hash === null) {
    return { ok: false, error: "Passphrase has not been set yet." };
  }
  const { verifyPassphrase } = await import("@/lib/private-notes");
  if (!verifyPassphrase(plain, row.salt, row.hash)) {
    return { ok: false, error: "Incorrect passphrase." };
  }

  const admin = createAdminSupabaseClient();
  const now = new Date().toISOString();
  // Upsert by bill_vendor_id (UNIQUE constraint guarantees one row).
  const { error } = await admin
    .from("vendor_private_notes")
    .upsert(
      {
        bill_vendor_id: vendorId,
        content,
        updated_at: now,
        updated_by: profile.id,
      },
      { onConflict: "bill_vendor_id" },
    );
  if (error) return { ok: false, error: error.message };

  void logAudit(profile.id, "vendor_note_saved", "bill_vendor", vendorId, {
    content_length: content.length,
  });
  return { ok: true };
}

/** Clears a vendor's private note (sets content to empty string).
 *  The row stays in place for forensic recovery from backups.
 *  Logged in audit_logs with the pre-clear content length so
 *  there's a record of how much was removed. */
export async function clearVendorPrivateNoteAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canAccessPrivateNotes(profile)) {
    return { ok: false, error: "Not authorised." };
  }
  const vendorId = String(formData.get("vendor_id") || "").trim();
  const plain = String(formData.get("passphrase") || "");
  if (!vendorId) return { ok: false, error: "Missing vendor_id." };

  const row = await readPassphraseRow();
  if (!row || row.hash === null) {
    return { ok: false, error: "Passphrase has not been set yet." };
  }
  const { verifyPassphrase } = await import("@/lib/private-notes");
  if (!verifyPassphrase(plain, row.salt, row.hash)) {
    return { ok: false, error: "Incorrect passphrase." };
  }

  const admin = createAdminSupabaseClient();
  // Read prior length for audit before clearing.
  const { data: prior } = await admin
    .from("vendor_private_notes")
    .select("content")
    .eq("bill_vendor_id", vendorId)
    .maybeSingle();
  const priorLength = (prior as { content?: string } | null)?.content?.length ?? 0;

  const now = new Date().toISOString();
  const { error } = await admin
    .from("vendor_private_notes")
    .upsert(
      {
        bill_vendor_id: vendorId,
        content: "",
        updated_at: now,
        updated_by: profile.id,
      },
      { onConflict: "bill_vendor_id" },
    );
  if (error) return { ok: false, error: error.message };

  void logAudit(profile.id, "vendor_note_cleared", "bill_vendor", vendorId, {
    cleared_length: priorLength,
  });
  return { ok: true };
}

// ──────────────────────────────────────────────────────────────────
// Vendor royalty entries (mig 051) — non-monetary unit tracking
// ──────────────────────────────────────────────────────────────────
// Per-vendor list of "received" / "given" entries with numeric
// amounts. Net balance computed on demand from sum of non-cancelled
// entries. Same passphrase gate as text notes — one auth, two
// features.
//
// AUDITABLE: every add / cancel writes value + vendor + actor to
// audit_logs. No hard delete from the UI; soft-cancel only.
// RECOVERABLE: backups + cancelled rows mean values are never
// truly lost.

type RoyaltyEntryRow = {
  id: string;
  bill_vendor_id: string;
  amount: number;
  entry_type: "received" | "given";
  description: string | null;
  // Mig 068 — explicit business date. NULL on legacy rows (the UI
  // falls back to created_at::date for display).
  entry_date: string | null;
  created_at: string;
  created_by: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  // Mig 064 — owner approval gate. Owner / developer adds auto-
  // approve; everyone else (accountant / accountant_star / crosscheck)
  // lands in pending_approval and must be approved or rejected from
  // the Tasks-pill queue before counting toward the net balance.
  status: "pending_approval" | "approved" | "rejected";
  approved_at: string | null;
  approved_by: string | null;
  rejected_at: string | null;
  rejected_by: string | null;
  // Mig 175 — on-screen vendor signature (PNG/JPEG data-URL). NULL on
  // legacy rows added before the signature capture existed.
  signature_data?: string | null;
  // Mig 222 — "clear all" stamp. Wiped rows are hidden everywhere the
  // ledger is read; they are NOT deleted.
  wiped_at?: string | null;
  wipe_batch_id?: string | null;
};

/** Mig 222 — how long a cleared royalty ledger stays recoverable. */
const ROYALTY_WIPE_UNDO_MS = 48 * 60 * 60 * 1000;

/** Mig 064 — extra passphrase the owner enters to view the Royalty
 *  Approval queue. Distinct from the private-notes passphrase
 *  (which controls notes / royalty *content*) — this one controls
 *  the *approve / reject* surface. */
const ROYALTY_APPROVAL_PASSPHRASE = "125500";

export async function getVendorRoyaltyEntriesAction(
  formData: FormData,
): Promise<
  | {
      ok: true;
      entries: Array<{
        id: string;
        amount: number;
        entryType: "received" | "given";
        description: string | null;
        // Mig 068 — business date. NULL on legacy rows; client uses
        // createdAt::date as the display fallback.
        entryDate: string | null;
        createdAt: string;
        createdByName: string | null;
        cancelledAt: string | null;
        cancelReason: string | null;
        // Mig 064 — surface the approval state so the modal can
        // render a "PENDING APPROVAL" / "REJECTED" badge and the
        // totals can exclude pending/rejected rows.
        status: "pending_approval" | "approved" | "rejected";
        // Mig 175 — vendor signature (data-URL) so the card can show it.
        signature: string | null;
      }>;
      netBalance: number;
      receivedTotal: number;
      givenTotal: number;
    }
  | { ok: false; error: string }
> {
  const { profile } = await requireAuth();
  if (!canAccessPrivateNotes(profile)) {
    return { ok: false, error: "Not authorised." };
  }
  const vendorId = String(formData.get("vendor_id") || "").trim();
  const plain = String(formData.get("passphrase") || "");
  if (!vendorId) return { ok: false, error: "Missing vendor_id." };

  const row = await readPassphraseRow();
  if (!row || row.hash === null) {
    return { ok: false, error: "Passphrase has not been set yet." };
  }
  const { verifyPassphrase } = await import("@/lib/private-notes");
  if (!verifyPassphrase(plain, row.salt, row.hash)) {
    return { ok: false, error: "Incorrect passphrase." };
  }

  const admin = createAdminSupabaseClient();
  // Sweep this vendor's expired batches before reading — keeps the
  // purge self-maintaining even if the cron never runs.
  void purgeExpiredRoyaltyWipes(vendorId);
  const { data, error } = await admin
    .from("vendor_royalty_entries")
    .select("*")
    .eq("bill_vendor_id", vendorId)
    // Mig 222 — a cleared ledger reads as empty for everyone, owner
    // included. The rows are still there; only the developer's
    // recover button knows about them, and only for 48h.
    .is("wiped_at", null)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) return { ok: false, error: error.message };

  const rows = (data ?? []) as RoyaltyEntryRow[];

  // Resolve creator names in one round-trip
  const creatorIds = new Set<string>();
  for (const r of rows) {
    if (r.created_by) creatorIds.add(r.created_by);
  }
  const profilesMap = new Map<string, string>();
  if (creatorIds.size > 0) {
    const { data: profs } = await admin
      .from("profiles")
      .select("id, full_name")
      .in("id", Array.from(creatorIds));
    for (const p of (profs ?? []) as Array<{ id: string; full_name: string | null }>) {
      if (p.full_name) profilesMap.set(p.id, p.full_name);
    }
  }

  let receivedTotal = 0;
  let givenTotal = 0;
  for (const r of rows) {
    if (r.cancelled_at) continue;
    // Mig 064 — only approved entries count toward the running total.
    // Pending + rejected are visible in the list (with badges) but
    // never roll into the net balance until the owner approves.
    if (r.status !== "approved") continue;
    const v = Number(r.amount);
    if (r.entry_type === "received") receivedTotal += v;
    else if (r.entry_type === "given") givenTotal += v;
  }
  // Mig 053 follow-on (Daksh, May 2026): the parens-labels read
  //   Received (−)  ·  Paid (+)
  // so the net balance MUST be paid − received to match what the
  // sign on each row says. The earlier formula (received − paid)
  // inverted the convention — when you'd paid 10 and received 0
  // it showed -10 instead of +10.
  const netBalance = givenTotal - receivedTotal;

  void logAudit(
    profile.id,
    "vendor_royalty_entries_viewed",
    "bill_vendor",
    vendorId,
    { row_count: rows.length, net_balance: netBalance },
  );

  return {
    ok: true,
    entries: rows.map((r) => ({
      id: r.id,
      amount: Number(r.amount),
      entryType: r.entry_type,
      description: r.description,
      entryDate: r.entry_date,
      createdAt: r.created_at,
      createdByName: r.created_by ? profilesMap.get(r.created_by) ?? null : null,
      cancelledAt: r.cancelled_at,
      cancelReason: r.cancel_reason,
      status: r.status,
      signature: r.signature_data ?? null,
    })),
    netBalance,
    receivedTotal,
    givenTotal,
  };
}

export async function addVendorRoyaltyEntryAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canAccessPrivateNotes(profile)) {
    return { ok: false, error: "Not authorised." };
  }
  const vendorId = String(formData.get("vendor_id") || "").trim();
  const entryType = String(formData.get("entry_type") || "").trim();
  const amountRaw = String(formData.get("amount") || "").trim();
  const description = String(formData.get("description") || "").trim() || null;
  // Mig 175 — on-screen vendor signature (PNG/JPEG data-URL). MANDATORY since
  // Jul 2026 (Daksh): every royalty entry carries the vendor's signature, and
  // the owner sees it on the Royalty approvals card before approving.
  const signatureData = String(formData.get("signature_data") || "").trim() || null;
  if (!signatureData) {
    return { ok: false, error: "Vendor signature is required — capture it with ✍️ Add vendor signature (or 📷 Photo instead)." };
  }
  const plain = String(formData.get("passphrase") || "");
  // Daksh May 2026 — mig 068. New first-class entry_date so people
  // stop encoding the date inside the description string. Empty
  // string from the form means "use today" (the modal usually
  // pre-fills today, so this branch mostly catches an explicit clear).
  const entryDateRaw = String(formData.get("entry_date") || "").trim();

  if (!vendorId) return { ok: false, error: "Missing vendor_id." };
  if (entryType !== "received" && entryType !== "given") {
    return { ok: false, error: "Entry type must be 'received' or 'given'." };
  }
  const amount = Number(amountRaw);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "Amount must be a positive number." };
  }
  if (amount > 9_999_999_999.99) {
    return { ok: false, error: "Amount too large." };
  }
  if (description && description.length > 500) {
    return { ok: false, error: "Description too long (max 500 chars)." };
  }
  // Validate entry_date when supplied. Reuses the same sanity rules
  // as bill_date: strict YYYY-MM-DD, 4-digit year, range 2015..now+1,
  // round-trips through Date so 2026-02-30 doesn't slip through.
  // Empty string is fine — we fall back to today.
  let entryDate: string | null = null;
  if (entryDateRaw) {
    const dateErr = validateBillDate(entryDateRaw);
    if (dateErr) return { ok: false, error: dateErr };
    entryDate = entryDateRaw;
  } else {
    // Default to today (IST) in YYYY-MM-DD. Keeps existing form
    // submissions that don't yet send entry_date working with no
    // behaviour change.
    const istParts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const y = istParts.find((p) => p.type === "year")?.value ?? "0000";
    const m = istParts.find((p) => p.type === "month")?.value ?? "01";
    const d = istParts.find((p) => p.type === "day")?.value ?? "01";
    entryDate = `${y}-${m}-${d}`;
  }

  const row = await readPassphraseRow();
  if (!row || row.hash === null) {
    return { ok: false, error: "Passphrase has not been set yet." };
  }
  const { verifyPassphrase } = await import("@/lib/private-notes");
  if (!verifyPassphrase(plain, row.salt, row.hash)) {
    return { ok: false, error: "Incorrect passphrase." };
  }

  const admin = createAdminSupabaseClient();
  // Mig 064 — owner / developer auto-approve their own entries
  // (requiring self-approval would be theatre). Everyone else
  // (accountant / accountant_star / crosscheck) lands in
  // pending_approval and shows up on the owner's Tasks-pill
  // Royalty Approval queue.
  const isAutoApprove =
    profile.role === "owner" || profile.role === "developer";
  const nowIso = new Date().toISOString();
  const baseRow = {
    bill_vendor_id: vendorId,
    amount,
    entry_type: entryType,
    description,
    entry_date: entryDate,
    created_by: profile.id,
    status: isAutoApprove ? "approved" : "pending_approval",
    approved_at: isAutoApprove ? nowIso : null,
    approved_by: isAutoApprove ? profile.id : null,
  };
  let ins = await admin
    .from("vendor_royalty_entries")
    .insert(signatureData ? { ...baseRow, signature_data: signatureData } : baseRow)
    .select("id")
    .single();
  if (ins.error && signatureData) {
    // signature_data column may not exist yet (pre-mig-175) — save the entry
    // WITHOUT the signature rather than losing it entirely (best-effort).
    ins = await admin.from("vendor_royalty_entries").insert(baseRow).select("id").single();
  }
  const { data, error } = ins;
  if (error) return { ok: false, error: error.message };

  void logAudit(
    profile.id,
    "vendor_royalty_entry_added",
    "bill_vendor",
    vendorId,
    {
      entry_id: (data as { id: string }).id,
      amount,
      entry_type: entryType,
      description,
      entry_date: entryDate,
      status: isAutoApprove ? "approved" : "pending_approval",
    },
  );
  return { ok: true };
}

/* ── Mig 222 — clear the whole royalty ledger, with a 48h undo ────
 *
 * Daksh + his dad wanted one button that empties a vendor's royalty
 * points, received and paid together, so the net reads 0 and both
 * lists read empty — then a developer-only way to put it all back
 * for two days.
 *
 * It is a HIDE, not a delete. Mig 051 set this table's ground rules
 * and "soft-cancel only, no hard delete" was one of them; nothing
 * here removes a row. A wipe stamps every live entry with a shared
 * batch id, and every read of the ledger filters those out — so the
 * owner genuinely sees an empty tab while the values sit safely in
 * the table. Both the wipe and the recovery write the vendor, the
 * actor, the entry count and the cleared net balance to audit_logs.
 *
 * After 48h the rows stay stamped and hidden; only the button goes
 * away. Recovering later is a developer + SQL job on purpose.
 */

/** Every vendor that has royalty points, with its net — the left-hand
 *  list of the Royalty Vendors browser (Aug 2026, Daksh for his dad).
 *
 *  Why it exists: to look at one vendor's points the owner had to open
 *  Finance → that vendor → private data → passphrase, and repeat the
 *  whole walk for the next vendor. This returns the whole list once so
 *  the browser can switch vendors with a click and no re-prompt.
 *
 *  Gated exactly like the rest of the royalty surface: the same
 *  passphrase that unlocks a vendor's royalty tab, verified here so a
 *  page that never shows a vendor cannot enumerate them either.
 */
export async function listRoyaltyVendorsAction(
  formData: FormData,
): Promise<
  | { ok: true; vendors: Array<{ id: string; name: string; net: number; received: number; given: number; entryCount: number; lastEntryAt: string | null }> }
  | { ok: false; error: string }
> {
  const { profile } = await requireAuth();
  if (profile.role !== "owner" && profile.role !== "developer") {
    return { ok: false, error: "Only owner / developer." };
  }
  const plain = String(formData.get("passphrase") || "");
  const row = await readPassphraseRow();
  if (!row || row.hash === null) return { ok: false, error: "Passphrase has not been set yet." };
  const { verifyPassphrase } = await import("@/lib/private-notes");
  if (!verifyPassphrase(plain, row.salt, row.hash)) {
    return { ok: false, error: "Incorrect passphrase." };
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("vendor_royalty_entries")
    .select("bill_vendor_id, amount, entry_type, status, cancelled_at, entry_date, created_at, bill_vendors!inner(name)")
    .eq("status", "approved")
    .is("cancelled_at", null)
    .is("wiped_at", null)
    .limit(20000);
  if (error) return { ok: false, error: error.message };

  type Row = {
    bill_vendor_id: string; amount: number | string; entry_type: string;
    entry_date: string | null; created_at: string;
    bill_vendors: { name: string } | { name: string }[] | null;
  };
  const byVendor = new Map<string, { id: string; name: string; received: number; given: number; entryCount: number; lastEntryAt: string | null }>();
  for (const r of (data ?? []) as Row[]) {
    const nameRaw = Array.isArray(r.bill_vendors) ? r.bill_vendors[0]?.name : r.bill_vendors?.name;
    let g = byVendor.get(r.bill_vendor_id);
    if (!g) {
      g = { id: r.bill_vendor_id, name: nameRaw ?? "(unnamed)", received: 0, given: 0, entryCount: 0, lastEntryAt: null };
      byVendor.set(r.bill_vendor_id, g);
    }
    const v = Number(r.amount);
    if (r.entry_type === "received") g.received += v;
    else if (r.entry_type === "given") g.given += v;
    g.entryCount += 1;
    const when = r.entry_date ?? r.created_at;
    if (when && (!g.lastEntryAt || when > g.lastEntryAt)) g.lastEntryAt = when;
  }

  const vendors = [...byVendor.values()]
    // Same convention as the vendor tab: net = paid − received.
    .map((g) => ({ ...g, net: g.given - g.received }))
    .sort((a, b) => a.name.localeCompare(b.name));

  void logAudit(profile.id, "royalty_vendor_browser_viewed", "bill_vendor", "all", {
    vendor_count: vendors.length,
  });

  return { ok: true, vendors };
}

/** Hard-delete every wiped batch whose 48h undo window has closed.
 *
 *  Daksh's call (Aug 2026), revising the mig-051 "no hard delete"
 *  rule for this one path: once the developer can no longer bring a
 *  cleared ledger back, the rows should go for real rather than sit
 *  hidden forever. Standard trash-can lifecycle — hide, undo window,
 *  purge.
 *
 *  The audit_logs entry written by the wipe SURVIVES the purge: it
 *  records the vendor, the actor, the entry count and the cleared
 *  net balance. So the values go, but the fact that a clear happened
 *  and what it was worth stays on the record. That costs nothing
 *  against the intent and is what keeps this defensible later.
 *
 *  Runs lazily (any read of a vendor's ledger sweeps that vendor) and
 *  from the nightly cron (sweeps everyone), so the data goes whether
 *  or not anyone visits the page.
 *
 *  @param vendorId scope to one vendor, or omit to sweep all.
 */
export async function purgeExpiredRoyaltyWipes(
  vendorId?: string,
): Promise<{ purged: number; batches: number }> {
  const admin = createAdminSupabaseClient();
  const cutoff = new Date(Date.now() - ROYALTY_WIPE_UNDO_MS).toISOString();

  let q = admin
    .from("vendor_royalty_entries")
    .select("id, bill_vendor_id, wipe_batch_id, amount, entry_type, status, cancelled_at")
    .not("wiped_at", "is", null)
    .lt("wiped_at", cutoff);
  if (vendorId) q = q.eq("bill_vendor_id", vendorId);
  const { data, error } = await q.limit(5000);
  if (error || !data || data.length === 0) return { purged: 0, batches: 0 };

  const rows = data as Array<{
    id: string; bill_vendor_id: string; wipe_batch_id: string;
    amount: number | string; entry_type: string; status: string; cancelled_at: string | null;
  }>;

  // Group by batch so the audit line for each purge carries the same
  // shape as the wipe that created it.
  const byBatch = new Map<string, { vendorId: string; ids: string[]; received: number; given: number }>();
  for (const r of rows) {
    let g = byBatch.get(r.wipe_batch_id);
    if (!g) { g = { vendorId: r.bill_vendor_id, ids: [], received: 0, given: 0 }; byBatch.set(r.wipe_batch_id, g); }
    g.ids.push(r.id);
    if (!r.cancelled_at && r.status === "approved") {
      const v = Number(r.amount);
      if (r.entry_type === "received") g.received += v;
      else if (r.entry_type === "given") g.given += v;
    }
  }

  let purged = 0;
  for (const [batchId, g] of byBatch) {
    const { data: gone, error: delErr } = await admin
      .from("vendor_royalty_entries")
      .delete()
      // Re-assert the window on the DELETE itself — never trust the
      // read above to still be true by the time we get here.
      .in("id", g.ids)
      .not("wiped_at", "is", null)
      .lt("wiped_at", cutoff)
      .select("id");
    if (delErr) continue;
    const n = (gone ?? []).length;
    purged += n;
    if (n > 0) {
      // Written straight through rather than via logAudit: the purge
      // has no human actor when the cron runs it, and audit_logs
      // .user_id is nullable for exactly that case.
      await admin.from("audit_logs").insert({
        user_id: null,
        action: "vendor_royalty_wipe_purged",
        entity_type: "bill_vendor",
        entity_id: g.vendorId,
        details: {
          batch_id: batchId,
          entry_count: n,
          cleared_received: g.received,
          cleared_given: g.given,
          cleared_net_balance: g.given - g.received,
          note: "48h recovery window closed — entries permanently deleted. This audit line is the surviving record of what was cleared.",
        },
      });
    }
  }
  return { purged, batches: byBatch.size };
}

/** Everything the UI needs to decide whether to offer a recover
 *  button: the most recent wipe for this vendor, if it is still
 *  inside the undo window. Developer only — the owner is not shown
 *  that a wipe ever happened. */
export async function getVendorRoyaltyWipeStatusAction(
  formData: FormData,
): Promise<
  | { ok: true; batch: null }
  | { ok: true; batch: { batchId: string; entryCount: number; wipedAt: string; expiresAt: string; wipedByName: string | null } }
  | { ok: false; error: string }
> {
  const { profile } = await requireAuth();
  // Deliberately developer-only. Dad presses the button; only Daksh
  // can undo it, which is the whole point of the two-key design.
  if (profile.role !== "developer") return { ok: true, batch: null };

  const vendorId = String(formData.get("vendor_id") || "").trim();
  if (!vendorId) return { ok: false, error: "Missing vendor_id." };

  const admin = createAdminSupabaseClient();
  await purgeExpiredRoyaltyWipes(vendorId);
  const since = new Date(Date.now() - ROYALTY_WIPE_UNDO_MS).toISOString();
  const { data, error } = await admin
    .from("vendor_royalty_entries")
    .select("wipe_batch_id, wiped_at, wiped_by")
    .eq("bill_vendor_id", vendorId)
    .not("wiped_at", "is", null)
    .gte("wiped_at", since)
    .order("wiped_at", { ascending: false })
    .limit(500);
  if (error) return { ok: false, error: error.message };

  const rows = (data ?? []) as Array<{ wipe_batch_id: string; wiped_at: string; wiped_by: string | null }>;
  if (rows.length === 0) return { ok: true, batch: null };

  // Newest batch only — an older one inside the window stays put.
  const newest = rows[0];
  const inBatch = rows.filter((r) => r.wipe_batch_id === newest.wipe_batch_id);

  let wipedByName: string | null = null;
  if (newest.wiped_by) {
    const { data: prof } = await admin
      .from("profiles")
      .select("full_name")
      .eq("id", newest.wiped_by)
      .maybeSingle();
    wipedByName = (prof as { full_name: string | null } | null)?.full_name ?? null;
  }

  return {
    ok: true,
    batch: {
      batchId: newest.wipe_batch_id,
      entryCount: inBatch.length,
      wipedAt: newest.wiped_at,
      expiresAt: new Date(new Date(newest.wiped_at).getTime() + ROYALTY_WIPE_UNDO_MS).toISOString(),
      wipedByName,
    },
  };
}

/** Hide every live royalty entry for one vendor under a fresh batch
 *  id. Owner / developer only, behind the same passphrase as the
 *  rest of the tab — the two on-screen confirmations are the UI's
 *  job, this is the server's. */
export async function wipeVendorRoyaltyAction(
  formData: FormData,
): Promise<ActionResult & { wipedCount?: number }> {
  const { profile } = await requireAuth();
  // Same gate as cancelling a single entry: five hands may add, only
  // two may remove.
  if (profile.role !== "developer" && profile.role !== "owner") {
    return { ok: false, error: "Only developer or owner can clear the royalty ledger." };
  }

  const vendorId = String(formData.get("vendor_id") || "").trim();
  const plain = String(formData.get("passphrase") || "");
  if (!vendorId) return { ok: false, error: "Missing vendor_id." };

  const row = await readPassphraseRow();
  if (!row || row.hash === null) return { ok: false, error: "Passphrase has not been set yet." };
  const { verifyPassphrase } = await import("@/lib/private-notes");
  if (!verifyPassphrase(plain, row.salt, row.hash)) {
    return { ok: false, error: "Incorrect passphrase." };
  }

  const admin = createAdminSupabaseClient();

  // Read first so the audit entry can record exactly what was cleared
  // — a count alone would not let anyone reconstruct the balance.
  const { data: live, error: readErr } = await admin
    .from("vendor_royalty_entries")
    .select("id, amount, entry_type, status, cancelled_at")
    .eq("bill_vendor_id", vendorId)
    .is("wiped_at", null);
  if (readErr) return { ok: false, error: readErr.message };
  const liveRows = (live ?? []) as Array<{
    id: string; amount: number | string; entry_type: string; status: string; cancelled_at: string | null;
  }>;
  if (liveRows.length === 0) {
    return { ok: false, error: "Nothing to clear — this vendor has no royalty entries." };
  }

  let received = 0;
  let given = 0;
  for (const r of liveRows) {
    if (r.cancelled_at || r.status !== "approved") continue;
    const v = Number(r.amount);
    if (r.entry_type === "received") received += v;
    else if (r.entry_type === "given") given += v;
  }

  const batchId = crypto.randomUUID();
  const now = new Date().toISOString();
  const { data: updated, error: updErr } = await admin
    .from("vendor_royalty_entries")
    .update({ wiped_at: now, wiped_by: profile.id, wipe_batch_id: batchId })
    .eq("bill_vendor_id", vendorId)
    .is("wiped_at", null)
    .select("id");
  if (updErr) return { ok: false, error: updErr.message };
  const wipedCount = (updated ?? []).length;
  if (wipedCount === 0) {
    return { ok: false, error: "Nothing was cleared — someone may have cleared it a moment ago. Reopen and check." };
  }

  await logAudit(profile.id, "vendor_royalty_wiped", "bill_vendor", vendorId, {
    batch_id: batchId,
    entry_count: wipedCount,
    cleared_received: received,
    cleared_given: given,
    cleared_net_balance: given - received,
    recoverable_until: new Date(Date.now() + ROYALTY_WIPE_UNDO_MS).toISOString(),
    note: "Entries hidden and recoverable by the developer for 48h; permanently deleted after that. This audit line survives the purge and is the lasting record of what was cleared.",
  });
  await refreshAccountsPaths();
  return { ok: true, wipedCount };
}

/** Put one wiped batch back. Developer only, inside the 48h window. */
export async function recoverVendorRoyaltyWipeAction(
  formData: FormData,
): Promise<ActionResult & { restoredCount?: number }> {
  const { profile } = await requireAuth();
  if (profile.role !== "developer") {
    return { ok: false, error: "Only the developer can restore a cleared royalty ledger." };
  }

  const vendorId = String(formData.get("vendor_id") || "").trim();
  const batchId = String(formData.get("batch_id") || "").trim();
  const plain = String(formData.get("passphrase") || "");
  if (!vendorId || !batchId) return { ok: false, error: "Missing vendor_id or batch_id." };

  const row = await readPassphraseRow();
  if (!row || row.hash === null) return { ok: false, error: "Passphrase has not been set yet." };
  const { verifyPassphrase } = await import("@/lib/private-notes");
  if (!verifyPassphrase(plain, row.salt, row.hash)) {
    return { ok: false, error: "Incorrect passphrase." };
  }

  const admin = createAdminSupabaseClient();
  const since = new Date(Date.now() - ROYALTY_WIPE_UNDO_MS).toISOString();
  const { data: restored, error: updErr } = await admin
    .from("vendor_royalty_entries")
    .update({ wiped_at: null, wiped_by: null, wipe_batch_id: null })
    .eq("bill_vendor_id", vendorId)
    .eq("wipe_batch_id", batchId)
    // The window is enforced HERE, not just in the UI — a stale page
    // must not be able to restore a batch whose 48h has run out.
    .gte("wiped_at", since)
    .select("id");
  if (updErr) return { ok: false, error: updErr.message };
  const restoredCount = (restored ?? []).length;
  if (restoredCount === 0) {
    return { ok: false, error: "Nothing restored — the 48-hour window has passed, or this batch was already restored." };
  }

  await logAudit(profile.id, "vendor_royalty_wipe_recovered", "bill_vendor", vendorId, {
    batch_id: batchId,
    entry_count: restoredCount,
  });
  await refreshAccountsPaths();
  return { ok: true, restoredCount };
}

export async function cancelVendorRoyaltyEntryAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  // Mig 061 follow-on (Daksh): adding a royalty entry is open to
  // everyone with private-notes access (dev / owner / accountant /
  // accountant_star / crosscheck) — five hands enter; but DELETING
  // a posted entry is dev / owner only. Otherwise a careless cancel
  // erases another person's record. Cancelled rows still sit on the
  // audit log either way.
  if (profile.role !== "developer" && profile.role !== "owner") {
    return {
      ok: false,
      error: "Only developer or owner can cancel a royalty entry.",
    };
  }
  const entryId = String(formData.get("entry_id") || "").trim();
  const reason = String(formData.get("cancel_reason") || "").trim() || null;
  const plain = String(formData.get("passphrase") || "");
  if (!entryId) return { ok: false, error: "Missing entry_id." };

  const row = await readPassphraseRow();
  if (!row || row.hash === null) {
    return { ok: false, error: "Passphrase has not been set yet." };
  }
  const { verifyPassphrase } = await import("@/lib/private-notes");
  if (!verifyPassphrase(plain, row.salt, row.hash)) {
    return { ok: false, error: "Incorrect passphrase." };
  }

  const admin = createAdminSupabaseClient();
  // Fetch prior values for the audit row before cancelling.
  const { data: prior } = await admin
    .from("vendor_royalty_entries")
    .select("bill_vendor_id, amount, entry_type, cancelled_at, wiped_at")
    .eq("id", entryId)
    .maybeSingle();
  if (!prior) return { ok: false, error: "Entry not found." };
  if ((prior as { wiped_at?: string | null }).wiped_at) {
    // Mig 222 — the ledger was cleared out from under this screen.
    return { ok: false, error: "This ledger was cleared. Reopen the vendor to see the current entries." };
  }
  if ((prior as { cancelled_at?: string | null }).cancelled_at) {
    return { ok: false, error: "Entry is already cancelled." };
  }

  const now = new Date().toISOString();
  const { error } = await admin
    .from("vendor_royalty_entries")
    .update({
      cancelled_at: now,
      cancelled_by: profile.id,
      cancel_reason: reason,
    })
    .eq("id", entryId);
  if (error) return { ok: false, error: error.message };

  void logAudit(
    profile.id,
    "vendor_royalty_entry_cancelled",
    "bill_vendor",
    (prior as { bill_vendor_id: string }).bill_vendor_id,
    {
      entry_id: entryId,
      amount: Number((prior as { amount: number }).amount),
      entry_type: (prior as { entry_type: string }).entry_type,
      reason,
    },
  );
  return { ok: true };
}

// ══════════════════════════════════════════════════════════════════
// Mig 064 — Royalty owner approval gate
// ══════════════════════════════════════════════════════════════════
//
// Non-owner additions (accountant / accountant_star / crosscheck)
// land in `status='pending_approval'`. Owner views the queue from
// the Tasks pill — after entering the ROYALTY_APPROVAL_PASSPHRASE
// ("125500") — and approves or rejects each entry. Approved =
// status flips to 'approved' + counts toward net balance. Rejected
// = soft-cancel with cancel_reason='owner_rejected' so the audit
// trail records who killed it and when.

/**
 * Daksh May 2026 — cross-vendor royalty summary for the owner /
 * developer dashboard peek. Aggregates approved entries by day,
 * week, or month within a date range. Used by /accounts/royalty-
 * summary so dad can scan a single screen instead of opening
 * every vendor's private-notes panel one-by-one.
 *
 * Gating: owner/developer only + ROYALTY_APPROVAL_PASSPHRASE
 * (same 125500 used by the approval queue). Only approved entries
 * count — pending + rejected are ignored. cancelled_at IS NULL so
 * soft-cancelled rows drop out too.
 *
 * entry_date is the source of truth (mig 068). Falls back to
 * created_at::date for legacy rows where entry_date is NULL.
 */
export async function getRoyaltySummaryAction(
  formData: FormData,
): Promise<
  | {
      ok: true;
      buckets: Array<{
        /** Bucket key — YYYY-MM-DD for day, YYYY-Www for week,
         *  YYYY-MM for month. */
        key: string;
        /** Human label — e.g. "Fri 22 May 2026", "Week 21", "May 2026". */
        label: string;
        /** Actual first / last entry date (ISO) that landed in this
         *  bucket. Lets the week/month rows show the real dates the
         *  entries fall on. */
        rangeStart: string;
        rangeEnd: string;
        received: number;
        given: number;
        net: number;
        entryCount: number;
        /** Per-vendor breakdown for THIS bucket. Sorted by net
         *  magnitude desc so the biggest movers float to the top. */
        vendors: Array<{
          id: string;
          name: string;
          received: number;
          given: number;
          net: number;
          entryCount: number;
          /** First / last entry date for THIS vendor inside THIS
           *  bucket — powers the Date column on the sub-rows. */
          firstDate: string;
          lastDate: string;
        }>;
      }>;
      totals: {
        received: number;
        given: number;
        net: number;
        entryCount: number;
      };
      /** Per-vendor totals across the WHOLE range — separate from
       *  the per-bucket breakdown so dad can see "this month: vendor
       *  A net +X, vendor B net -Y" at a glance. */
      vendors: Array<{
        id: string;
        name: string;
        received: number;
        given: number;
        net: number;
        entryCount: number;
        /** First / last entry date across the whole range — powers
         *  the Date column on the per-vendor table. */
        firstDate: string;
        lastDate: string;
        /** The vendor's individual approved entries in the range —
         *  date + direction + amount, sorted chronologically. Lets
         *  the Per-vendor table show exactly WHEN each entry
         *  happened (Daksh, Aug 2026). Only populated on this
         *  range-wide list, not on per-bucket breakdowns. */
        entries: Array<{
          date: string;
          type: "received" | "given";
          amount: number;
        }>;
      }>;
    }
  | { ok: false; error: string }
> {
  const { profile } = await requireAuth();
  if (profile.role !== "owner" && profile.role !== "developer") {
    return { ok: false, error: "Only owner / developer." };
  }
  const passphrase = String(formData.get("passphrase") || "");
  if (passphrase !== ROYALTY_APPROVAL_PASSPHRASE) {
    return { ok: false, error: "Incorrect summary passphrase." };
  }

  const fromDate = String(formData.get("from_date") || "").trim();
  const toDate = String(formData.get("to_date") || "").trim();
  const granularityRaw = String(formData.get("granularity") || "day").trim();
  const granularity: "day" | "week" | "month" =
    granularityRaw === "week" || granularityRaw === "month"
      ? granularityRaw
      : "day";

  // Validate dates with the same shape guard used by bill_date.
  // Empty fromDate / toDate mean "no bound on that side" — open
  // range; the summary defaults the picker to current month but
  // a user can clear it for an unbounded query.
  function validateDate(s: string): string | null {
    if (!s) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "Date must be YYYY-MM-DD.";
    const y = parseInt(s.slice(0, 4), 10);
    const ny = new Date().getFullYear() + 1;
    if (y < 2015 || y > ny) return `Date year ${y} looks wrong.`;
    return null;
  }
  const fromErr = validateDate(fromDate);
  if (fromErr) return { ok: false, error: `From date: ${fromErr}` };
  const toErr = validateDate(toDate);
  if (toErr) return { ok: false, error: `To date: ${toErr}` };

  const admin = createAdminSupabaseClient();
  let q = admin
    .from("vendor_royalty_entries")
    .select(
      "amount, entry_type, entry_date, created_at, bill_vendor_id, bill_vendors!inner(name)",
    )
    .eq("status", "approved")
    .is("cancelled_at", null)
    .is("wiped_at", null);
  if (fromDate) {
    // Match rows where the effective bucket date (entry_date or
    // created_at) is >= fromDate. Supabase can't OR across columns
    // easily without .or(), so use the conservative approach: if
    // entry_date is set, filter by it; if not, by created_at. Use
    // .or() with the postgrest syntax.
    q = q.or(
      `and(entry_date.gte.${fromDate}),and(entry_date.is.null,created_at.gte.${fromDate}T00:00:00.000Z)`,
    );
  }
  if (toDate) {
    q = q.or(
      `and(entry_date.lte.${toDate}),and(entry_date.is.null,created_at.lte.${toDate}T23:59:59.999Z)`,
    );
  }
  q = q.limit(5000); // hard cap so an unbounded query can't OOM.

  const { data, error } = await q;
  if (error) return { ok: false, error: error.message };

  type Row = {
    amount: number;
    entry_type: "received" | "given";
    entry_date: string | null;
    created_at: string;
    bill_vendor_id: string;
    bill_vendors: { name: string } | { name: string }[] | null;
  };

  // Bucket key per granularity. The "label" is a human-readable
  // version for the table column. Week labels use ISO week numbers
  // ("Week 21") with the Mon-Sun span attached for context.
  function keyAndLabel(iso: string): { key: string; label: string } {
    const d = new Date(`${iso}T00:00:00+05:30`);
    if (granularity === "day") {
      const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
      const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
      return {
        key: iso,
        label: `${dow} ${d.getDate()} ${month} ${d.getFullYear()}`,
      };
    }
    if (granularity === "month") {
      const month = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][d.getMonth()];
      return {
        key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
        label: `${month} ${d.getFullYear()}`,
      };
    }
    // Week — ISO week number. Anchor to Monday of the week.
    const tmp = new Date(d);
    // JS getDay: 0=Sun, 1=Mon. Convert so Mon=0.
    const dayMonFirst = (tmp.getDay() + 6) % 7;
    tmp.setDate(tmp.getDate() - dayMonFirst);
    const monday = new Date(tmp);
    const sunday = new Date(tmp);
    sunday.setDate(monday.getDate() + 6);
    // ISO week computation
    const target = new Date(Date.UTC(monday.getFullYear(), monday.getMonth(), monday.getDate()));
    const dayNum = (target.getUTCDay() + 6) % 7;
    target.setUTCDate(target.getUTCDate() - dayNum + 3);
    const firstThursday = target.getTime();
    target.setUTCMonth(0, 1);
    if (target.getUTCDay() !== 4) {
      target.setUTCMonth(0, 1 + ((4 - target.getUTCDay()) + 7) % 7);
    }
    const weekNum =
      1 + Math.ceil((firstThursday - target.getTime()) / 604800000);
    // Label is just the week number; the actual entry date range is
    // shown as a secondary line on the row (from rangeStart/rangeEnd).
    void sunday;
    return {
      key: `${monday.getFullYear()}-W${String(weekNum).padStart(2, "0")}`,
      label: `Week ${weekNum}`,
    };
  }

  type VendorTally = {
    id: string;
    name: string;
    received: number;
    given: number;
    entryCount: number;
    /** Real span of this vendor's entries within whatever scope the
     *  tally covers (a single bucket, or the whole range). */
    firstIso: string;
    lastIso: string;
    /** Individual entries (date + direction + amount). Collected only
     *  on the overall per-vendor tally — bucket-level tallies skip it
     *  to keep the payload lean. */
    entries?: Array<{
      date: string;
      type: "received" | "given";
      amount: number;
    }>;
  };
  const bucketMap = new Map<
    string,
    {
      label: string;
      firstIso: string;
      lastIso: string;
      received: number;
      given: number;
      entryCount: number;
      vendorMap: Map<string, VendorTally>;
    }
  >();
  // Whole-range per-vendor totals — independent of bucketing, so
  // each vendor appears once with their net across the entire
  // selected period.
  const overallVendorMap = new Map<string, VendorTally>();

  const rows = (data ?? []) as Row[];
  for (const r of rows) {
    const iso = r.entry_date ?? r.created_at.slice(0, 10);
    const { key, label } = keyAndLabel(iso);
    const bucket =
      bucketMap.get(key) ??
      {
        label,
        firstIso: iso,
        lastIso: iso,
        received: 0,
        given: 0,
        entryCount: 0,
        vendorMap: new Map<string, VendorTally>(),
      };
    // ISO date strings compare chronologically — track the real span.
    if (iso < bucket.firstIso) bucket.firstIso = iso;
    if (iso > bucket.lastIso) bucket.lastIso = iso;
    const amt = Number(r.amount) || 0;
    if (r.entry_type === "received") bucket.received += amt;
    else bucket.given += amt;
    bucket.entryCount += 1;

    const vendorEmbed = Array.isArray(r.bill_vendors)
      ? r.bill_vendors[0] ?? null
      : r.bill_vendors;
    const vendorName = vendorEmbed?.name ?? "(unknown vendor)";

    // Bucket-level vendor tally
    const bv =
      bucket.vendorMap.get(r.bill_vendor_id) ?? {
        id: r.bill_vendor_id,
        name: vendorName,
        received: 0,
        given: 0,
        entryCount: 0,
        firstIso: iso,
        lastIso: iso,
      };
    if (r.entry_type === "received") bv.received += amt;
    else bv.given += amt;
    bv.entryCount += 1;
    if (iso < bv.firstIso) bv.firstIso = iso;
    if (iso > bv.lastIso) bv.lastIso = iso;
    bucket.vendorMap.set(r.bill_vendor_id, bv);

    // Overall vendor tally
    const ov =
      overallVendorMap.get(r.bill_vendor_id) ?? {
        id: r.bill_vendor_id,
        name: vendorName,
        received: 0,
        given: 0,
        entryCount: 0,
        firstIso: iso,
        lastIso: iso,
      };
    if (r.entry_type === "received") ov.received += amt;
    else ov.given += amt;
    ov.entryCount += 1;
    if (iso < ov.firstIso) ov.firstIso = iso;
    if (iso > ov.lastIso) ov.lastIso = iso;
    (ov.entries ??= []).push({ date: iso, type: r.entry_type, amount: amt });
    overallVendorMap.set(r.bill_vendor_id, ov);

    bucketMap.set(key, bucket);
  }

  function shapeVendors(m: Map<string, VendorTally>) {
    return [...m.values()]
      .map((v) => ({
        id: v.id,
        name: v.name,
        received: v.received,
        given: v.given,
        net: v.given - v.received,
        entryCount: v.entryCount,
        firstDate: v.firstIso,
        lastDate: v.lastIso,
        // Chronological — oldest first, so the expanded list reads
        // top-to-bottom like a passbook. Bucket tallies have none.
        entries: (v.entries ?? [])
          .slice()
          .sort((a, b) => a.date.localeCompare(b.date)),
      }))
      // Biggest movers first (by abs net), so dad's eye lands on
      // the vendors that matter; ties broken by name for stability.
      .sort(
        (a, b) =>
          Math.abs(b.net) - Math.abs(a.net) || a.name.localeCompare(b.name),
      );
  }

  // Sort buckets by key (which sorts chronologically because of
  // the ISO format on all three granularities).
  const buckets = [...bucketMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, b]) => ({
      key,
      label: b.label,
      rangeStart: b.firstIso,
      rangeEnd: b.lastIso,
      received: b.received,
      given: b.given,
      // Net = given - received. Positive means we paid out more
      // (royalty points flowed FROM us TO vendors). Same
      // convention as the per-vendor net balance display.
      net: b.given - b.received,
      entryCount: b.entryCount,
      vendors: shapeVendors(b.vendorMap),
    }));

  const totals = buckets.reduce(
    (acc, b) => ({
      received: acc.received + b.received,
      given: acc.given + b.given,
      net: acc.net + b.net,
      entryCount: acc.entryCount + b.entryCount,
    }),
    { received: 0, given: 0, net: 0, entryCount: 0 },
  );

  const vendors = shapeVendors(overallVendorMap);

  void logAudit(
    profile.id,
    "royalty_summary_viewed",
    "bill_vendor",
    "",
    {
      from_date: fromDate || null,
      to_date: toDate || null,
      granularity,
      buckets: buckets.length,
      total_entries: totals.entryCount,
    },
  );

  return { ok: true, buckets, totals, vendors };
}

/** List every pending royalty entry across all vendors. Owner /
 *  developer only; passphrase 125500 required. */
export async function listPendingRoyaltyEntriesAction(
  formData: FormData,
): Promise<
  | {
      ok: true;
      entries: Array<{
        id: string;
        billVendorId: string;
        vendorName: string;
        amount: number;
        entryType: "received" | "given";
        description: string | null;
        // Mig 068 — business date the entry represents. NULL on
        // legacy rows; the queue UI falls back to createdAt for those.
        entryDate: string | null;
        createdAt: string;
        createdByName: string | null;
        signature: string | null;
      }>;
    }
  | { ok: false; error: string }
> {
  const { profile } = await requireAuth();
  if (profile.role !== "owner" && profile.role !== "developer") {
    return { ok: false, error: "Only owner / developer." };
  }
  const passphrase = String(formData.get("passphrase") || "");
  if (passphrase !== ROYALTY_APPROVAL_PASSPHRASE) {
    return { ok: false, error: "Incorrect approval passphrase." };
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("vendor_royalty_entries")
    .select(
      "id, bill_vendor_id, amount, entry_type, description, entry_date, created_at, created_by, bill_vendors!inner(name)",
    )
    .eq("status", "pending_approval")
    .is("cancelled_at", null)
    .is("wiped_at", null)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) return { ok: false, error: error.message };

  type Row = {
    id: string;
    bill_vendor_id: string;
    amount: number;
    entry_type: "received" | "given";
    description: string | null;
    // Mig 068 — business date the entry represents. NULL on legacy
    // rows; the approval-queue UI falls back to created_at for display.
    entry_date: string | null;
    created_at: string;
    created_by: string | null;
    bill_vendors: { name: string } | { name: string }[] | null;
  };
  const rows = (data ?? []) as unknown as Row[];

  // Resolve creator names
  const creatorIds = new Set<string>();
  for (const r of rows) if (r.created_by) creatorIds.add(r.created_by);
  const profilesMap = new Map<string, string>();
  if (creatorIds.size > 0) {
    const { data: profs } = await admin
      .from("profiles")
      .select("id, full_name")
      .in("id", Array.from(creatorIds));
    for (const p of (profs ?? []) as Array<{ id: string; full_name: string | null }>) {
      if (p.full_name) profilesMap.set(p.id, p.full_name);
    }
  }

  // Signatures (mig 175) — best-effort SEPARATE fetch so a pre-migration schema
  // (no signature_data column yet) can't break the whole approval queue.
  const sigById = new Map<string, string>();
  {
    const ids = rows.map((r) => r.id);
    if (ids.length) {
      const { data: sigs, error: sigErr } = await admin
        .from("vendor_royalty_entries")
        .select("id, signature_data")
        .in("id", ids);
      if (!sigErr) {
        for (const s of (sigs ?? []) as Array<{ id: string; signature_data: string | null }>) {
          if (s.signature_data) sigById.set(s.id, s.signature_data);
        }
      }
    }
  }

  void logAudit(
    profile.id,
    "royalty_approval_queue_viewed",
    "bill_vendor",
    // Queue view isn't scoped to a single vendor — use empty string
    // as a sentinel so the audit row still lands cleanly.
    "",
    { row_count: rows.length },
  );

  return {
    ok: true,
    entries: rows.map((r) => {
      const vendor = Array.isArray(r.bill_vendors)
        ? r.bill_vendors[0] ?? null
        : r.bill_vendors;
      return {
        id: r.id,
        billVendorId: r.bill_vendor_id,
        vendorName: vendor?.name ?? "—",
        amount: Number(r.amount),
        entryType: r.entry_type,
        description: r.description,
        entryDate: r.entry_date,
        createdAt: r.created_at,
        createdByName: r.created_by ? profilesMap.get(r.created_by) ?? null : null,
        signature: sigById.get(r.id) ?? null,
      };
    }),
  };
}

/** Count pending royalty approvals — drives the Tasks-pill badge.
 *  Owner / developer only (returns 0 for everyone else so the
 *  layout's badge fetch stays silent for the wrong role). */
export async function countPendingRoyaltyApprovalsAction(): Promise<number> {
  const { profile } = await requireAuth();
  if (profile.role !== "owner" && profile.role !== "developer") {
    return 0;
  }
  const admin = createAdminSupabaseClient();
  const { count } = await admin
    .from("vendor_royalty_entries")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending_approval")
    .is("cancelled_at", null)
    .is("wiped_at", null);
  return count ?? 0;
}

/** Approve one pending royalty entry. Owner / developer only. The
 *  caller is assumed to have already passed the approval passphrase
 *  gate on the queue page — re-checking it on every approve click
 *  would be excessive. */
export async function approveRoyaltyEntryAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (profile.role !== "owner" && profile.role !== "developer") {
    return { ok: false, error: "Only owner / developer." };
  }
  const entryId = String(formData.get("entry_id") || "").trim();
  if (!entryId) return { ok: false, error: "Missing entry_id." };

  const admin = createAdminSupabaseClient();
  // Load current row so we can refuse approving something that's
  // already approved / rejected / cancelled.
  const { data: prior } = await admin
    .from("vendor_royalty_entries")
    .select("id, bill_vendor_id, amount, entry_type, status, cancelled_at, wiped_at")
    .eq("id", entryId)
    .maybeSingle();
  if (!prior) return { ok: false, error: "Entry not found." };
  if ((prior as { wiped_at?: string | null }).wiped_at) {
    // Mig 222 — a wipe takes pending entries too. Someone holding a
    // stale approval queue must not act on one that is no longer there.
    return { ok: false, error: "That vendor's ledger was cleared — this entry is no longer in the queue." };
  }
  const p = prior as {
    bill_vendor_id: string;
    amount: number;
    entry_type: string;
    status: string;
    cancelled_at: string | null;
  };
  if (p.cancelled_at) return { ok: false, error: "Entry is cancelled." };
  if (p.status !== "pending_approval") {
    return { ok: false, error: `Entry is already ${p.status.replace(/_/g, " ")}.` };
  }

  const now = new Date().toISOString();
  const { error } = await admin
    .from("vendor_royalty_entries")
    .update({
      status: "approved",
      approved_at: now,
      approved_by: profile.id,
    })
    .eq("id", entryId)
    .eq("status", "pending_approval");
  if (error) return { ok: false, error: error.message };

  void logAudit(
    profile.id,
    "vendor_royalty_entry_approved",
    "bill_vendor",
    p.bill_vendor_id,
    {
      entry_id: entryId,
      amount: Number(p.amount),
      entry_type: p.entry_type,
    },
  );
  return { ok: true };
}

/** Reject one pending royalty entry. Soft-cancels the row with
 *  cancel_reason='owner_rejected_pending' so the audit log can
 *  distinguish a rejected pending entry from an ordinary cancel. */
export async function rejectRoyaltyEntryAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (profile.role !== "owner" && profile.role !== "developer") {
    return { ok: false, error: "Only owner / developer." };
  }
  const entryId = String(formData.get("entry_id") || "").trim();
  if (!entryId) return { ok: false, error: "Missing entry_id." };

  const admin = createAdminSupabaseClient();
  const { data: prior } = await admin
    .from("vendor_royalty_entries")
    .select("id, bill_vendor_id, amount, entry_type, status, cancelled_at, wiped_at")
    .eq("id", entryId)
    .maybeSingle();
  if (!prior) return { ok: false, error: "Entry not found." };
  if ((prior as { wiped_at?: string | null }).wiped_at) {
    // Mig 222 — a wipe takes pending entries too. Someone holding a
    // stale approval queue must not act on one that is no longer there.
    return { ok: false, error: "That vendor's ledger was cleared — this entry is no longer in the queue." };
  }
  const p = prior as {
    bill_vendor_id: string;
    amount: number;
    entry_type: string;
    status: string;
    cancelled_at: string | null;
  };
  if (p.cancelled_at) return { ok: false, error: "Entry already cancelled." };
  if (p.status !== "pending_approval") {
    return {
      ok: false,
      error: `Entry is already ${p.status.replace(/_/g, " ")} — cannot reject.`,
    };
  }

  const now = new Date().toISOString();
  const { error } = await admin
    .from("vendor_royalty_entries")
    .update({
      status: "rejected",
      rejected_at: now,
      rejected_by: profile.id,
      // Daksh: "reject means direct delete" — soft-cancel preserves
      // the audit trail without leaking the deleted row into the
      // running totals (status='rejected' + cancelled_at both filter
      // it out of net-balance math).
      cancelled_at: now,
      cancelled_by: profile.id,
      cancel_reason: "owner_rejected_pending",
    })
    .eq("id", entryId)
    .eq("status", "pending_approval");
  if (error) return { ok: false, error: error.message };

  void logAudit(
    profile.id,
    "vendor_royalty_entry_rejected",
    "bill_vendor",
    p.bill_vendor_id,
    {
      entry_id: entryId,
      amount: Number(p.amount),
      entry_type: p.entry_type,
    },
  );
  return { ok: true };
}

// ══════════════════════════════════════════════════════════════════
// Vendor Advance Payment (mig 073, Daksh May 2026)
// ══════════════════════════════════════════════════════════════════
//
// Dad's mental model: vendor demands money before the bill arrives.
// Pay the advance now via the existing propose → confirm → HDFC →
// paid pipeline; the paid advance sits as a vendor credit balance.
// When the real bill arrives later, accountant applies some/all of
// that credit to the bill via a synthetic bill_payments row tagged
// is_advance_application=TRUE. The existing recalc trigger reduces
// the bill's amount_outstanding automatically.

/** Owner records a new vendor advance. Skips submit/approve gate —
 *  owner IS the submitter. Lands at status='proposed' so it rides
 *  the regular Pay Today / HDFC CSV / mark-paid flow. */
export async function recordAdvanceAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canRecordAdvance(profile)) {
    return { ok: false, error: "Only owner / developer can record an advance." };
  }
  const supabase = createAdminSupabaseClient();

  const vendorId = String(formData.get("vendor_id") ?? "").trim();
  const amountRaw = String(formData.get("amount") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim() || null;

  if (!vendorId) return { ok: false, error: "Pick a vendor." };
  const amount = Number(amountRaw);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "Advance amount must be greater than zero." };
  }
  if (!description) {
    return { ok: false, error: "Add a short reason for the advance." };
  }

  // Confirm vendor exists + is active. bill_vendors uses
  // is_active BOOLEAN (mig 028) — NOT an archived_at timestamp.
  const { data: vendor, error: vErr } = await supabase
    .from("bill_vendors")
    .select("id, name, is_active")
    .eq("id", vendorId)
    .maybeSingle();
  if (vErr) return { ok: false, error: vErr.message };
  if (!vendor) return { ok: false, error: "Vendor not found." };
  if ((vendor as { is_active: boolean }).is_active === false) {
    return { ok: false, error: "Vendor is archived." };
  }

  // Allocate the next ADV-N token. We compute it by scanning
  // existing tokens (vendor_advance_token_seq isn't easily callable
  // from PostgREST in a portable way). Concurrent inserts re-try
  // on UNIQUE collision via the safety loop below.
  async function nextToken(): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data: maxRow } = await supabase
        .from("vendor_advances")
        .select("token")
        .like("token", "ADV-%")
        .order("created_at", { ascending: false })
        .limit(100);
      let maxN = 0;
      for (const r of (maxRow ?? []) as Array<{ token: string }>) {
        const m = r.token.match(/^ADV-(\d+)$/);
        if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
      }
      const candidate = `ADV-${maxN + 1 + attempt}`;
      // Probe — does this token already exist? UNIQUE collisions
      // are vanishingly rare in this app (low concurrency) so the
      // probe is correctness insurance, not the hot path.
      const { data: exists } = await supabase
        .from("vendor_advances")
        .select("id")
        .eq("token", candidate)
        .maybeSingle();
      if (!exists) return candidate;
    }
    // Fallback: timestamp-suffixed token — collision-free but uglier.
    return `ADV-${Date.now()}`;
  }
  const token = await nextToken();

  const now = new Date().toISOString();
  const { data: inserted, error: insErr } = await supabase
    .from("vendor_advances")
    .insert({
      token,
      vendor_id: vendorId,
      amount,
      description,
      note,
      status: "proposed",
      proposed_by: profile.id,
      proposed_at: now,
      created_at: now,
      updated_at: now,
    })
    .select("id, token")
    .single();
  if (insErr) return { ok: false, error: insErr.message };

  await logAudit(profile.id, "vendor_advance_recorded", "vendor_advance", inserted.id, {
    token,
    vendor_id: vendorId,
    vendor_name: (vendor as { name: string }).name,
    amount,
    description,
  });

  void notify(
    "vendor_advance_recorded",
    `Advance ${token} for ${(vendor as { name: string }).name} · ₹${amount.toLocaleString("en-IN")}`,
    {
      message: "Awaiting confirmation on Pay Today.",
      entityType: "vendor_advance",
      entityId: inserted.id,
      actorId: profile.id,
      targetRoles: ["owner", "developer", "accountant"],
    },
  );

  await refreshAccountsPaths();
  return { ok: true };
}

/** Owner confirms a proposed advance (mirrors confirmPaymentsAction
 *  but for a single advance row — advances don't batch). */
export async function confirmAdvanceAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canConfirmPayments(profile)) {
    return { ok: false, error: "You can't confirm advances." };
  }
  const supabase = createAdminSupabaseClient();

  const advanceId = String(formData.get("advance_id") ?? "").trim();
  if (!advanceId) return { ok: false, error: "Missing advance id." };

  const now = new Date().toISOString();
  const { data: updated, error } = await supabase
    .from("vendor_advances")
    .update({
      status: "confirmed",
      confirmed_by: profile.id,
      confirmed_at: now,
      updated_at: now,
    })
    .eq("id", advanceId)
    .eq("status", "proposed")
    .select("id, token, vendor_id, amount")
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!updated) {
    return { ok: false, error: "Advance is not in proposed state." };
  }

  await logAudit(profile.id, "vendor_advance_confirmed", "vendor_advance", advanceId, {
    token: (updated as { token: string }).token,
  });
  await refreshAccountsPaths();
  return { ok: true };
}

/** Accountant captures the bank reference + flips advance to paid.
 *  Mirrors markPaymentPaidAction — payment_method + reference are
 *  user-entered after the bank transfer actually goes through. */
export async function markAdvancePaidAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canMarkPaid(profile)) {
    return { ok: false, error: "Only the accountant or a developer can mark advance paid." };
  }
  const supabase = createAdminSupabaseClient();

  const advanceId = String(formData.get("advance_id") ?? "").trim();
  const method = String(formData.get("payment_method") ?? "").trim();
  const reference = String(formData.get("payment_reference") ?? "").trim();
  if (!advanceId) return { ok: false, error: "Missing advance id." };
  if (!method) return { ok: false, error: "Pick a payment method (NEFT / cheque / cash / UPI)." };
  if (!reference) return { ok: false, error: "Enter the payment reference (UTR / cheque no)." };

  const now = new Date().toISOString();
  const { data: updated, error } = await supabase
    .from("vendor_advances")
    .update({
      status: "paid",
      paid_by: profile.id,
      paid_at: now,
      payment_method: method,
      payment_reference: reference,
      updated_at: now,
    })
    .eq("id", advanceId)
    .in("status", ["confirmed", "bank_rejected"])
    .select("id, token, vendor_id, amount")
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!updated) {
    return {
      ok: false,
      error: "Advance is not in confirmed (or bank-rejected) state.",
    };
  }

  await logAudit(profile.id, "vendor_advance_paid", "vendor_advance", advanceId, {
    token: (updated as { token: string }).token,
    payment_method: method,
    payment_reference: reference,
  });

  void notify(
    "vendor_advance_paid",
    `Advance ${(updated as { token: string }).token} paid`,
    {
      message: "Sits as vendor credit until applied to a bill.",
      entityType: "vendor_advance",
      entityId: advanceId,
      actorId: profile.id,
      targetRoles: ["owner", "developer", "accountant"],
    },
  );

  await refreshAccountsPaths();
  return { ok: true };
}

/** Owner cancels a pre-paid advance. After paid, the cancel is
 *  blocked — money has moved, refund must be chased manually + logged
 *  in vendor private notes. */
export async function cancelAdvanceAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canRecordAdvance(profile)) {
    return { ok: false, error: "Only owner / developer can cancel an advance." };
  }
  const supabase = createAdminSupabaseClient();

  const advanceId = String(formData.get("advance_id") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim() || null;
  if (!advanceId) return { ok: false, error: "Missing advance id." };

  // Load to gate-check status.
  const { data: row, error: loadErr } = await supabase
    .from("vendor_advances")
    .select("id, token, status, paid_at")
    .eq("id", advanceId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!row) return { ok: false, error: "Advance not found." };
  const adv = row as { id: string; token: string; status: string; paid_at: string | null };
  if (adv.status === "paid") {
    return {
      ok: false,
      error:
        "Cannot cancel a paid advance — money has already moved. Chase the vendor for a refund and log it in their private notes.",
    };
  }
  if (adv.status === "cancelled") {
    return { ok: false, error: "Advance is already cancelled." };
  }

  const now = new Date().toISOString();
  const { error: updErr } = await supabase
    .from("vendor_advances")
    .update({
      status: "cancelled",
      cancelled_by: profile.id,
      cancelled_at: now,
      cancel_reason: reason,
      updated_at: now,
    })
    .eq("id", advanceId)
    .in("status", ["proposed", "confirmed", "bank_rejected"]);
  if (updErr) return { ok: false, error: updErr.message };

  await logAudit(profile.id, "vendor_advance_cancelled", "vendor_advance", advanceId, {
    token: adv.token,
    reason,
  });
  await refreshAccountsPaths();
  return { ok: true };
}

/** Apply some of a paid vendor advance to a specific bill. Inserts
 *  a tagged synthetic bill_payments row (is_advance_application=TRUE)
 *  + a vendor_advance_applications junction row. The existing
 *  recalc_bill_amount_paid trigger then reduces the bill's
 *  amount_outstanding for free. The synthetic row is filtered out
 *  of HDFC CSV + Final Audit (money already moved when the advance
 *  was paid). */
export async function applyAdvanceToBillAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canApplyAdvanceToBill(profile)) {
    return { ok: false, error: "You can't apply an advance to a bill." };
  }
  const supabase = createAdminSupabaseClient();

  const billId = String(formData.get("bill_id") ?? "").trim();
  const advanceId = String(formData.get("advance_id") ?? "").trim();
  const amountRaw = String(formData.get("amount_applied") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim() || null;
  if (!billId) return { ok: false, error: "Missing bill id." };
  if (!advanceId) return { ok: false, error: "Pick an advance to apply." };
  const amount = Number(amountRaw);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "Amount to apply must be greater than zero." };
  }

  // Load both rows + the already-applied total for the advance.
  const [{ data: bill, error: billErr }, { data: adv, error: advErr }, { data: applied }] =
    await Promise.all([
      supabase
        .from("bills")
        .select("id, token, bill_vendor_id, amount_outstanding, status, cancelled_at")
        .eq("id", billId)
        .maybeSingle(),
      supabase
        .from("vendor_advances")
        .select("id, token, vendor_id, amount, status, cancelled_at")
        .eq("id", advanceId)
        .maybeSingle(),
      supabase
        .from("vendor_advance_applications")
        .select("amount_applied")
        .eq("vendor_advance_id", advanceId)
        .is("unapplied_at", null),
    ]);
  if (billErr) return { ok: false, error: billErr.message };
  if (advErr) return { ok: false, error: advErr.message };
  if (!bill) return { ok: false, error: "Bill not found." };
  if (!adv) return { ok: false, error: "Advance not found." };

  const b = bill as {
    id: string;
    token: string;
    bill_vendor_id: string;
    amount_outstanding: number | string;
    status: string;
    cancelled_at: string | null;
  };
  const a = adv as {
    id: string;
    token: string;
    vendor_id: string;
    amount: number | string;
    status: string;
    cancelled_at: string | null;
  };

  if (b.cancelled_at) return { ok: false, error: "Bill is cancelled." };
  if (b.status === "cancelled" || b.status === "rejected") {
    return { ok: false, error: `Bill is in ${b.status} state.` };
  }
  if (a.status !== "paid" || a.cancelled_at) {
    return { ok: false, error: "Advance is not in paid state." };
  }
  if (a.vendor_id !== b.bill_vendor_id) {
    return {
      ok: false,
      error: "Advance + bill vendor don't match.",
    };
  }

  const outstanding = Number(b.amount_outstanding ?? 0);
  if (outstanding <= 0) {
    return { ok: false, error: "Bill has no outstanding amount to apply against." };
  }

  const totalApplied = (applied ?? []).reduce(
    (s, r) => s + Number((r as { amount_applied: number }).amount_applied ?? 0),
    0,
  );
  const advanceRemaining = Number(a.amount) - totalApplied;
  if (advanceRemaining <= 0.005) {
    return { ok: false, error: "Advance is already fully consumed." };
  }

  // Clamp: can't apply more than (a) what's left on the advance, or
  // (b) what the bill still owes. Either gate fails loud rather
  // than silent-truncating — accountant should see the real numbers.
  if (amount > advanceRemaining + 0.005) {
    return {
      ok: false,
      error: `Can apply at most ₹${advanceRemaining.toLocaleString("en-IN")} from ${a.token} (already applied ₹${totalApplied.toLocaleString("en-IN")}).`,
    };
  }
  if (amount > outstanding + 0.005) {
    return {
      ok: false,
      error: `Bill outstanding is ₹${outstanding.toLocaleString("en-IN")} — can't apply more than that.`,
    };
  }

  const now = new Date().toISOString();

  // 1. Insert the synthetic bill_payments row — arrives PRE-PAID so
  //    no other action tries to propose / confirm / mark-paid it.
  //    payment_method='other' (the only enum value that fits a
  //    non-cash, non-bank-instrument transfer — mig 028 enum is
  //    strict: cash/cheque/neft/rtgs/upi/imps/card/other). The row
  //    is still uniquely identifiable by is_advance_application +
  //    source_advance_id + the 'ADV-LINK:' prefix in
  //    payment_reference, so UI / filters can tell it apart.
  const { data: paymentRow, error: payErr } = await supabase
    .from("bill_payments")
    .insert({
      bill_id: b.id,
      status: "paid",
      proposed_amount: amount,
      paid_amount: amount,
      payment_method: "other",
      payment_reference: `ADV-LINK:${a.token}`,
      payment_note: note,
      proposed_by: profile.id,
      proposed_at: now,
      confirmed_by: profile.id,
      confirmed_at: now,
      paid_by: profile.id,
      paid_at: now,
      is_advance_application: true,
      source_advance_id: a.id,
      updated_at: now,
    })
    .select("id")
    .single();
  if (payErr) return { ok: false, error: payErr.message };

  // 2. Insert the junction row pointing at the synthetic payment.
  //    The DB trigger enforces the application cap as a final guard.
  const { error: appErr } = await supabase
    .from("vendor_advance_applications")
    .insert({
      vendor_advance_id: a.id,
      bill_id: b.id,
      amount_applied: amount,
      payment_row_id: paymentRow.id,
      applied_by: profile.id,
      applied_at: now,
      note,
    });
  if (appErr) {
    // Roll back the payment row if the application insert fails so
    // we don't leave a synthetic payment with no junction record.
    await supabase
      .from("bill_payments")
      .update({
        status: "cancelled",
        cancelled_at: now,
        cancelled_by: profile.id,
        cancel_reason: "advance_application_rollback",
        updated_at: now,
      })
      .eq("id", paymentRow.id);
    return { ok: false, error: appErr.message };
  }

  await logAudit(profile.id, "vendor_advance_applied", "vendor_advance", a.id, {
    advance_token: a.token,
    bill_id: b.id,
    bill_token: b.token,
    amount_applied: amount,
    payment_row_id: paymentRow.id,
  });

  await refreshAccountsPaths();
  return { ok: true };
}

/** Owner reverses a previous application. Soft-cancels the synthetic
 *  payment row (bill outstanding goes back up via the recalc
 *  trigger) AND soft-cancels the junction (frees the credit). */
export async function unapplyAdvanceFromBillAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canUnapplyAdvance(profile)) {
    return {
      ok: false,
      error: "Only owner / developer can reverse an advance application.",
    };
  }
  const supabase = createAdminSupabaseClient();

  const applicationId = String(formData.get("application_id") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim() || null;
  if (!applicationId) return { ok: false, error: "Missing application id." };

  const { data: app, error: loadErr } = await supabase
    .from("vendor_advance_applications")
    .select("id, vendor_advance_id, bill_id, amount_applied, payment_row_id, unapplied_at")
    .eq("id", applicationId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: loadErr.message };
  if (!app) return { ok: false, error: "Application not found." };
  const a = app as {
    id: string;
    vendor_advance_id: string;
    bill_id: string;
    amount_applied: number | string;
    payment_row_id: string;
    unapplied_at: string | null;
  };
  if (a.unapplied_at) {
    return { ok: false, error: "Application is already unapplied." };
  }

  const now = new Date().toISOString();

  // Soft-cancel the synthetic payment row first — the recalc trigger
  // on bill_payments will push bill.amount_outstanding back up by
  // amount_applied (cancelled rows are excluded from amount_paid).
  const { error: payErr } = await supabase
    .from("bill_payments")
    .update({
      status: "cancelled",
      cancelled_at: now,
      cancelled_by: profile.id,
      cancel_reason: reason ?? "advance_application_unapplied",
      updated_at: now,
    })
    .eq("id", a.payment_row_id);
  if (payErr) return { ok: false, error: payErr.message };

  // Then mark the application unapplied so the credit frees up.
  const { error: unapplyErr } = await supabase
    .from("vendor_advance_applications")
    .update({
      unapplied_at: now,
      unapplied_by: profile.id,
      unapply_reason: reason,
    })
    .eq("id", applicationId);
  if (unapplyErr) return { ok: false, error: unapplyErr.message };

  await logAudit(profile.id, "vendor_advance_unapplied", "vendor_advance", a.vendor_advance_id, {
    application_id: a.id,
    bill_id: a.bill_id,
    amount_applied: Number(a.amount_applied),
    reason,
  });
  await refreshAccountsPaths();
  return { ok: true };
}

// Form-action wrappers — server-redirect on result so the buttons
// can <form action={...}> without client-side overhead. Mirror
// holdBillAmountFormAction / releaseBillHoldFormAction.

export async function recordAdvanceFormAction(formData: FormData) {
  const res = await recordAdvanceAction(formData);
  if (!res.ok) {
    redirect(
      `/accounts/advances/new?error=${encodeURIComponent(res.error)}`,
    );
  }
  redirect("/accounts/advances?toast=Advance+recorded");
}

export async function confirmAdvanceFormAction(formData: FormData) {
  const res = await confirmAdvanceAction(formData);
  const advanceId = String(formData.get("advance_id") ?? "");
  if (!res.ok) {
    redirect(`/accounts/advances/${advanceId}?error=${encodeURIComponent(res.error)}`);
  }
  redirect(`/accounts/advances/${advanceId}?toast=Confirmed`);
}

export async function cancelAdvanceFormAction(formData: FormData) {
  const res = await cancelAdvanceAction(formData);
  const advanceId = String(formData.get("advance_id") ?? "");
  if (!res.ok) {
    redirect(`/accounts/advances/${advanceId}?error=${encodeURIComponent(res.error)}`);
  }
  redirect(`/accounts/advances?toast=Advance+cancelled`);
}

export async function applyAdvanceFormAction(formData: FormData) {
  const res = await applyAdvanceToBillAction(formData);
  const billId = String(formData.get("bill_id") ?? "");
  if (!res.ok) {
    redirect(`/accounts/bills/${billId}?error=${encodeURIComponent(res.error)}`);
  }
  redirect(`/accounts/bills/${billId}?toast=Advance+applied`);
}

export async function unapplyAdvanceFormAction(formData: FormData) {
  const res = await unapplyAdvanceFromBillAction(formData);
  const billId = String(formData.get("bill_id") ?? "");
  if (!res.ok) {
    redirect(`/accounts/bills/${billId}?error=${encodeURIComponent(res.error)}`);
  }
  redirect(`/accounts/bills/${billId}?toast=Advance+unapplied`);
}

// ────────────────────────────────────────────────────────────────────
// Mig 085 — "Settle with debit" on a flagged overpayment.
//
// Flow: auditor (accountant_star) opens a flagged payment, picks an
// OPEN bill of the SAME vendor, types the debit amount → a PENDING
// bill_debit_settlements row. Owner approves → a synthetic, pre-paid
// bill_payments row lands on the TARGET bill (is_debit_settlement),
// the recalc trigger drops its outstanding, and the flagged payment is
// stamped debit_settled_at (moves to "Settled"). Owner rejects →
// nothing changes. Owner can reverse an approved one later.
//
// The original overpaid bill's real bank-payment row is NEVER touched
// (no money moved back) — this is the paper reallocation of the excess
// the vendor already holds.
// ────────────────────────────────────────────────────────────────────

/** Auditor starts a debit settlement (PENDING — owner must approve). */
export async function createDebitSettlementAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canSettleWithDebit(profile)) {
    return { ok: false, error: "You can't settle a flagged payment with a debit." };
  }
  const supabase = createAdminSupabaseClient();

  const sourcePaymentId = String(formData.get("source_payment_id") ?? "").trim();
  const targetBillId = String(formData.get("target_bill_id") ?? "").trim();
  const amountRaw = String(formData.get("amount") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim() || null;
  if (!sourcePaymentId) return { ok: false, error: "Missing flagged payment id." };
  if (!targetBillId) return { ok: false, error: "Pick a bill to apply the debit to." };
  const amount = Number(amountRaw);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "Debit amount must be greater than zero." };
  }

  // The flagged payment + its (overpaid) bill.
  const { data: pay, error: payErr } = await supabase
    .from("bill_payments")
    .select("id, bill_id, status, final_audit_status, debit_settled_at")
    .eq("id", sourcePaymentId)
    .maybeSingle();
  if (payErr) return { ok: false, error: payErr.message };
  if (!pay) return { ok: false, error: "Flagged payment not found." };
  const p = pay as {
    id: string;
    bill_id: string;
    status: string;
    final_audit_status: string;
    debit_settled_at: string | null;
  };
  if (p.final_audit_status !== "flagged") {
    return { ok: false, error: "Only a flagged payment can be settled with a debit." };
  }
  if (p.debit_settled_at) {
    return { ok: false, error: "This flagged payment is already settled." };
  }

  const { data: srcBill } = await supabase
    .from("bills")
    .select("id, token, bill_vendor_id")
    .eq("id", p.bill_id)
    .maybeSingle();
  if (!srcBill) return { ok: false, error: "Flagged payment's bill not found." };
  const sb = srcBill as { id: string; token: string; bill_vendor_id: string };
  if (targetBillId === sb.id) {
    return { ok: false, error: "Pick a DIFFERENT bill to apply the debit to." };
  }

  const { data: target, error: tErr } = await supabase
    .from("bills")
    .select("id, token, bill_vendor_id, amount_outstanding, status, cancelled_at")
    .eq("id", targetBillId)
    .maybeSingle();
  if (tErr) return { ok: false, error: tErr.message };
  if (!target) return { ok: false, error: "Target bill not found." };
  const t = target as {
    id: string;
    token: string;
    bill_vendor_id: string;
    amount_outstanding: number | string;
    status: string;
    cancelled_at: string | null;
  };
  if (t.bill_vendor_id !== sb.bill_vendor_id) {
    return { ok: false, error: "Target bill belongs to a different vendor." };
  }
  if (t.cancelled_at || t.status === "cancelled" || t.status === "rejected") {
    return { ok: false, error: "Target bill is cancelled / rejected." };
  }
  const outstanding = Number(t.amount_outstanding ?? 0);
  if (outstanding <= 0) {
    return { ok: false, error: "Target bill has no outstanding amount." };
  }
  if (amount > outstanding + 0.005) {
    return {
      ok: false,
      error: `Debit can't exceed the bill's outstanding (₹${outstanding.toLocaleString("en-IN")}).`,
    };
  }

  // One ACTIVE settlement per flagged payment (DB partial-unique index
  // is the hard guard; this gives a friendly message first).
  const { data: existing } = await supabase
    .from("bill_debit_settlements")
    .select("id")
    .eq("source_payment_id", sourcePaymentId)
    .in("status", ["pending_approval", "approved"])
    .limit(1);
  if (existing && existing.length > 0) {
    return { ok: false, error: "This flagged payment already has an active debit." };
  }

  const now = new Date().toISOString();
  const { data: row, error: insErr } = await supabase
    .from("bill_debit_settlements")
    .insert({
      source_payment_id: sourcePaymentId,
      source_bill_id: sb.id,
      vendor_id: sb.bill_vendor_id,
      target_bill_id: t.id,
      amount,
      note,
      status: "pending_approval",
      created_by: profile.id,
      created_at: now,
    })
    .select("id")
    .single();
  if (insErr) return { ok: false, error: insErr.message };

  await logAudit(
    profile.id,
    "debit_settlement_created",
    "bill_debit_settlement",
    row.id,
    {
      source_payment_id: sourcePaymentId,
      source_bill_token: sb.token,
      target_bill_token: t.token,
      amount,
    },
  );
  await refreshAccountsPaths();
  revalidatePath("/accounts/final-audit/flagged");
  return { ok: true };
}

/** Owner approves a pending debit → applies it to the target bill. */
export async function approveDebitSettlementAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canApproveDebit(profile)) {
    return { ok: false, error: "Only owner / developer can approve a debit." };
  }
  const supabase = createAdminSupabaseClient();
  const settlementId = String(formData.get("settlement_id") ?? "").trim();
  if (!settlementId) return { ok: false, error: "Missing settlement id." };

  const { data: sRow, error: sErr } = await supabase
    .from("bill_debit_settlements")
    .select(
      "id, source_payment_id, source_bill_id, vendor_id, target_bill_id, amount, note, status",
    )
    .eq("id", settlementId)
    .maybeSingle();
  if (sErr) return { ok: false, error: sErr.message };
  if (!sRow) return { ok: false, error: "Debit settlement not found." };
  const s = sRow as {
    id: string;
    source_payment_id: string;
    source_bill_id: string;
    vendor_id: string;
    target_bill_id: string;
    amount: number | string;
    note: string | null;
    status: string;
  };
  if (s.status !== "pending_approval") {
    return { ok: false, error: `Debit is already ${s.status.replace(/_/g, " ")}.` };
  }
  const amount = Number(s.amount);

  // Re-validate the target bill still has room (time has passed).
  const { data: target } = await supabase
    .from("bills")
    .select("id, token, amount_outstanding, status, cancelled_at")
    .eq("id", s.target_bill_id)
    .maybeSingle();
  if (!target) return { ok: false, error: "Target bill not found." };
  const t = target as {
    id: string;
    token: string;
    amount_outstanding: number | string;
    status: string;
    cancelled_at: string | null;
  };
  if (t.cancelled_at || t.status === "cancelled" || t.status === "rejected") {
    return { ok: false, error: "Target bill is no longer payable." };
  }
  const outstanding = Number(t.amount_outstanding ?? 0);
  if (amount > outstanding + 0.005) {
    return {
      ok: false,
      error: `Target bill outstanding is now ₹${outstanding.toLocaleString("en-IN")} — can't apply ₹${amount.toLocaleString("en-IN")}.`,
    };
  }

  const { data: srcBill } = await supabase
    .from("bills")
    .select("token")
    .eq("id", s.source_bill_id)
    .maybeSingle();
  const srcToken = (srcBill as { token: string } | null)?.token ?? "?";

  const now = new Date().toISOString();

  // 1. Synthetic, pre-paid payment row on the TARGET bill — the recalc
  //    trigger drops its outstanding. Tagged is_debit_settlement so it
  //    is filtered out of HDFC CSV + the Final Audit queue (no NEW
  //    money moved). payment_method='other' (non-bank transfer).
  const { data: paymentRow, error: payErr } = await supabase
    .from("bill_payments")
    .insert({
      bill_id: s.target_bill_id,
      status: "paid",
      proposed_amount: amount,
      paid_amount: amount,
      payment_method: "other",
      payment_reference: `DEBIT-LINK:${srcToken}`,
      payment_note: s.note,
      proposed_by: profile.id,
      proposed_at: now,
      confirmed_by: profile.id,
      confirmed_at: now,
      paid_by: profile.id,
      paid_at: now,
      is_debit_settlement: true,
      debit_settlement_id: s.id,
      updated_at: now,
    })
    .select("id")
    .single();
  if (payErr) return { ok: false, error: payErr.message };

  // 2. Mark the settlement approved + link the synthetic row.
  const { error: updErr } = await supabase
    .from("bill_debit_settlements")
    .update({
      status: "approved",
      payment_row_id: paymentRow.id,
      approved_by: profile.id,
      approved_at: now,
    })
    .eq("id", s.id);
  if (updErr) {
    // Roll back the synthetic payment so it isn't left dangling.
    await supabase
      .from("bill_payments")
      .update({
        status: "cancelled",
        cancelled_at: now,
        cancelled_by: profile.id,
        cancel_reason: "debit_settlement_rollback",
        updated_at: now,
      })
      .eq("id", paymentRow.id);
    return { ok: false, error: updErr.message };
  }

  // 3. Stamp the flagged payment → moves it to the "Settled" group.
  await supabase
    .from("bill_payments")
    .update({ debit_settled_at: now, debit_settlement_id: s.id })
    .eq("id", s.source_payment_id);

  await logAudit(
    profile.id,
    "debit_settlement_approved",
    "bill_debit_settlement",
    s.id,
    { target_bill_token: t.token, amount, payment_row_id: paymentRow.id },
  );
  await refreshAccountsPaths();
  revalidatePath("/accounts/final-audit/flagged");
  return { ok: true };
}

/** Owner rejects a pending debit → nothing changes, flag stays open. */
export async function rejectDebitSettlementAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canApproveDebit(profile)) {
    return { ok: false, error: "Only owner / developer can reject a debit." };
  }
  const supabase = createAdminSupabaseClient();
  const settlementId = String(formData.get("settlement_id") ?? "").trim();
  const reason = String(formData.get("reject_reason") ?? "").trim() || null;
  if (!settlementId) return { ok: false, error: "Missing settlement id." };

  const { data: sRow } = await supabase
    .from("bill_debit_settlements")
    .select("id, status")
    .eq("id", settlementId)
    .maybeSingle();
  if (!sRow) return { ok: false, error: "Debit settlement not found." };
  if ((sRow as { status: string }).status !== "pending_approval") {
    return { ok: false, error: "Only a pending debit can be rejected." };
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from("bill_debit_settlements")
    .update({
      status: "rejected",
      rejected_by: profile.id,
      rejected_at: now,
      reject_reason: reason,
    })
    .eq("id", settlementId);
  if (error) return { ok: false, error: error.message };

  await logAudit(
    profile.id,
    "debit_settlement_rejected",
    "bill_debit_settlement",
    settlementId,
    { reason },
  );
  await refreshAccountsPaths();
  revalidatePath("/accounts/final-audit/flagged");
  return { ok: true };
}

/** Owner reverses an APPROVED debit — soft-cancels the synthetic
 *  payment (target outstanding goes back up via the recalc trigger)
 *  and re-opens the flag. */
export async function reverseDebitSettlementAction(
  formData: FormData,
): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canApproveDebit(profile)) {
    return { ok: false, error: "Only owner / developer can reverse a debit." };
  }
  const supabase = createAdminSupabaseClient();
  const settlementId = String(formData.get("settlement_id") ?? "").trim();
  if (!settlementId) return { ok: false, error: "Missing settlement id." };

  const { data: sRow } = await supabase
    .from("bill_debit_settlements")
    .select("id, status, payment_row_id, source_payment_id")
    .eq("id", settlementId)
    .maybeSingle();
  if (!sRow) return { ok: false, error: "Debit settlement not found." };
  const s = sRow as {
    id: string;
    status: string;
    payment_row_id: string | null;
    source_payment_id: string;
  };
  if (s.status !== "approved") {
    return { ok: false, error: "Only an approved debit can be reversed." };
  }

  const now = new Date().toISOString();
  if (s.payment_row_id) {
    await supabase
      .from("bill_payments")
      .update({
        status: "cancelled",
        cancelled_at: now,
        cancelled_by: profile.id,
        cancel_reason: "debit_settlement_reversed",
        updated_at: now,
      })
      .eq("id", s.payment_row_id);
  }
  // Re-open the flag.
  await supabase
    .from("bill_payments")
    .update({ debit_settled_at: null, debit_settlement_id: null })
    .eq("id", s.source_payment_id);

  const { error } = await supabase
    .from("bill_debit_settlements")
    .update({ status: "reversed", reversed_by: profile.id, reversed_at: now })
    .eq("id", settlementId);
  if (error) return { ok: false, error: error.message };

  await logAudit(
    profile.id,
    "debit_settlement_reversed",
    "bill_debit_settlement",
    settlementId,
    {},
  );
  await refreshAccountsPaths();
  revalidatePath("/accounts/final-audit/flagged");
  return { ok: true };
}

// Form-action wrappers (void → redirect) for the UI <form>s.
export async function createDebitSettlementFormAction(formData: FormData) {
  const res = await createDebitSettlementAction(formData);
  const sourcePaymentId = String(formData.get("source_payment_id") ?? "");
  if (!res.ok) {
    redirect(
      `/accounts/final-audit/flagged/${sourcePaymentId}/settle?error=${encodeURIComponent(res.error)}`,
    );
  }
  redirect(
    `/accounts/final-audit/flagged?toast=${encodeURIComponent("Debit sent for owner approval")}`,
  );
}

export async function approveDebitSettlementFormAction(formData: FormData) {
  const res = await approveDebitSettlementAction(formData);
  if (!res.ok) {
    redirect(`/accounts/approvals?error=${encodeURIComponent(res.error)}`);
  }
  redirect(`/accounts/approvals?toast=${encodeURIComponent("Debit approved")}`);
}

export async function rejectDebitSettlementFormAction(formData: FormData) {
  const res = await rejectDebitSettlementAction(formData);
  if (!res.ok) {
    redirect(`/accounts/approvals?error=${encodeURIComponent(res.error)}`);
  }
  redirect(`/accounts/approvals?toast=${encodeURIComponent("Debit rejected")}`);
}

// ════════════════════════════════════════════════════════════════════
// Mig 219 — SETTLE an already-paid bill (Daksh, Aug 2026)
//
// Some bills were paid to the vendor outside this software and sit in
// Due Bills forever showing an outstanding that isn't real. Owner /
// developer ONLY can clear it — fully or partially — against a
// mandatory written reason.
//
// A settlement is NOT a new payment: no money leaves the bank now, it
// records money that already left. Mechanically it's the same proven,
// reversible trick as the debit settlement (mig 085) and advance
// application (mig 073): insert a synthetic PAID bill_payments row
// tagged is_settlement, let the recalc_bill_amount_paid trigger drop
// the outstanding, and keep the row out of every cash report.
// ════════════════════════════════════════════════════════════════════

/** Shortest reason we'll accept — "ok" tells a future reader nothing. */
const SETTLEMENT_REASON_MIN = 8;

export async function settleBillAction(formData: FormData): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canSettleBills(profile)) {
    return { ok: false, error: "Only the owner or developer can settle a bill." };
  }

  const billId = String(formData.get("bill_id") || "").trim();
  const mode = String(formData.get("mode") || "full");
  const reason = String(formData.get("reason") || "").trim();
  if (!billId) return { ok: false, error: "Missing bill." };
  if (reason.length < SETTLEMENT_REASON_MIN) {
    return { ok: false, error: `Give a real reason (at least ${SETTLEMENT_REASON_MIN} characters) — it is the only record of why this was written off.` };
  }

  const supabase = createAdminSupabaseClient();
  const { data: bill, error: billErr } = await supabase
    .from("bills")
    .select("id, token, status, amount_outstanding, amount_payable_to_vendor, held_amount, bill_vendor_id")
    .eq("id", billId)
    .maybeSingle();
  if (billErr) return { ok: false, error: billErr.message };
  if (!bill) return { ok: false, error: "Bill not found." };

  const outstanding = Number(bill.amount_outstanding ?? 0);
  if (bill.status === "cancelled") return { ok: false, error: "This bill is cancelled." };
  if (outstanding <= 0) return { ok: false, error: "Nothing outstanding on this bill." };

  // Full = whatever is left on THIS bill (Daksh confirmed: this bill
  // only, never the vendor's other bills). Partial = a typed amount,
  // hard-capped at the outstanding so a settlement can never overpay.
  let amount = outstanding;
  if (mode === "partial") {
    const typed = Number(formData.get("amount"));
    if (!Number.isFinite(typed) || typed <= 0) {
      return { ok: false, error: "Enter the amount to settle." };
    }
    if (typed - outstanding > 0.5) {
      return { ok: false, error: `That is more than the ₹${outstanding.toLocaleString("en-IN")} outstanding.` };
    }
    amount = Math.min(typed, outstanding);
  }

  // An open proposal/confirmation would double-count against the same
  // outstanding once it's paid — make the user resolve it first.
  const { data: openRows } = await supabase
    .from("bill_payments")
    .select("id")
    .eq("bill_id", billId)
    .in("status", ["proposed", "confirmed"])
    .limit(1);
  if ((openRows ?? []).length > 0) {
    return { ok: false, error: "This bill has a payment in progress — cancel or complete it before settling." };
  }

  const now = new Date().toISOString();
  const { data: row, error: insErr } = await supabase
    .from("bill_payments")
    .insert({
      bill_id: billId,
      status: "paid",
      proposed_amount: amount,
      paid_amount: amount,
      payment_method: "other",
      payment_reference: "SETTLEMENT",
      payment_note: reason,
      proposed_by: profile.id,
      proposed_at: now,
      confirmed_by: profile.id,
      confirmed_at: now,
      paid_by: profile.id,
      paid_at: now,
      is_settlement: true,
      settlement_reason: reason,
      updated_at: now,
    })
    .select("id")
    .single();
  if (insErr) return { ok: false, error: insErr.message };

  void logAudit(profile.id, "bill_settled", "bill", billId, {
    token: bill.token,
    amount,
    mode,
    reason,
    outstanding_before: outstanding,
    payment_row_id: row.id,
  });

  await refreshAccountsPaths();
  revalidatePath(`/accounts/bills/${billId}`);
  return { ok: true };
}

/** Undo a settlement done by mistake. Soft-cancels the synthetic row —
 *  the recalc trigger only sums status='paid', so the outstanding comes
 *  straight back. Nothing is hard-deleted; the reversal keeps its own
 *  reason + trail. */
export async function reverseBillSettlementAction(formData: FormData): Promise<ActionResult> {
  const { profile } = await requireAuth();
  if (!canSettleBills(profile)) {
    return { ok: false, error: "Only the owner or developer can reverse a settlement." };
  }

  const paymentId = String(formData.get("payment_id") || "").trim();
  const reason = String(formData.get("reverse_reason") || "").trim();
  if (!paymentId) return { ok: false, error: "Missing settlement." };
  if (reason.length < SETTLEMENT_REASON_MIN) {
    return { ok: false, error: `Give a real reason (at least ${SETTLEMENT_REASON_MIN} characters) for reversing this settlement.` };
  }

  const supabase = createAdminSupabaseClient();
  const { data: row, error: rowErr } = await supabase
    .from("bill_payments")
    .select("id, bill_id, status, paid_amount, is_settlement, bills(token)")
    .eq("id", paymentId)
    .maybeSingle();
  if (rowErr) return { ok: false, error: rowErr.message };
  if (!row) return { ok: false, error: "Settlement not found." };
  if (!row.is_settlement) return { ok: false, error: "That row is a real payment, not a settlement — it cannot be reversed here." };
  if (row.status !== "paid") return { ok: false, error: "This settlement is already reversed." };

  const now = new Date().toISOString();
  const { error: updErr } = await supabase
    .from("bill_payments")
    .update({
      status: "cancelled",
      cancelled_by: profile.id,
      cancelled_at: now,
      cancel_reason: `Settlement reversed — ${reason}`,
      settlement_reversed_at: now,
      settlement_reversed_by: profile.id,
      settlement_reverse_reason: reason,
      updated_at: now,
    })
    .eq("id", paymentId)
    .eq("status", "paid"); // race guard — never double-reverse
  if (updErr) return { ok: false, error: updErr.message };

  void logAudit(profile.id, "bill_settlement_reversed", "bill", row.bill_id, {
    token: (row.bills as { token?: string } | null)?.token ?? null,
    amount: Number(row.paid_amount ?? 0),
    reason,
    payment_row_id: paymentId,
  });

  await refreshAccountsPaths();
  revalidatePath(`/accounts/bills/${row.bill_id}`);
  return { ok: true };
}

/** Form wrappers — the bill page posts straight to these. */
export async function settleBillFormAction(formData: FormData) {
  const billId = String(formData.get("bill_id") || "");
  const res = await settleBillAction(formData);
  if (!res.ok) {
    redirect(`/accounts/bills/${billId}?error=${encodeURIComponent(res.error)}`);
  }
  redirect(`/accounts/bills/${billId}?toast=${encodeURIComponent("Bill settled")}`);
}

export async function reverseBillSettlementFormAction(formData: FormData) {
  const paymentId = String(formData.get("payment_id") || "");
  const supabase = createAdminSupabaseClient();
  const { data } = await supabase.from("bill_payments").select("bill_id").eq("id", paymentId).maybeSingle();
  const billId = (data as { bill_id?: string } | null)?.bill_id ?? "";
  const res = await reverseBillSettlementAction(formData);
  if (!res.ok) {
    redirect(`/accounts/bills/${billId}?error=${encodeURIComponent(res.error)}`);
  }
  redirect(`/accounts/bills/${billId}?toast=${encodeURIComponent("Settlement reversed")}`);
}
