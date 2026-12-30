import { Figtree, Kalam, Literata } from "next/font/google";

/**
 * The notebook's own faces.
 *
 * Until Dec 2026 it wrote in whatever the laptop had: Segoe on his,
 * San Francisco on ours, and Georgia for "Serif", whose old-style
 * figures make 20000 and 30/12/26 bob up and down in a book that is
 * mostly dates and amounts. All three of these have level figures.
 *
 * next/font keeps the files on our own server, so nobody's browser
 * asks Google for anything, and only /notes loads them. Only the
 * default is fetched ahead of time; the others come when chosen.
 *
 * Kalam is the handwriting one, and the only one with Hindi in it.
 * The others fall back to the device's Hindi, as every page here does.
 */
const clean = Figtree({ subsets: ["latin"], variable: "--nb-clean", display: "swap" });
const book = Literata({ subsets: ["latin"], variable: "--nb-book", display: "swap", preload: false });
const hand = Kalam({
  subsets: ["latin", "devanagari"], weight: ["400", "700"],
  variable: "--nb-hand", display: "swap", preload: false,
});

export const noteFonts = `${clean.variable} ${book.variable} ${hand.variable}`;
