import React from 'react';
import type { Metadata } from 'next';
import { MainAppClient } from '../../../components/MainAppClient';
import {
  fetchTaskForMetadata,
  buildTaskMetadata,
  DEFAULT_SITE_TITLE,
  DEFAULT_SITE_DESCRIPTION,
} from '../../../lib/serverTaskHelper';

export const dynamic = 'force-dynamic';

type TaskPageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
};

/**
 * Server-Side Dynamic Metadata for dedicated task URLs: /task/[id]
 */
export async function generateMetadata(props: TaskPageProps): Promise<Metadata> {
  const params = await props.params;
  const rawTaskId = params.id;

  if (rawTaskId) {
    const task = await fetchTaskForMetadata(rawTaskId);
    if (task) {
      return buildTaskMetadata(task, rawTaskId);
    }
  }

  return {
    title: DEFAULT_SITE_TITLE,
    description: DEFAULT_SITE_DESCRIPTION,
  };
}

export default function TaskPage() {
  return <MainAppClient />;
}
