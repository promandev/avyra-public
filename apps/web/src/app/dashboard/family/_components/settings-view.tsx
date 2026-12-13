'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import QRCode from 'react-qr-code';

import type { FamilyCalendarView } from '@/lib/family-calendars';
import { MEMBER_COLORS, MEMBER_EMOJIS, type MemberKind } from '@/lib/family-types';
import type { KioskControlView } from '@/lib/kiosk-control';
import {
  addKiosk,
  moveMember,
  removeCalendar,
  removeMember,
  renameKiosk,
  revokeKiosk,
  saveCalendar,
  saveMember,
} from '../actions';
import { formatDay, formatStamp } from './format';
import { KioskControlPanel } from './kiosk-control';
import {
  card,
  Chip,
  Dot,
  ErrorText,
  Field,
  FormSheet,
  ghostButton,
  Group,
  iconButton,
  inputClass,
  primaryButton,
  useRunAction,
} from './ui';

export interface MemberItem {
  id: string;
  name: string;
  kind: MemberKind;
  color: string;
  emoji: string | null;
  birthDate: string | null;
  userId: string | null;
}

export interface KioskItem {
  id: string;
  name: string;
  locale: 'es' | 'en' | 'fr';
  lastSeenAt: Date | null;
  revokedAt: Date | null;
}

export interface AdminData {
  calendars: FamilyCalendarView[];
  presets: { id: string; name: string; color: string }[];
  kiosks: KioskItem[];
  /** Por id, sólo las no revocadas. */
  controls: Record<string, KioskControlView>;
}

export function SettingsView({
  members,
  users,
  admin,
}: {
  members: MemberItem[];
  users: { id: string; name: string }[];
  /** `null` para quien no es propietario ni admin: ni siquiera recibe los datos. */
  admin: AdminData | null;
}) {
  const t = useTranslations('family');
  return (
    <div className="space-y-4">
      <MembersBlock members={members} users={users} />
      {admin ? (
        <>
          <CalendarsBlock calendars={admin.calendars.filter((c) => c.kind === 'calendar')} members={members} />
          <TeamsBlock
            calendars={admin.calendars.filter((c) => c.kind === 'football')}
            presets={admin.presets}
            members={members}
          />
          <KiosksBlock kiosks={admin.kiosks} controls={admin.controls} />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t('settings.adminOnly')}</p>
      )}
    </div>
  );
}

function BlockHeader({
  title,
  hint,
  addLabel,
  onAdd,
}: {
  title: string;
  hint?: string;
  addLabel: string;
  onAdd: () => void;
}) {
  return (
    <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold">{title}</h2>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <button type="button" onClick={onAdd} className={primaryButton}>
        <Plus className="size-4" />
        {addLabel}
      </button>
    </div>
  );
}

function ColorChips({ selected }: { selected: string }) {
  const t = useTranslations('family');
  return (
    <Group label={t('settings.color')}>
      {MEMBER_COLORS.map((color) => (
        <Chip key={color} type="radio" name="color" value={color} defaultChecked={selected.toUpperCase() === color} title={color}>
          <span className="size-4 rounded-full" style={{ background: color }} />
          <span className="sr-only">{color}</span>
        </Chip>
      ))}
    </Group>
  );
}

/* ---------- personas ---------- */

