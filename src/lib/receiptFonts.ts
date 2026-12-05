// The bundled fonts a receipt uses, as @font-face rules with the font files inlined as data URLs. A receipt
// prints as a picture: html-to-image redraws it inside an SVG image, which can't see the page's fonts and can
// only use fonts embedded in it. html-to-image's own embedding fetch()es the font files, and the CSP's
// connect-src blocks those requests (ipc only), so without this the print fell back to the Windows fonts
// (Iskoola Pota, Courier New), whose wider metrics wrapped and shifted the receipt.
// The faces match globals.css (Inter 400–700, Noto Sans Sinhala 400/600, JetBrains Mono 400) so the printed
// receipt is the preview. Only the Latin and Sinhala subsets are embedded; receipts use no other scripts.
// This module is loaded on demand (dynamic import) so the ~300 KB of font data stays out of the main bundle.
import inter400 from "@fontsource/inter/files/inter-latin-400-normal.woff2?inline";
import inter500 from "@fontsource/inter/files/inter-latin-500-normal.woff2?inline";
import inter600 from "@fontsource/inter/files/inter-latin-600-normal.woff2?inline";
import inter700 from "@fontsource/inter/files/inter-latin-700-normal.woff2?inline";
import mono400 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2?inline";
import sinhalaLatin400 from "@fontsource/noto-sans-sinhala/files/noto-sans-sinhala-latin-400-normal.woff2?inline";
import sinhalaLatin600 from "@fontsource/noto-sans-sinhala/files/noto-sans-sinhala-latin-600-normal.woff2?inline";
import sinhala400 from "@fontsource/noto-sans-sinhala/files/noto-sans-sinhala-sinhala-400-normal.woff2?inline";
import sinhala600 from "@fontsource/noto-sans-sinhala/files/noto-sans-sinhala-sinhala-600-normal.woff2?inline";

/** The subsets' unicode ranges, as in the @fontsource CSS (a family's faces must not overlap). */
const LATIN =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const SINHALA = "U+0964-0965,U+0D81-0DF4,U+1CF2,U+200C-200D,U+25CC,U+111E1-111F4";

function face(family: string, weight: number, range: string, url: string): string {
  return `@font-face{font-family:'${family}';font-style:normal;font-display:block;font-weight:${weight};src:url(${url}) format('woff2');unicode-range:${range};}`;
}

export const RECEIPT_FONT_CSS = [
  face("Noto Sans Sinhala", 400, SINHALA, sinhala400),
  face("Noto Sans Sinhala", 600, SINHALA, sinhala600),
  face("Noto Sans Sinhala", 400, LATIN, sinhalaLatin400),
  face("Noto Sans Sinhala", 600, LATIN, sinhalaLatin600),
  face("Inter", 400, LATIN, inter400),
  face("Inter", 500, LATIN, inter500),
  face("Inter", 600, LATIN, inter600),
  face("Inter", 700, LATIN, inter700),
  face("JetBrains Mono", 400, LATIN, mono400),
].join("\n");
