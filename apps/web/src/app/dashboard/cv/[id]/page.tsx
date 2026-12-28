import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { getPostingDetail } from '@/lib/cv/store';
import { getSuperAdminSession } from '@/lib/super-admin';
import type { PostingDetail as Detail } from '../_components/api';
import { PostingDetail } from '../_components/posting-detail';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props) {
  const t = await getTranslations('cv');
  const session = await getSuperAdminSession();
  const detail = session?.user?.id ? await getPostingDetail(session.user.id, (await params).id) : null;
  return { title: detail?.title ? `${detail.title} · ${t('title')}` : t('title') };
}

export default async function CvPostingPage({ params }: Props) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const session = await getSuperAdminSession();
  const detail = session?.user?.id ? await getPostingDetail(session.user.id, id) : null;
  if (!detail) notFound();
  // Fechas a texto: lo mismo que devuelve la API que la página consulta después.
  const initial = JSON.parse(JSON.stringify(detail)) as Detail;
  return (
    <div className="container py-6 sm:py-10">
      <PostingDetail initial={initial} />
    </div>
  );
}
