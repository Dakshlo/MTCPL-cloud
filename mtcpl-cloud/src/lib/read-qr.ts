"use client";

/**
 * Find a QR in a photograph, in the browser (mig 252).
 *
 * jsQR rather than the browser's BarcodeDetector, which iPhones do not
 * have. Two sizes: a code on a full page is easiest found small, one in
 * a corner of a wide shot needs the pixels. Null is a normal answer —
 * most challans at this gate are other people's and have no QR.
 */
export async function readQr(file: File): Promise<string | null> {
  try {
    const { default: jsQR } = await import("jsqr");
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    try {
      for (const edge of [1000, 1800]) {
        const k = Math.min(1, edge / Math.max(bmp.width, bmp.height));
        const w = Math.max(1, Math.round(bmp.width * k));
        const h = Math.max(1, Math.round(bmp.height * k));
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx) return null;
        ctx.drawImage(bmp, 0, 0, w, h);
        const hit = jsQR(ctx.getImageData(0, 0, w, h).data, w, h);
        if (hit?.data) return hit.data;
        if (k === 1) break;
      }
    } finally {
      bmp.close();
    }
  } catch {
    /* an undecodable image is simply a photo without a QR */
  }
  return null;
}
