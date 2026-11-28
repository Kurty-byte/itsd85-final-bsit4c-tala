import React, { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Modal } from './modal';
import { StatusBadge } from './status-badge';
import { Button } from '@/components/ui/button';
import { copyText } from '@/lib/copy';
import type { Workstation } from '@/types/api';
import { Check, Copy } from 'lucide-react';

interface ShowQrModalProps {
  workstation: Workstation | null;
  roomName: string;
  canCopyToken?: boolean;
  onClose: () => void;
}

export const ShowQrModal: React.FC<ShowQrModalProps> = ({ workstation, roomName, canCopyToken = false, onClose }) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const copied = workstation !== null && copiedId === workstation.id;

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const handleCopy = async () => {
    if (!workstation?.qr_token) return;
    if (await copyText(workstation.qr_token, 'Workstation QR token copied')) {
      setCopiedId(workstation.id);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setCopiedId(null);
        timerRef.current = null;
      }, 2000);
    }
  };

  return (
    <Modal
      isOpen={workstation !== null}
      onClose={onClose}
      title={workstation ? `PC-${String(workstation.pc_number).padStart(2, '0')} · Static QR` : 'Workstation QR'}
      subtitle={roomName}
      maxWidth="sm:max-w-md"
    >
      {workstation && (
        <div className="flex flex-col items-center text-center space-y-4 py-2">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="font-mono font-bold text-base text-ink">
              PC-{String(workstation.pc_number).padStart(2, '0')}
            </span>
            <span className="text-ink-muted">·</span>
            <span className="font-display font-semibold text-sm text-ink">{roomName}</span>
            <StatusBadge status={workstation.status} size="sm" />
          </div>

          {workstation.qr_token ? (
            <div className="p-4 bg-white rounded-2xl border border-hairline shadow-xs">
              <QRCodeSVG value={workstation.qr_token} size={264} level="H" includeMargin />
            </div>
          ) : (
            <div className="p-6 text-xs text-ink-muted rounded-xl bg-surface-low border border-hairline">
              QR token is not available for this workstation.
            </div>
          )}

          <div className="font-mono font-bold text-lg text-ink tracking-wide">
            PC-{String(workstation.pc_number).padStart(2, '0')}
          </div>

          <p className="text-xs text-ink-muted max-w-xs">
            Students can scan this code directly from the Student PWA live camera to claim this workstation.
          </p>

          <div className="flex items-center justify-center gap-2 w-full pt-2 border-t border-hairline">
            {canCopyToken && workstation.qr_token && (
              <Button type="button" variant="subtle" size="sm" onClick={handleCopy} className="gap-1.5 text-xs">
                {copied ? <Check className="w-3.5 h-3.5 text-status-teal-dot" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy Token'}
              </Button>
            )}
            <Button type="button" variant="primary" size="sm" onClick={onClose} className="text-xs">
              Done
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
};
