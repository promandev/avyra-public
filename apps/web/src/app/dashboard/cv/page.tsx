import { getTranslations } from 'next-intl/server';

import { cvRuntime } from '@/lib/cv/runtime';
import { getCurrentBankRow, listGenericCvs } from '@/lib/cv/store';
import { getSuperAdminSession } from '@/lib/super-admin';
import { PageHeader } from '../_components/page-header';
import { CvClient, type WorkerProblem } from './_components/cv-client';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations('cv');
  return { title: t('title') };
}

export default async function CvPage() {
  const t = await getTranslations('cv');
  const session = await getSuperAdminSession();
  const userId = session?.user?.id ?? '';
  const [health, bank, genericCvs] = await Promise.all([
    cvRuntime().worker.health(),
    getCurrentBankRow(userId),
    listGenericCvs(userId),
  ]);
  const workerProblem: WorkerProblem = !health.ok
    ? health.code === 'not_configured'
      ? 'not_configured'
      : 'unreachable'
    : health.hasToken
      ? null
      : 'no_token';

  return (
    <div className="container py-10">
      <PageHeader title={t('title')} />
      <CvClient workerProblem={workerProblem} hasBank={bank !== null} genericCvs={genericCvs} />
    </div>
  );
}