function MembersBlock({ members, users }: { members: MemberItem[]; users: { id: string; name: string }[] }) {
  const t = useTranslations('family');
  const tc = useTranslations('common');
  const locale = useLocale();
  const [editing, setEditing] = useState<{ member?: MemberItem } | null>(null);
  const { run, pending, error } = useRunAction();
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const member = editing?.member;

  return (
    <section className={card}>
      <BlockHeader
        title={t('settings.members')}
        hint={t('settings.membersHint')}
        addLabel={t('settings.addMember')}
        onAdd={() => setEditing({})}
      />
      <ErrorText code={error} />
      {members.length === 0 && <p className="text-sm text-muted-foreground">{t('settings.noMembers')}</p>}
      <ul className="divide-y divide-border">
        {members.map((m, i) => (
          <li key={m.id} className="flex items-center gap-1 py-1">
            <Dot color={m.color} />
            <span className="ml-1 min-w-0 flex-1">
              <span className="block break-words text-sm">
                {m.emoji} {m.name}
              </span>
              <span className="block text-xs text-muted-foreground">
                {t(`settings.${m.kind}`)}
                {m.birthDate && ` · 🎂 ${formatDay(locale, m.birthDate, { day: 'numeric', month: 'long', year: 'numeric' })}`}
                {m.userId && userName.has(m.userId) && ` · ${userName.get(m.userId)}`}
              </span>
            </span>
            <button type="button" className={iconButton} disabled={pending || i === 0} aria-label={t('settings.moveUp')} onClick={() => run(() => moveMember(m.id, -1))}>
              <ArrowUp className="size-4" />
            </button>
            <button type="button" className={iconButton} disabled={pending || i === members.length - 1} aria-label={t('settings.moveDown')} onClick={() => run(() => moveMember(m.id, 1))}>
              <ArrowDown className="size-4" />
            </button>
            <button type="button" className={iconButton} aria-label={t('settings.editMember')} onClick={() => setEditing({ member: m })}>
              <Pencil className="size-4" />
            </button>
            <button type="button" className={iconButton} aria-label={tc('delete')} onClick={() => run(() => removeMember(m.id), t('settings.confirmDeleteMember', { name: m.name }))}>
              <Trash2 className="size-4" />
            </button>
          </li>
        ))}
      </ul>

      {editing && (
        <FormSheet
          title={member ? t('settings.editMember') : t('settings.addMember')}
          action={saveMember}
          onClose={() => setEditing(null)}
        >
          {member && <input type="hidden" name="id" value={member.id} />}
          <Field label={t('settings.memberName')}>
            <input name="name" required maxLength={40} defaultValue={member?.name} className={inputClass} />
          </Field>
          <Group label={t('settings.kind')}>
            {(['adult', 'child'] as const).map((kind) => (
              <Chip key={kind} type="radio" name="kind" value={kind} defaultChecked={(member?.kind ?? 'adult') === kind}>
                {t(`settings.${kind}`)}
              </Chip>
            ))}
          </Group>
          <ColorChips selected={member?.color ?? MEMBER_COLORS[members.length % MEMBER_COLORS.length]!} />
          <Group label={t('settings.emoji')}>
            {['', ...MEMBER_EMOJIS].map((emoji) => (
              <Chip key={emoji || 'none'} type="radio" name="emoji" value={emoji} defaultChecked={(member?.emoji ?? '') === emoji}>
                {emoji || '—'}
              </Chip>
            ))}
          </Group>
          <Field label={t('settings.birthDate')}>
            <input type="date" name="birthDate" defaultValue={member?.birthDate ?? ''} className={inputClass} />
          </Field>
          <Field label={t('settings.linkedUser')}>
            <select name="userId" defaultValue={member?.userId ?? ''} className={inputClass}>
              <option value="">{t('settings.noUser')}</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Field>
        </FormSheet>
      )}
    </section>
  );
}

/* ---------- calendarios externos y equipos ---------- */

function CalendarRow({
  calendar,
  members,
  onEdit,
  onDelete,
  deleteLabel,
}: {
  calendar: FamilyCalendarView;
  members: MemberItem[];
  onEdit: () => void;
  onDelete: () => void;
  deleteLabel: string;
}) {
  const t = useTranslations('family');
  const locale = useLocale();
  const owner = members.find((m) => m.id === calendar.memberId);
  return (
    <li className="py-1">
      <div className="flex items-center gap-1">
        <Dot color={calendar.color} />
        <span className={`ml-1 min-w-0 flex-1 ${calendar.enabled ? '' : 'opacity-60'}`}>
          <span className="block break-words text-sm">{calendar.name}</span>
          <span className="block break-words text-xs text-muted-foreground">
            {calendar.urlHost}
            {owner && ` · ${owner.name}`}
            {' · '}
            {calendar.lastSuccessAt
              ? t('settings.lastSync', { date: formatStamp(locale, calendar.lastSuccessAt) })
              : t('settings.neverSynced')}
          </span>
        </span>
        <button type="button" className={iconButton} aria-label={t('settings.editCalendar')} onClick={onEdit}>
          <Pencil className="size-4" />
        </button>
        <button type="button" className={iconButton} aria-label={deleteLabel} title={deleteLabel} onClick={onDelete}>
          <Trash2 className="size-4" />
        </button>
      </div>
      <ErrorText code={calendar.lastError ?? undefined} tone="warning" />
    </li>
  );
}

