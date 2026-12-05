// A receipt drawn in the webview, printed as a picture: Sinhala text can't go through the printer's own fonts.
// The element is laid out at a whole number of CSS pixels (half the paper's dots), drawn at exactly 2×, and
// thresholded to the 1-bit raster the printer takes, the same packing the header image uses.
import { toSvg } from "html-to-image";
import type { PaperWidth, ReceiptImage } from "@/db/bindings";
import { bitmapFromRgba } from "@/lib/logoBitmap";
import { PAPER_DOTS, receiptCssWidth } from "@/lib/receiptPaper";

/** Mirrors `RECEIPT_IMAGE_MAX_HEIGHT` in `hardware::escpos`. */
export const RECEIPT_IMAGE_MAX_HEIGHT = 6000;

/** How often the picture is redrawn while its fonts load, and for how long at most. */
const SETTLE_STEP_MS = 50;
const SETTLE_MAX_MS = 2_000;
const SETTLED_DRAWS = 3;

let fontCss: Promise<string> | null = null;

/** The bundled receipt fonts as embeddable CSS, loaded once on first print (see receiptFonts.ts). */
function receiptFontCss(): Promise<string> {
  fontCss ??= import("./receiptFonts").then(
    (m) => m.RECEIPT_FONT_CSS,
    (e: unknown) => {
      fontCss = null;
      throw e;
    },
  );
  return fontCss;
}

/** FNV-1a over the packed bitmap: two draws are the same picture when their hashes match. */
function hash(data: number[]): number {
  let h = 0x811c9dc5;
  for (const b of data) h = Math.imul(h ^ b, 0x01000193);
  return h >>> 0;
}

/** Draw `node` as wide as the paper and pack it into the printer's bitmap. */
export async function receiptImageFromElement(
  node: HTMLElement,
  paper: PaperWidth = "mm80",
): Promise<ReceiptImage> {
  const dots = PAPER_DOTS[paper];
  const shownWidth = node.offsetWidth || node.getBoundingClientRect().width || receiptCssWidth(paper);
  const ratio = dots / shownWidth;
  // The clone is drawn inside an SVG image, which only sees fonts embedded in it. Supplying them here also
  // skips html-to-image's own embedding, which fetch()es the font files and is blocked by the CSP.
  const svg = await toSvg(node, { backgroundColor: "#ffffff", fontEmbedCSS: await receiptFontCss() });
  const img = new Image();
  img.src = svg;
  await img.decode();
  const height = Math.round(img.naturalHeight * ratio);
  if (height <= 0 || height > RECEIPT_IMAGE_MAX_HEIGHT)
    throw new Error("receipt picture has an unusable height");

  // Exactly paper width, on white, so a rounding pixel never shifts the bytes.
  const sheet = document.createElement("canvas");
  sheet.width = dots;
  sheet.height = height;
  const ctx = sheet.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no 2d canvas");
  const draw = () => {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, dots, height);
    ctx.drawImage(img, 0, 0, shownWidth * ratio, height);
    return bitmapFromRgba(ctx.getImageData(0, 0, dots, height).data, dots, height);
  };

  // The SVG image loads its embedded fonts only after it decodes (measured in WebView2: about 50 ms later), and
  // text waiting on a font draws blank or in another weight. Redraw until the picture has stopped changing for
  // SETTLED_DRAWS steps in a row, well past the fonts' arrival.
  let image = draw();
  let last = hash(image.data);
  let unchanged = 0;
  for (let waited = 0; waited < SETTLE_MAX_MS && unchanged < SETTLED_DRAWS; waited += SETTLE_STEP_MS) {
    await new Promise((resolve) => setTimeout(resolve, SETTLE_STEP_MS));
    image = draw();
    const h = hash(image.data);
    unchanged = h === last ? unchanged + 1 : 0;
    last = h;
  }
  return image;
}
