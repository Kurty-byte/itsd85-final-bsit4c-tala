import React from 'react';
import { CatalogPanel, type CatalogConfig, type CatalogPanelHandle } from './CatalogPanel';
import { useCreateSection, useBulkSections, useDeleteSection, useImportSections, useSections, useUpdateSection } from '@/lib/queries';

const config = {
  noun: 'section',
  fields: [{ key: 'name', label: 'Name', placeholder: 'e.g. BSIT 3A', maxLength: 50 }],
  csvHelp: 'name',
  useList: useSections,
  useCreate: useCreateSection,
  useUpdate: useUpdateSection,
  useDelete: useDeleteSection,
  useBulkDelete: useBulkSections,
  useImport: useImportSections,
} as unknown as CatalogConfig;

export const SectionsPanel: React.FC<{ ref?: React.Ref<CatalogPanelHandle> }> = ({ ref }) => <CatalogPanel ref={ref} config={config} />;
