import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { Workstation } from '@/types/api';

export type PaperSize = 'a4' | 'letter';

const PAPER_DIMS: Record<PaperSize, { w: number; h: number }> = {
  a4: { w: 8.27, h: 11.69 },
  letter: { w: 8.5, h: 11.0 },
};

const STICKER_IN = 2.5;
const COLS = 3;
const ROWS = 4;
const PER_PAGE = COLS * ROWS;

/**
 * Generates a client-side PDF with exact 2.5" x 2.5" workstation QR stickers (3 x 4 = 12/page),
 * dashed cut guides, full room name, vector QR modules (ECC H), and bold PC-XX label.
 */
export function generateWorkstationStickerPdf(opts: {
  roomName: string;
  workstations: Workstation[];
  paper: PaperSize;
}) {
  const { roomName, paper } = opts;
  const items = [...opts.workstations]
    .filter((w) => Boolean(w.qr_token))
    .sort((a, b) => a.pc_number - b.pc_number);

  const { w: pageW, h: pageH } = PAPER_DIMS[paper];
  const marginX = (pageW - COLS * STICKER_IN) / 2;
  const marginY = (pageH - ROWS * STICKER_IN) / 2;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'in', format: paper });

  items.forEach((ws, idx) => {
    if (idx > 0 && idx % PER_PAGE === 0) doc.addPage(paper, 'portrait');
    const slot = idx % PER_PAGE;
    const col = slot % COLS;
    const row = Math.floor(slot / COLS);
    const x = marginX + col * STICKER_IN;
    const y = marginY + row * STICKER_IN;

    // Dashed cut guide around the 2.5" x 2.5" sticker
    doc.setDrawColor(160, 170, 185);
    doc.setLineWidth(0.01);
    doc.setLineDashPattern([0.06, 0.06], 0);
    doc.rect(x, y, STICKER_IN, STICKER_IN);
    doc.setLineDashPattern([], 0);

    // Full laboratory room name at top (auto-fitted to 2.2" width)
    doc.setTextColor(15, 42, 74); // navy #0F2A4A
    doc.setFont('helvetica', 'bold');
    let roomFont = 9.5;
    doc.setFontSize(roomFont);
    while (roomFont > 6.5 && doc.getTextWidth(roomName) > 2.2) {
      roomFont -= 0.5;
      doc.setFontSize(roomFont);
    }
    const roomLines = doc.splitTextToSize(roomName, 2.2) as string[];
    doc.text(roomLines.slice(0, 2), x + STICKER_IN / 2, y + 0.24, { align: 'center', lineHeightFactor: 1.15 });

    // Vector QR code (ECC H) centered inside sticker
    const qr = QRCode.create(ws.qr_token!, { errorCorrectionLevel: 'H' });
    const count = qr.modules.size;
    const qrSize = 1.52;
    const cell = qrSize / count;
    const qrX = x + (STICKER_IN - qrSize) / 2;
    const qrY = y + 0.46;

    doc.setFillColor(11, 25, 44); // ink #0B192C
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.modules.get(r, c)) {
          doc.rect(qrX + c * cell, qrY + r * cell, cell, cell, 'F');
        }
      }
    }

    // Bold PC-XX label at bottom
    doc.setTextColor(11, 25, 44);
    doc.setFont('courier', 'bold');
    doc.setFontSize(14);
    doc.text(`PC-${String(ws.pc_number).padStart(2, '0')}`, x + STICKER_IN / 2, y + 2.28, { align: 'center' });
  });

  const slug = roomName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'lab';
  doc.save(`smartlab_qr_stickers_${slug}_${paper}.pdf`);
}
