import { jsPDF } from 'jspdf';
import { format } from 'date-fns';
import letterhead from '@/assets/cmu-letterhead.jpg?inline';
import type { AuditLogRow } from '@/types/api';
import { AUDIT_TARGET_LABEL, actionLabel } from '@/pages/admin/audit-actions';

/** Hard cap for client-side PDF generation (matches single-page API max of 200). */
export const AUDIT_PDF_MAX_ROWS = 200;

const TZ = 'Asia/Manila';
const LOCALE = 'en-PH';
const COLLEGE = 'COLLEGE OF INFORMATION SCIENCES AND COMPUTING';
const NAVY: [number, number, number] = [0x0f, 0x2a, 0x4a];
const SHADE: [number, number, number] = [0xe7, 0xe6, 0xe6];
const ZEBRA: [number, number, number] = [0xf8, 0xfa, 0xfc];
const AMBER_BG: [number, number, number] = [0xfe, 0xf3, 0xc7];
const AMBER_BORDER: [number, number, number] = [0xd9, 0x77, 0x06];
const AMBER_TEXT: [number, number, number] = [0x92, 0x40, 0x0e];

export interface AuditLogPdfFilterSummary {
  dateRange: string;
  actor: string;
  actions: string;
  targetType: string;
}

export interface AuditLogPdfInput {
  rows: AuditLogRow[];
  total: number;
  filters: AuditLogPdfFilterSummary;
  generatedBy: string;
  generatedAt?: Date;
}

const fmtGeneratedAt = (d: Date) =>
  d.toLocaleString(LOCALE, {
    timeZone: TZ,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

function formatDetailValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const allShortPrimitives =
      value.length <= 3 &&
      value.every((v) => (typeof v === 'string' || typeof v === 'number') && String(v).length <= 20);
    return allShortPrimitives ? value.join(', ') : `${value.length} items`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>);
    if (keys.length === 0) return '{}';
    if (keys.length <= 2) {
      return keys
        .map((k) => `${k}=${formatDetailValue((value as Record<string, unknown>)[k])}`)
        .join(', ');
    }
    return `{${keys.length} fields}`;
  }
  return String(value);
}

