'use client';

import { useActionState, useEffect } from 'react';
import { BottomSheet } from '@/components/bottom-sheet';
import { Loader2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { editLight, type EditLightState } from './actions';

const initial: EditLightState = {};

export interface EditableLightData {
  id: string;
  name: string;
  model: string | null;
  haEntityId: string | null;
}

export function EditLightDialog({
  light,
  onClose,
}: {
  light: EditableLightData;
  onClose: () => void;
}) {
  const boundAction = editLight.bind(null, light.id);
  const [state, action, pending] = useActionState(boundAction, initial);
  const t = useTranslations('lights');
  const tc = useTranslations('common');

  useEffect(() => {
    if (state.success) onClose();
  }, [state.success, onClose]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return (
    <BottomSheet onClose={onClose} className="max-w-md">
          <div className="border-b border-border px-6 py-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold">{t('editTitle')}</h2>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-muted-foreground hover:bg-accent transition"
            >
              <X className="size-4" />
            </button>
          </div>

          <form action={action} className="p-6 space-y-4">
            {state.error && (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {state.error}
              </p>
            )}

            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="edit-light-name">
                {tc('name')} <span className="text-destructive">{tc('required')}</span>
              </label>
              <input
                id="edit-light-name"
                name="name"
                required
                defaultValue={light.name}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/50"
              />
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="edit-light-model">
                {tc('model')}
              </label>
              <input
                id="edit-light-model"
                name="model"
                defaultValue={light.model ?? ''}
                placeholder={t('modelPlaceholder')}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/50"
              />
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="edit-light-ha">
                {tc('haEntity')}
              </label>
              <input
                id="edit-light-ha"
                name="haEntityId"
                defaultValue={light.haEntityId ?? ''}
                placeholder={t('haPlaceholder')}
                className="w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:ring-2 focus:ring-primary/50"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md px-4 py-2 text-sm text-muted-foreground hover:bg-accent transition"
              >
                {tc('cancel')}
              </button>
              <button
                type="submit"
                disabled={pending}
                className="flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-60"
              >
                {pending && <Loader2 className="size-4 animate-spin" />}
                {tc('save')}
              </button>
            </div>
          </form>
    </BottomSheet>
  );
}
