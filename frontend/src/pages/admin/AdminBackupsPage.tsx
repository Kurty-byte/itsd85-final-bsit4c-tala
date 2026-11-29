import React, { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { toast } from 'sonner';
import { downloadBlob, errorMessage } from '@/lib/api';
import { downloadBackup, useBackups, useCreateBackup } from '@/lib/queries';
import { DataTable } from '@/components/app/data-table';
import { PageHeader } from '@/components/app/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { cn } from '@/lib/utils';
import type { BackupItem, BackupKind } from '@/types/api';
import { DatabaseBackup, Download, HardDriveDownload, Loader2, TerminalSquare } from 'lucide-react';

const BACKUP_KIND_LABEL: Record<BackupKind, string> = {
  nightly: 'Nightly',
  manual: 'Manual',
  'pre-migration': 'Pre-migration',
};

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

const when = (iso: string) => new Date(iso).toLocaleString();

export const AdminBackupsPage: React.FC = () => {
  const q = useBackups();
  const create = useCreateBackup();
  const [downloading, setDownloading] = useState<string | null>(null);
  const data = q.data;
  const items = data?.items ?? [];
  const failed = data?.enabled ? Object.values(data.last_run).filter((r) => r && !r.ok) : [];

  const download = async (name: string) => {
    setDownloading(name);
    try {
      downloadBlob(await downloadBackup(name), name);
    } catch (err) {
      toast.error(`Download failed: ${errorMessage(err)}`);
    } finally {
      setDownloading(null);
    }
  };

  const backUpNow = () =>
    create.mutate(undefined, {
      onSuccess: (b) => toast.success(`Backup created: ${b.name} (${formatBytes(b.size_bytes)})`),
      onError: (err) => toast.error(`Backup failed: ${errorMessage(err)}`),
    });

  const columns: ColumnDef<BackupItem>[] = [
    {
      id: 'created_at',
      header: 'When',
      accessorFn: (b) => b.created_at,
      meta: { className: 'font-mono text-xs tabular-nums text-ink' },
      cell: ({ row: { original: b } }) => (
        <div>
          <div>{when(b.created_at)}</div>
          <div className="text-[11px] text-ink-muted">{b.name}</div>
        </div>
      ),
    },
    {
      id: 'kind',
      header: 'Kind',
      accessorFn: (b) => b.kind,
      cell: ({ row: { original: b } }) => (
        <Badge
          variant="secondary"
          className={cn(
            b.kind === 'nightly' && 'bg-status-slate-bg text-status-slate-text',
            b.kind === 'manual' && 'bg-status-blue-bg text-status-blue-text',
            b.kind === 'pre-migration' && 'bg-status-amber-bg text-status-amber-text',
          )}
        >
          {BACKUP_KIND_LABEL[b.kind]}
        </Badge>
      ),
    },
    {
      id: 'size_bytes',
      header: 'Size',
      accessorFn: (b) => b.size_bytes,
      meta: { align: 'right', className: 'font-mono text-xs tabular-nums text-ink-secondary' },
      cell: ({ row: { original: b } }) => formatBytes(b.size_bytes),
    },
    {
      id: 'download',
      header: '',
      enableSorting: false,
      meta: { align: 'right' },
      cell: ({ row: { original: b } }) => (
        <Button
          type="button"
          variant="subtle"
          size="sm"
          className="text-xs gap-1.5 cursor-pointer"
          disabled={downloading !== null}
          onClick={() => void download(b.name)}
        >
          {downloading === b.name ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
          Download
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Backups"
        description="Encrypted database backups. One runs every night at 02:00 and before every database migration. Files stay encrypted when downloaded."
        badge={
          data?.enabled && (
            <Badge variant="secondary" className="bg-surface-low text-ink-secondary border border-hairline font-mono text-xs tabular-nums">
              Next nightly {when(data.next_nightly_at)}
            </Badge>
          )
        }
        actions={
          <Button
            type="button"
            variant="primary"
            className="text-xs gap-2 shadow-xs cursor-pointer"
            disabled={!data?.enabled || create.isPending}
            onClick={backUpNow}
          >
            {create.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <DatabaseBackup className="w-3.5 h-3.5" />}
            {create.isPending ? 'Backing up…' : 'Back up now'}
          </Button>
        }
      />

      {q.isError && (
        <Alert variant="destructive" className="py-2.5 px-3.5">
          <AlertDescription className="text-xs">Failed to load backups: {errorMessage(q.error)}</AlertDescription>
        </Alert>
      )}

      {data && !data.enabled && (
        <Alert className="py-2.5 px-3.5">
          <AlertDescription className="text-xs">
            Backups are off: <span className="font-mono">BACKUP_ENCRYPTION_KEY</span> is not set on the server.
          </AlertDescription>
        </Alert>
      )}

      {failed.map((r) => (
        <Alert key={r!.kind} variant="destructive" className="py-2.5 px-3.5">
          <AlertDescription className="text-xs">
            Last {BACKUP_KIND_LABEL[r!.kind].toLowerCase()} backup failed {when(r!.started_at)}:{' '}
            <span className="font-mono break-all">{r!.error}</span>
          </AlertDescription>
        </Alert>
      ))}

      <DataTable
        tableId="admin-backups"
        columns={columns}
        data={items}
        getRowId={(b) => b.name}
        isLoading={q.isPending && !data}
        isFetching={q.isFetching}
        empty={
          <Empty className="py-12">
            <EmptyMedia><HardDriveDownload className="w-8 h-8 text-ink-muted/50" /></EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No backups yet</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">
                The first nightly backup runs at 02:00, or press “Back up now”.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />

      <div className="flex gap-3 px-4 py-3 bg-surface-low rounded-xl border border-hairline text-[13px] text-ink-secondary">
        <TerminalSquare className="w-4 h-4 shrink-0 mt-0.5 text-ink-muted" />
        <div>
          <span className="font-semibold text-ink">Restoring is done from the server terminal, not here.</span> It replaces the whole
          database and needs the backend stopped. Follow <span className="font-mono">docs/BACKUP.md</span>. Keep a copy of{' '}
          <span className="font-mono">BACKUP_ENCRYPTION_KEY</span> off this machine: without it no backup can be opened.
        </div>
      </div>
    </div>
  );
};