/** Formats an audit `details` JSON object into a compact 1–2 line summary for PDF cells. */
export function summarizeAuditDetails(
  details: Record<string, unknown> | null | undefined,
  maxChars = 110,
): string {
  if (!details) return '—';
  const entries = Object.entries(details).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return '—';

  const text = entries.map(([k, v]) => `${k}: ${formatDetailValue(v)}`).join(' · ');
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function auditLogPdfFileName(now = new Date()): string {
  return `tala-audit-log-${format(now, 'yyyy-MM-dd')}.pdf`;
}

export function buildAuditLogPdf({
  rows,
  total,
  filters,
  generatedBy,
  generatedAt = new Date(),
}: AuditLogPdfInput): jsPDF {
  // Landscape US Letter (11 × 8.5 in = 792 × 612 pt)
  const W_PAGE = 792;
  const H_PAGE = 612;
  const M = 36;
  const W = W_PAGE - 2 * M; // 720 pt
  const FOOTER = 36;

  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: [W_PAGE, H_PAGE] });
  const capped = rows.slice(0, AUDIT_PDF_MAX_ROWS);
  const isTruncated = total > capped.length;

  let y = M;

  const font = (size: number, bold = false, color: [number, number, number] = [0, 0, 0]) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };

  /** Wraps text to at most `maxLines` lines, adding an ellipsis if truncated. */
  const clampLines = (text: string, maxW: number, maxLines: number): string[] => {
    const lines = doc.splitTextToSize(text, maxW) as string[];
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1] ?? '';
    while (last.length > 1 && doc.getTextWidth(`${last}…`) > maxW) {
      last = last.slice(0, -1);
    }
    kept[maxLines - 1] = `${last.trimEnd()}…`;
    return kept;
  };

  // Header: CMU letterhead (2247 × 309 px), centered cleanly for landscape
  const lhW = 500;
  const lhH = (lhW * 309) / 2247;
  doc.addImage(letterhead, 'JPEG', M + (W - lhW) / 2, y, lhW, lhH);
  y += lhH + 10;

  font(9.5, true);
  doc.text(COLLEGE, W_PAGE / 2, y, { align: 'center' });
  y += 16;

  font(13.5, true, NAVY);
  doc.text('SYSTEM AUDIT LOG REPORT', W_PAGE / 2, y, { align: 'center' });
  y += 14;

  // Filter & Report Summary Grid (2 label/value pairs per row)
  const metaWidths = [95, 265, 95, 265];
  const recordCountLabel = isTruncated
    ? `${capped.length} of ${total.toLocaleString()} (latest ${AUDIT_PDF_MAX_ROWS})`
    : `${capped.length.toLocaleString()} record${capped.length === 1 ? '' : 's'}`;

  const metaRows: [string, string, string, string][] = [
    ['Date Range', filters.dateRange, 'Staff Actor', filters.actor],
    ['Target Type', filters.targetType, 'Actions', filters.actions],
    ['Records Included', recordCountLabel, 'Generated', `${fmtGeneratedAt(generatedAt)} · ${generatedBy}`],
  ];

  const metaRowH = 15;
  doc.setDrawColor(140);
  doc.setLineWidth(0.4);
  for (const r of metaRows) {
    let x = M;
    r.forEach((val, idx) => {
      const isLabel = idx % 2 === 0;
      if (isLabel) doc.setFillColor(...SHADE);
      doc.rect(x, y, metaWidths[idx], metaRowH, isLabel ? 'FD' : 'S');
      font(7.5, isLabel, isLabel ? [30, 30, 30] : [20, 20, 20]);
      const [line] = clampLines(val, metaWidths[idx] - 8, 1);
      doc.text(line ?? '', x + 4, y + metaRowH / 2, { baseline: 'middle' });
      x += metaWidths[idx];
    });
    y += metaRowH;
  }
  y += 8;

  // Truncation Notice Banner (when total > capped.length)
  if (isTruncated) {
    const notice = `Notice: Showing the latest ${capped.length} of ${total.toLocaleString()} matching records (PDF export is capped at ${AUDIT_PDF_MAX_ROWS} entries). Narrow your filters or use CSV export for the complete audit trail.`;
    font(7.5, true, AMBER_TEXT);
    const lines = doc.splitTextToSize(notice, W - 16) as string[];
    const boxH = lines.length * 10 + 10;
    doc.setFillColor(...AMBER_BG);
    doc.setDrawColor(...AMBER_BORDER);
    doc.setLineWidth(0.6);
    doc.rect(M, y, W, boxH, 'FD');
    doc.text(lines, M + 8, y + 11, { lineHeightFactor: 1.3 });
    y += boxH + 8;
  }

  // Table definition (5 columns totaling 720 pt)
  const cols = [
    { label: 'When', w: 94 },
    { label: 'Actor', w: 132 },
    { label: 'Action', w: 128 },
    { label: 'Target', w: 148 },
    { label: 'Details Summary', w: 218 },
  ];
  const HEAD_H = 18;
  const LINE_H = 9.5;
  const PAD_X = 4;
  const PAD_Y = 4;

  const drawTableHeader = () => {
    doc.setDrawColor(100);
    doc.setLineWidth(0.5);
    let x = M;
    for (const col of cols) {
      doc.setFillColor(...NAVY);
      doc.rect(x, y, col.w, HEAD_H, 'FD');
      font(7.5, true, [255, 255, 255]);
      doc.text(col.label, x + PAD_X, y + HEAD_H / 2, { baseline: 'middle' });
      x += col.w;
    }
    y += HEAD_H;
  };

  const ensureTableSpace = (h: number) => {
    if (y + h <= H_PAGE - M - FOOTER) return;
    doc.addPage();
    y = M;
    drawTableHeader();
  };

  drawTableHeader();

  if (capped.length === 0) {
    doc.setDrawColor(160);
    doc.setLineWidth(0.4);
    doc.rect(M, y, W, 24, 'S');
    font(8, false, [100, 100, 100]);
    doc.text('No audit entries match the selected filters.', M + W / 2, y + 12, {
      align: 'center',
      baseline: 'middle',
    });
    y += 24;
  } else {
    capped.forEach((row, idx) => {
      const whenText = format(new Date(row.occurred_at), 'yyyy-MM-dd HH:mm:ss');
      const actorText = row.actor_name
        ? `${row.actor_name}${row.actor_role ? ` (${row.actor_role})` : ''}`
        : 'System / Unauthenticated';
      const actText = actionLabel(row.action);
      const targetKind = row.target_type ? AUDIT_TARGET_LABEL[row.target_type] ?? row.target_type : null;
      const targetText =
        !row.target_type && !row.target_id
          ? '—'
          : `${targetKind ?? 'Record'} · ${row.target_label || row.target_id || '—'}`;
      const detailsText = summarizeAuditDetails(row.details);

      const values = [whenText, actorText, actText, targetText, detailsText];
      font(7.2, false);
      const wrapped = values.map((val, ci) => clampLines(val, cols[ci].w - PAD_X * 2, 2));
      const maxLines = Math.max(1, ...wrapped.map((l) => l.length));
      const rowH = Math.max(16, maxLines * LINE_H + PAD_Y * 2);

      ensureTableSpace(rowH);

      const shaded = idx % 2 === 1;
      doc.setDrawColor(195);
      doc.setLineWidth(0.35);

      let x = M;
      wrapped.forEach((lines, ci) => {
        if (shaded) doc.setFillColor(...ZEBRA);
        doc.rect(x, y, cols[ci].w, rowH, shaded ? 'FD' : 'S');
        if (ci === 0) {
          doc.setFont('courier', 'normal');
          doc.setFontSize(6.8);
          doc.setTextColor(60, 60, 60);
        } else if (ci === 2) {
          font(7.2, true, row.action === 'LOGIN_FAILED' ? [153, 27, 27] : [20, 20, 20]);
        } else {
          font(7.2, false, [30, 30, 30]);
        }
        doc.text(lines, x + PAD_X, y + PAD_Y + 6.5, { lineHeightFactor: 1.25 });
        x += cols[ci].w;
      });
      y += rowH;
    });
  }

  // Sign-off Block (kept together at the end of the report)
  const SIGN_H = 62;
  if (y + 18 + SIGN_H > H_PAGE - M - FOOTER) {
    doc.addPage();
    y = M;
  } else {
    y += 20;
  }

  const signers: [string, string, string][] = [
    ['Prepared by:', generatedBy, 'System Administrator'],
    ['Noted by:', '', 'Department Chair / Authorized Official'],
  ];
  const signGap = 80;
  const signW = (W - signGap) / 2;

  signers.forEach(([heading, name, role], i) => {
    const sx = M + i * (signW + signGap);
    font(7.5, false, [90, 90, 90]);
    doc.text(heading, sx, y);
    if (name) {
      font(8.5, true, [20, 20, 20]);
      doc.text(name.toUpperCase(), sx + signW / 2, y + 26, { align: 'center' });
    }
    doc.setDrawColor(60);
    doc.setLineWidth(0.5);
    doc.line(sx, y + 31, sx + signW, y + 31);
    font(7.5, false, [80, 80, 80]);
    doc.text(role, sx + signW / 2, y + 42, { align: 'center' });
    doc.text('Signature over Printed Name', sx + signW / 2, y + 52, { align: 'center' });
  });

  // Footer on every page
  const generated = fmtGeneratedAt(generatedAt);
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    const fy = H_PAGE - M - FOOTER + 12;
    doc.setDrawColor(180);
    doc.setLineWidth(0.45);
    doc.line(M, fy, M + W, fy);
    font(6.8, false, [110, 110, 110]);
    doc.text(
      'Data Privacy Notice (RA 10173): Audit records exclude student personal information and reference students by internal UUID only.',
      M,
      fy + 10,
      { maxWidth: W },
    );
    doc.text(`Generated by Tala on ${generated}`, M, fy + 20);
    doc.text(`Page ${p} of ${pages}`, M + W, fy + 20, { align: 'right' });
  }

  return doc;
}

export function downloadAuditLogPdf(input: AuditLogPdfInput): void {
  buildAuditLogPdf(input).save(auditLogPdfFileName(input.generatedAt));
}
