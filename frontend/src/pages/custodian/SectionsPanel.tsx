import React, { useMemo, useState } from 'react';
import { CatalogPanel, type CatalogConfig, type CatalogPanelHandle } from './CatalogPanel';
import {
  useBulkSections,
  useCreateSection,
  useDeleteSection,
  useImportSections,
  usePutSectionStudents,
  useSections,
  useSectionStudents,
  useUpdateSection,
} from '@/lib/queries';
import { errorMessage } from '@/lib/api';
import { SlideOverDrawer } from '@/components/app/slide-over-drawer';
import { StudentPicker } from '@/components/app/student-picker';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Users } from 'lucide-react';

export const SectionsPanel: React.FC<{ ref?: React.Ref<CatalogPanelHandle> }> = ({ ref }) => {
  const [drawerSection, setDrawerSection] = useState<{ id: string; name: string } | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const sectionStudents = useSectionStudents(drawerSection?.id);
  const putSectionStudents = usePutSectionStudents();

  const config = useMemo(
    () =>
      ({
        noun: 'section',
        fields: [{ key: 'name', label: 'Name', placeholder: 'e.g. BSIT 3A', maxLength: 50 }],
        csvHelp: 'Section Name',
        templateKind: 'sections',
        extraColumns: [
          {
            id: 'student_count',
            header: 'Bound Students',
            accessorFn: (r: Record<string, unknown>) => Number(r.student_count ?? 0),
            cell: ({ row }: { row: { original: Record<string, unknown> } }) => (
              <span className="font-mono text-ink-secondary">{Number(row.original.student_count ?? 0)} student{Number(row.original.student_count ?? 0) === 1 ? '' : 's'}</span>
            ),
          },
        ],
        extraRowActions: (row: Record<string, unknown>) => [
          {
            label: 'Students',
            icon: <Users />,
            onSelect: () => {
              setDrawerError(null);
              setDrawerSection({ id: String(row.id), name: String(row.name) });
            },
          },
        ],
        useList: useSections,
        useCreate: useCreateSection,
        useUpdate: useUpdateSection,
        useDelete: useDeleteSection,
        useBulkDelete: useBulkSections,
        useImport: useImportSections,
      }) as unknown as CatalogConfig,
    [],
  );

  return (
    <>
      <CatalogPanel ref={ref} config={config} />

      <SlideOverDrawer
        isOpen={drawerSection !== null}
        onClose={() => setDrawerSection(null)}
        title={drawerSection ? `Students in ${drawerSection.name}` : 'Section Students'}
        subtitle="Students bound here auto-fill new schedules for this section. Cleared on semester rollover."
      >
        {drawerSection && (
          <div className="space-y-4 text-xs">
            {drawerError && (
              <Alert variant="destructive" className="py-2 px-3">
                <AlertDescription className="text-xs">{drawerError}</AlertDescription>
              </Alert>
            )}
            {sectionStudents.isPending ? (
              <p className="text-ink-muted">Loading students...</p>
            ) : sectionStudents.isError ? (
              <p className="text-status-red-text">{errorMessage(sectionStudents.error)}</p>
            ) : (
              <StudentPicker
                value={sectionStudents.data ?? []}
                canSearch
                disabled={putSectionStudents.isPending}
                onChange={(next) => {
                  setDrawerError(null);
                  putSectionStudents.mutate(
                    { sectionId: drawerSection.id, user_ids: next.map((s) => s.id) },
                    { onError: (e) => setDrawerError(errorMessage(e)) },
                  );
                }}
              />
            )}
          </div>
        )}
      </SlideOverDrawer>
    </>
  );
};
