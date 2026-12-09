import React from 'react';
import type { Metadata } from 'next';
import { MainAppClient } from '../components/MainAppClient';
import {
  fetchTaskForMetadata,
  buildTaskMetadata,
  DEFAULT_SITE_TITLE,
  DEFAULT_SITE_DESCRIPTION,
} from '../lib/serverTaskHelper';

type PageProps = {
  params?: Promise<Record<string, string | string[] | undefined>>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
};

/**
 * Server-Side Dynamic Metadata for Next.js App Router
 * When a task link (e.g. ?taskId=1791124942374) is shared into Telegram, Zalo, Slack, Facebook,
 * this fetches task details from Firebase on the server and delivers rich Open Graph meta tags!
 */
export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const searchParams = props.searchParams ? await props.searchParams : {};
  const rawTaskId = (searchParams.taskId || searchParams.task || searchParams.openTaskId) as string | undefined;

  if (rawTaskId && typeof rawTaskId === 'string') {
    const task = await fetchTaskForMetadata(rawTaskId);
    if (task) {
      return buildTaskMetadata(task, rawTaskId);
    }
  }

  return {
    title: DEFAULT_SITE_TITLE,
    description: DEFAULT_SITE_DESCRIPTION,
    openGraph: {
      title: DEFAULT_SITE_TITLE,
      description: DEFAULT_SITE_DESCRIPTION,
      url: process.env.NEXT_PUBLIC_SITE_URL || 'https://www.sahotask.site',
      siteName: 'Saho Task System',
      type: 'website',
    },
  };
}

export default function Home() {
  return <MainAppClient />;
}
