import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';

/**
 * Dibujo común de los recibos PDF (retiros y compras). Solo usa fuentes estándar (Helvetica,
 * WinAnsi), así que el texto se limpia de caracteres que esa codificación no soporta.
 */

const EXPLORER = 'https://amoy.polygonscan.com/tx/';

const C = {
  ink: rgb(0.06, 0.09, 0.16), // slate-900
  body: rgb(0.2, 0.25, 0.33), // slate-700
  muted: rgb(0.39, 0.45, 0.55), // slate-500
  line: rgb(0.89, 0.91, 0.94), // slate-200
  soft: rgb(0.97, 0.98, 0.99), // slate-50
  green: rgb(0.06, 0.73, 0.51), // emerald-500
  greenDark: rgb(0.02, 0.47, 0.34),
  usdc: rgb(0.15, 0.46, 0.79), // #2775ca
  amberBg: rgb(1, 0.98, 0.92),
  amberLine: rgb(0.99, 0.85, 0.55),
  amberText: rgb(0.57, 0.25, 0.05),
};

export type ReceiptRow = { label: string; value: string; style?: 'bold' | 'mono'; highlight?: boolean };

export type ReceiptSpec = {
  title: string;
  subject: string;
  /** Texto del encabezado a la derecha (ej. "TRANSFER RECEIPT"). */
  kind: string;
  reference: string;
  headline: string;
  amount: string;
  amountCaption: string;
  note?: string;
  detailsTitle: string;
  rows: ReceiptRow[];
  txTitle?: string;
  txHash?: string | null;
  now?: Date;
};

export async function renderReceiptPdf(s: ReceiptSpec): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(s.title);
  pdf.setSubject(s.subject);
  pdf.setCreator('USDC Wallet');
  pdf.setCreationDate(s.now ?? new Date());

  const page = pdf.addPage([595.28, 841.89]); // A4
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);
  const { width, height } = page.getSize();
  const M = 48;

  const text = (t: string, x: number, y: number, size: number, f: PDFFont = font, color = C.body) =>
    page.drawText(clean(t), { x, y, size, font: f, color });
  const right = (t: string, xRight: number, y: number, size: number, f: PDFFont = font, color = C.body) =>
    text(t, xRight - f.widthOfTextAtSize(clean(t), size), y, size, f, color);
  const center = (t: string, y: number, size: number, f: PDFFont = font, color = C.body) =>
    text(t, (width - f.widthOfTextAtSize(clean(t), size)) / 2, y, size, f, color);

  // ---- Encabezado
  page.drawRectangle({ x: 0, y: height - 72, width, height: 72, color: C.ink });
  text('USDC Wallet', M, height - 44, 16, bold, rgb(1, 1, 1));
  text('USDC on Polygon', M, height - 60, 9, font, rgb(0.75, 0.8, 0.88));
  right(s.kind, width - M, height - 44, 11, bold, rgb(1, 1, 1));
  right(`Ref. ${s.reference.slice(0, 8).toUpperCase()}`, width - M, height - 60, 9, font, rgb(0.75, 0.8, 0.88));

  // ---- Estado
  let y = height - 140;
  drawCheck(page, width / 2, y, 24);
  y -= 46;
  center(s.headline, y, 18, bold, C.ink);
  y -= 44;
  center(s.amount, y, 30, bold, C.ink);
  y -= 20;
  center(s.amountCaption, y, 11, font, C.muted);

  if (s.note) {
    y -= 34;
    const boxW = font.widthOfTextAtSize(clean(s.note), 9) + 28;
    page.drawRectangle({ x: (width - boxW) / 2, y: y - 7, width: boxW, height: 22, color: C.amberBg, borderColor: C.amberLine, borderWidth: 0.8 });
    center(s.note, y, 9, font, C.amberText);
  }

  // ---- Detalle
  y -= 44;
  text(s.detailsTitle, M, y, 9, bold, C.muted);
  y -= 12;
  const rowH = 26;
  page.drawRectangle({ x: M, y: y - s.rows.length * rowH, width: width - 2 * M, height: s.rows.length * rowH, color: C.soft, borderColor: C.line, borderWidth: 0.8 });
  for (const [i, row] of s.rows.entries()) {
    const ry = y - (i + 1) * rowH + 9;
    if (i > 0) page.drawLine({ start: { x: M, y: y - i * rowH }, end: { x: width - M, y: y - i * rowH }, thickness: 0.5, color: C.line });
    text(row.label, M + 14, ry, 10, font, C.muted);
    const f = row.style === 'mono' ? mono : bold;
    const size = row.style === 'mono' ? 9 : 10;
    right(fit(row.value, f, size, 300), width - M - 14, ry, size, f, row.highlight ? C.ink : C.body);
  }
  y -= s.rows.length * rowH;

  // ---- Transacción on-chain
  if (s.txHash) {
    y -= 30;
    text(s.txTitle ?? 'ON-CHAIN TRANSACTION', M, y, 9, bold, C.muted);
    y -= 18;
    text(s.txHash, M, y, 8.5, mono, C.ink);
    y -= 14;
    text(`${EXPLORER}${s.txHash}`, M, y, 7.5, font, C.usdc);
  }

  // ---- Pie
  page.drawLine({ start: { x: M, y: 70 }, end: { x: width - M, y: 70 }, thickness: 0.5, color: C.line });
  text(`Generated ${formatDate((s.now ?? new Date()).getTime())}`, M, 52, 8, font, C.muted);
  // Se mantiene la aclaración (el comprobante no vale como documento financiero), sin avisos de testnet (spec 006).
  right('Not a financial document', width - M, 52, 8, font, C.muted);

  return pdf.save();
}

function drawCheck(page: PDFPage, cx: number, cy: number, r: number) {
  page.drawCircle({ x: cx, y: cy, size: r + 8, color: rgb(0.82, 0.98, 0.9) });
  page.drawCircle({ x: cx, y: cy, size: r, color: C.green });
  page.drawLine({ start: { x: cx - r * 0.42, y: cy }, end: { x: cx - r * 0.1, y: cy - r * 0.32 }, thickness: 3.2, color: rgb(1, 1, 1) });
  page.drawLine({ start: { x: cx - r * 0.12, y: cy - r * 0.32 }, end: { x: cx + r * 0.45, y: cy + r * 0.3 }, thickness: 3.2, color: rgb(1, 1, 1) });
}

/** Deja solo caracteres representables en WinAnsi (Helvetica estándar). */
export function clean(s: string): string {
  return s
    .replace(/≈/g, '~')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/gu, (ch) => ch.normalize('NFKD').replace(/[^\x20-\x7E]/g, '') || '?');
}

/** Recorta con "..." si el texto no entra en el ancho. */
function fit(s: string, f: PDFFont, size: number, maxWidth: number) {
  let t = clean(s);
  if (f.widthOfTextAtSize(t, size) <= maxWidth) return t;
  while (t.length > 4 && f.widthOfTextAtSize(`${t}...`, size) > maxWidth) t = t.slice(0, -1);
  return `${t}...`;
}

export function formatDate(ms: number) {
  return `${new Date(ms).toLocaleString('en-US', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short' })} (Bogota)`;
}
