import React from 'react';
import { CatalogPanel, type CatalogConfig, type CatalogPanelHandle } from './CatalogPanel';
import { useCreateSubject, useBulkSubjects, useDeleteSubject, useImportSubjects, useSubjects, useUpdateSubject } from '@/lib/queries';

const config = {
  noun: 'subject',
  fields: [
    { key: 'code', label: 'Code', placeholder: 'e.g. CISC 101', maxLength: 50 },
    { key: 'title', label: 'Title', placeholder: 'e.g. Introduction to Computing Laboratory', maxLength: 150 },
  ],
  csvHelp: 'Subject Code, Subject Title',
  templateKind: 'subjects',
  useList: useSubjects,
  useCreate: useCreateSubject,
  useUpdate: useUpdateSubject,
  useDelete: useDeleteSubject,
  useBulkDelete: useBulkSubjects,
  useImport: useImportSubjects,
} as unknown as CatalogConfig;

export const SubjectsPanel: React.FC<{ ref?: React.Ref<CatalogPanelHandle> }> = ({ ref }) => <CatalogPanel ref={ref} config={config} />;
