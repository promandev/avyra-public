'use client';

import { useState } from 'react';
import { Pencil, Pin, PinOff, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { NOTE_COLORS, NOTE_MAX_LENGTH, type NoteColor } from '@/lib/family-types';
import { pinNote, removeNote, saveNote } from '../actions';
import { Chip, ErrorText, Field, FormSheet, Group, inputClass, primaryButton, useRunAction } from './ui';

export interface NoteItem {
  id: string;
  body: string;
  color: string;
  pinned: boolean;
  authorName: string;
}

/** Los mismos cuatro colores que en el kiosco, con texto oscuro en los dos temas. */
const PAPER: Record<NoteColor, string> = {
  yellow: 'bg-[#f5d565]',
  green: 'bg-[#8fd19e]',
  blue: 'bg-[#8ec5fc]',
  pink: 'bg-[#f7a8c4]',
};

const paper = (color: string) => PAPER[color as NoteColor] ?? PAPER.yellow;

const noteButton = 'flex size-9 items-center justify-center rounded-lg text-black/60 transition hover:bg-black/10 hover:text-black';

export function NotesView({ notes }: { notes: NoteItem[] }) {
  const t = useTranslations('family');
  const tc = useTranslations('common');
  const [editing, setEditing] = useState<{ note?: NoteItem } | null>(null);
  const { run, error } = useRunAction();
  const close = () => setEditing(null);
  const note = editing?.note;

  return (
    <div className="space-y-4">
      <button type="button" onClick={() => setEditing({})} className={primaryButton}>
        <Plus className="size-4" />
        {t('notes.newNote')}
      </button>
      <ErrorText code={error} />
      {notes.length === 0 && <p className="text-sm text-muted-foreground">{t('notes.empty')}</p>}

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {notes.map((n) => (
          <li key={n.id} className={`flex flex-col rounded-2xl p-4 text-[#17181b] ${paper(n.color)}`}>
            <p className="flex-1 whitespace-pre-wrap break-words text-sm">{n.body}</p>
            <div className="mt-2 flex items-center">
              <span className="min-w-0 flex-1 truncate text-xs text-black/60">{n.authorName}</span>
              <button type="button" className={noteButton} aria-label={n.pinned ? t('notes.unpin') : t('notes.pin')} aria-pressed={n.pinned} onClick={() => run(() => pinNote(n.id, !n.pinned))}>
                {n.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
              </button>
              <button type="button" className={noteButton} aria-label={t('notes.editNote')} onClick={() => setEditing({ note: n })}>
                <Pencil className="size-4" />
              </button>
              <button type="button" className={noteButton} aria-label={tc('delete')} onClick={() => run(() => removeNote(n.id), t('notes.confirmDelete'))}>
                <Trash2 className="size-4" />
              </button>
            </div>
          </li>
        ))}
      </ul>

      {editing && (
        <FormSheet title={note ? t('notes.editNote') : t('notes.newNote')} action={saveNote} onClose={close}>
          {note && <input type="hidden" name="id" value={note.id} />}
          <Field label={t('notes.newNote')}>
            <textarea name="body" required rows={4} maxLength={NOTE_MAX_LENGTH} defaultValue={note?.body} placeholder={t('notes.placeholder')} className={inputClass} />
          </Field>
          <Group label={t('notes.color')}>
            {NOTE_COLORS.map((color) => (
              <Chip key={color} type="radio" name="color" value={color} defaultChecked={(note?.color ?? 'yellow') === color}>
                <span aria-hidden className={`size-4 rounded-full ${PAPER[color]}`} />
                {t(`colors.${color}`)}
              </Chip>
            ))}
          </Group>
        </FormSheet>
      )}
    </div>
  );
}
