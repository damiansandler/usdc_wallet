import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Withdrawal } from './store';

/**
 * Comprobante PDF de un retiro completado. Solo usa fuentes estándar (Helvetica, WinAnsi),
 * así que el texto se limpia de caracteres que esa codificación no soporta.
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

export async function buildReceiptPdf(w: Withdrawal, opts: { now?: Date } = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Transfer receipt ${w.id}`);
  pdf.setSubject('USDC to COP transfer via Bre-B');
  pdf.setCreator('USDC Wallet (Polygon Amoy)');
  pdf.setCreationDate(opts.now ?? new Date());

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
  text('Polygon Amoy testnet', M, height - 60, 9, font, rgb(0.75, 0.8, 0.88));
  right('TRANSFER RECEIPT', width - M, height - 44, 11, bold, rgb(1, 1, 1));
  right(`Ref. ${w.id.slice(0, 8).toUpperCase()}`, width - M, height - 60, 9, font, rgb(0.75, 0.8, 0.88));

  // ---- Estado
  let y = height - 140;
  drawCheck(page, width / 2, y, 24);
  y -= 46;
  center(w.sandbox ? 'Transfer sent (sandbox)' : 'Transfer delivered', y, 18, bold, C.ink);
  y -= 44;
  const cop = formatCop(w.copAmount ?? w.quote.estimatedCop);
  const copLabel = `${cop} COP`;
  center(copLabel, y, 30, bold, C.ink);
  y -= 20;
  center(`approx. sent to ${w.holderName ?? w.keyValue} via Bre-B`, y, 11, font, C.muted);

  if (w.sandbox) {
    y -= 34;
    const note = 'Sandbox: the payout provider is simulated. No real pesos were delivered.';
    const boxW = font.widthOfTextAtSize(note, 9) + 28;
    page.drawRectangle({ x: (width - boxW) / 2, y: y - 7, width: boxW, height: 22, color: C.amberBg, borderColor: C.amberLine, borderWidth: 0.8 });
    center(note, y, 9, font, C.amberText);
  }

  // ---- Detalle
  y -= 44;
  text('TRANSFER DETAILS', M, y, 9, bold, C.muted);
  y -= 12;
  const rows: [string, string, PDFFont?][] = [
    ['Status', w.sandbox ? 'Sent (sandbox)' : 'Delivered'],
    ['Date', formatDate(w.createdAt)],
    ['You sent', `${w.amountUsdc} USDC`],
    ['Fees', `${w.quote.feeTotalUsdc} USDC`],
    ['Exchange rate', `1 USDC = ${formatCop(w.exchangeRate ?? w.quote.exchangeRate)} COP`],
    ['Recipient gets', `approx. ${copLabel}`, bold],
    ['Network fee', 'Covered by the app'],
    ['Recipient', w.holderName ?? '-'],
    ['Bre-B key', w.keyValue, mono],
    ['From wallet', w.walletAddress, mono],
    ['Network', 'Polygon Amoy (testnet) - USDC'],
    ['Payout provider', 'Mural Pay (simulated)'],
    ['Reference', w.id, mono],
  ];
  const rowH = 26;
  page.drawRectangle({ x: M, y: y - rows.length * rowH, width: width - 2 * M, height: rows.length * rowH, color: C.soft, borderColor: C.line, borderWidth: 0.8 });
  for (const [i, [label, value, f]] of rows.entries()) {
    const ry = y - (i + 1) * rowH + 9;
    if (i > 0) page.drawLine({ start: { x: M, y: y - i * rowH }, end: { x: width - M, y: y - i * rowH }, thickness: 0.5, color: C.line });
    text(label, M + 14, ry, 10, font, C.muted);
    const size = f === mono ? 9 : 10;
    right(fit(value, f ?? font, size, 300), width - M - 14, ry, size, f ?? bold, label === 'Recipient gets' ? C.ink : C.body);
  }
  y -= rows.length * rowH;

  // ---- Transacción on-chain
  if (w.depositTxHash) {
    y -= 30;
    text('ON-CHAIN DEPOSIT', M, y, 9, bold, C.muted);
    y -= 18;
    text(w.depositTxHash, M, y, 8.5, mono, C.ink);
    y -= 14;
    text(`${EXPLORER}${w.depositTxHash}`, M, y, 7.5, font, C.usdc);
  }

  // ---- Pie
  page.drawLine({ start: { x: M, y: 70 }, end: { x: width - M, y: 70 }, thickness: 0.5, color: C.line });
  text(`Generated ${formatDate((opts.now ?? new Date()).getTime())}`, M, 52, 8, font, C.muted);
  right('Testnet receipt - not a financial document', width - M, 52, 8, font, C.muted);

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

function formatCop(v: string) {
  return Number(v).toLocaleString('es-CO', { maximumFractionDigits: 0 });
}

function formatDate(ms: number) {
  return `${new Date(ms).toLocaleString('en-US', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short' })} (Bogota)`;
}
