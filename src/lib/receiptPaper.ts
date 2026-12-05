// Receipt paper geometry, shared by the on-screen preview and the printed picture so the two lay out the same.
import type { PaperWidth } from "@/db/bindings";

/** Printable dots across each paper at 203 dpi (72 mm and 48 mm). The 80 mm width is `LOGO_MAX_WIDTH`. */
export const PAPER_DOTS: Record<PaperWidth, number> = { mm80: 576, mm58: 384 };

/** A receipt is laid out in CSS pixels at half its dot width and drawn at 2×: one CSS pixel is two dots. */
export const RECEIPT_PIXEL_RATIO = 2;

/** The receipt's layout width in whole CSS pixels (288 px on 80 mm paper, 192 px on 58 mm). */
export function receiptCssWidth(paper: PaperWidth = "mm80"): number {
  return PAPER_DOTS[paper] / RECEIPT_PIXEL_RATIO;
}