function CalendarSheet({
  kind,
  calendar,
  members,
  onClose,
}: {
  kind: 'calendar' | 'football';
  calendar?: FamilyCalendarView;
  members: MemberItem[];
  onClose: () => void;
}) {
  const t = useTranslations('family');
  const title = calendar
    ? t('settings.editCalendar')
    : kind === 'football'
      ? t('settings.customTeam')
      : t('settings.addCalendar');
  return (
    <FormSheet title={title} action={saveCalendar} onClose={onClose}>
      <input type="hidden" name="kind" value={kind} />
      {calendar && <input type="hidden" name="id" value={calendar.id} />}
      <Field label={t('settings.calendarName')}>
        <input name="name" required maxLength={40} defaultValue={calendar?.name} className={inputClass} />
      </Field>
      {!calendar?.preset && (
        <Field label={t('settings.url')} hint={calendar ? t('settings.urlKeep') : undefined}>
          <input
            type="text"
            inputMode="url"
            name="url"
            required={!calendar}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="https://…/calendar.ics"
            className={inputClass}
          />
        </Field>
      )}
      <ColorChips selected={calendar?.color ?? MEMBER_COLORS[5]} />
      <Field label={t('settings.linkedMember')}>
        <select name="memberId" defaultValue={calendar?.memberId ?? ''} className={inputClass}>
          <option value="">{t('wholeFamily')}</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </Field>
      {calendar && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="enabled" defaultChecked={calendar.enabled} className="size-4 accent-primary" />
          {t('settings.enabled')}
        </label>
      )}
    </FormSheet>
  );
}

function CalendarsBlock({ calendars, members }: { calendars: FamilyCalendarView[]; members: MemberItem[] }) {
  const t = useTranslations('family');
  const tc = useTranslations('common');
  const [editing, setEditing] = useState<{ calendar?: FamilyCalendarView } | null>(null);
  const { run, error } = useRunAction();

  return (
    <section className={card}>
      <BlockHeader
        title={t('settings.calendars')}
        hint={t('settings.calendarsHint')}
        addLabel={t('settings.addCalendar')}
        onAdd={() => setEditing({})}
      />
      <ErrorText code={error} />
      {calendars.length === 0 && <p className="text-sm text-muted-foreground">{t('settings.noCalendars')}</p>}
      <ul className="divide-y divide-border">
        {calendars.map((c) => (
          <CalendarRow
            key={c.id}
            calendar={c}
            members={members}
            deleteLabel={tc('delete')}
            onEdit={() => setEditing({ calendar: c })}
            onDelete={() => run(() => removeCalendar(c.id), t('settings.confirmDeleteCalendar', { name: c.name }))}
          />
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">{t('settings.calendarsAlexa')}</p>
      {editing && (
        <CalendarSheet kind="calendar" calendar={editing.calendar} members={members} onClose={() => setEditing(null)} />
      )}
    </section>
  );
}

function TeamsBlock({
  calendars,
  presets,
  members,
}: {
  calendars: FamilyCalendarView[];
  presets: AdminData['presets'];
  members: MemberItem[];
}) {
  const t = useTranslations('family');
  const [editing, setEditing] = useState<{ calendar?: FamilyCalendarView } | null>(null);
  const { run, pending, error, warning } = useRunAction();
  const followed = new Set(calendars.map((c) => c.preset));

  const follow = (preset: string) => {
    const form = new FormData();
    form.set('preset', preset);
    form.set('kind', 'football');
    return saveCalendar({}, form);
  };

  return (
    <section className={card}>
      <BlockHeader title={t('settings.teams')} addLabel={t('settings.customTeam')} onAdd={() => setEditing({})} />
      <div className="mb-2 flex flex-wrap gap-2">
        {presets
          .filter((p) => !followed.has(p.id))
          .map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={pending}
              className={`${ghostButton} border border-border`}
              onClick={() => run(() => follow(p.id))}
            >
              <Dot color={p.color} />
              {t('settings.follow')} · {p.name}
            </button>
          ))}
      </div>
      <ErrorText code={error} />
      <ErrorText code={warning} tone="warning" />
      <ul className="divide-y divide-border">
        {calendars.map((c) => (
          <CalendarRow
            key={c.id}
            calendar={c}
            members={members}
            deleteLabel={t('settings.unfollow')}
            onEdit={() => setEditing({ calendar: c })}
            onDelete={() => run(() => removeCalendar(c.id), t('settings.confirmUnfollow', { name: c.name }))}
          />
        ))}
      </ul>
      {editing && (
        <CalendarSheet kind="football" calendar={editing.calendar} members={members} onClose={() => setEditing(null)} />
      )}
    </section>
  );
}

/* ---------- pantallas de kiosco ---------- */

/** La dirección recién creada: QR, copiar y los pasos en el iPad. No se vuelve a enseñar. */
function KioskCreated({ url, onClose }: { url: string; onClose: () => void }) {
  const t = useTranslations('family');
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // Sin HTTPS no hay portapapeles: el campo queda para copiarlo a mano.
    }
  };

  return (
    <>
      <p className="text-sm font-medium">{t('settings.createdTitle')}</p>
      <div className="mx-auto w-fit rounded-xl bg-white p-3">
        <QRCode value={url} size={200} />
      </div>
      <div className="flex gap-2">
        <input
          readOnly
          value={url}
          onFocus={(e) => e.target.select()}
          className={`${inputClass} font-mono text-xs`}
          aria-label={t('settings.createdTitle')}
        />
        <button type="button" onClick={copy} className={ghostButton}>
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          {copied ? t('settings.copied') : t('settings.copy')}
        </button>
      </div>
      <p className="text-xs text-muted-foreground">{t('settings.urlOnce')}</p>
      <div>
        <p className="text-sm font-medium">{t('settings.stepsTitle')}</p>
        <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>{t('settings.step1')}</li>
          <li>{t('settings.step2')}</li>
          <li>{t('settings.step3')}</li>
          <li>{t('settings.step4')}</li>
        </ol>
      </div>
      <p className="rounded-md bg-state-light/15 px-3 py-2 text-sm">{t('settings.batteryNote')}</p>
      <button type="button" onClick={onClose} className={`${primaryButton} w-full`}>
        {t('close')}
      </button>
    </>
  );
}

function KiosksBlock({ kiosks, controls }: { kiosks: KioskItem[]; controls: AdminData['controls'] }) {
  const t = useTranslations('family');
  const locale = useLocale();
  const [editing, setEditing] = useState<{ kiosk?: KioskItem } | null>(null);
  const { run, error } = useRunAction();
  const close = () => setEditing(null);
  const kiosk = editing?.kiosk;

  return (
    <section className={card}>
      <BlockHeader
        title={t('settings.kiosks')}
        hint={t('settings.kiosksHint')}
        addLabel={t('settings.addKiosk')}
        onAdd={() => setEditing({})}
      />
      <ErrorText code={error} />
      {kiosks.length === 0 && <p className="text-sm text-muted-foreground">{t('settings.noKiosks')}</p>}
      <ul className="divide-y divide-border">
        {kiosks.map((k) => (
          <li key={k.id} className={`flex flex-wrap items-center gap-1 py-1 ${k.revokedAt ? 'opacity-60' : ''}`}>
            <span className="min-w-0 flex-1">
              <span className="block break-words text-sm">{k.name}</span>
              <span className="block text-xs text-muted-foreground">
                {k.revokedAt
                  ? t('settings.revoked')
                  : k.lastSeenAt
                    ? t('settings.lastSeen', { date: formatStamp(locale, k.lastSeenAt) })
                    : t('settings.neverSeen')}
              </span>
            </span>
            {!k.revokedAt && (
              <>
                <button type="button" className={iconButton} aria-label={t('settings.rename')} onClick={() => setEditing({ kiosk: k })}>
                  <Pencil className="size-4" />
                </button>
                <button
                  type="button"
                  className={`${ghostButton} text-destructive hover:text-destructive`}
                  onClick={() => run(() => revokeKiosk(k.id), t('settings.confirmRevoke', { name: k.name }))}
                >
                  {t('settings.revoke')}
                </button>
              </>
            )}
            {controls[k.id] && <KioskControlPanel id={k.id} view={controls[k.id]!} />}
          </li>
        ))}
      </ul>

      {editing && (
        <FormSheet
          title={kiosk ? t('settings.rename') : t('settings.addKiosk')}
          action={kiosk ? renameKiosk : addKiosk}
          onClose={close}
          success={
            kiosk ? undefined : (state) => (state.kioskUrl ? <KioskCreated url={state.kioskUrl} onClose={close} /> : null)
          }
        >
          {kiosk && <input type="hidden" name="id" value={kiosk.id} />}
          <Field label={t('settings.kioskName')}>
            <input
              name="name"
              required
              maxLength={40}
              defaultValue={kiosk?.name}
              placeholder={t('settings.kioskNamePlaceholder')}
              className={inputClass}
            />
          </Field>
          <Field label={t('settings.language')}>
            <select name="locale" defaultValue={kiosk?.locale ?? locale} className={inputClass}>
              <option value="es">Español</option>
              <option value="en">English</option>
              <option value="fr">Français</option>
            </select>
          </Field>
        </FormSheet>
      )}
    </section>
  );
}
