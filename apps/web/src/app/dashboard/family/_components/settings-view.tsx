'use client';

import { useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Plus, Trash2 } from 'lucide-react';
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
  inputClass,
  primaryButton,
  RowButton,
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
      {/* Las pantallas van primero: es lo que se toca a diario; el resto se prepara una vez. */}
      {admin && <KiosksBlock kiosks={admin.kiosks} controls={admin.controls} />}
      <MembersBlock members={members} users={users} />
      {admin ? (
        <>
          <CalendarsBlock calendars={admin.calendars.filter((c) => c.kind === 'calendar')} members={members} />
          <TeamsBlock
            calendars={admin.calendars.filter((c) => c.kind === 'football')}
            presets={admin.presets}
            members={members}
          />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t('settings.adminOnly')}</p>
      )}
    </div>
  );
}

const secondaryButton = `${ghostButton} border border-border text-foreground`;

/** Título y «Añadir» en una línea; la explicación debajo, a todo el ancho. */
function BlockHeader({
  title,
  hint,
  addLabel,
  onAdd,
}: {
  title: string;
  hint?: string;
  addLabel?: string;
  onAdd?: () => void;
}) {
  const t = useTranslations('family');
  return (
    <div className="mb-2 space-y-1">
      <div className="flex min-h-10 items-center justify-between gap-3">
        <h2 className="min-w-0 text-base font-semibold">{title}</h2>
        {onAdd && (
          <button type="button" onClick={onAdd} aria-label={addLabel} className={`${secondaryButton} shrink-0`}>
            <Plus className="size-4" />
            {t('add')}
          </button>
        )}
      </div>
      {hint && <p className="max-w-prose text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Borrar (o revocar, o dejar de seguir) desde el pie de la hoja de edición. */
function DangerButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="-ml-3 flex items-center gap-2 rounded-md px-3 py-2 text-sm text-destructive transition hover:bg-destructive/10">
      <Trash2 className="size-4" />
      {label}
    </button>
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
  const position = member ? members.findIndex((m) => m.id === member.id) : -1;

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
        {members.map((m) => (
          <li key={m.id} className="py-0.5">
            <RowButton label={t('settings.editMember')} onClick={() => setEditing({ member: m })}>
              <Dot color={m.color} />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm">
                  {m.emoji} {m.name}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {t(`settings.${m.kind}`)}
                  {m.birthDate && ` · 🎂 ${formatDay(locale, m.birthDate, { day: 'numeric', month: 'short', year: 'numeric' })}`}
                  {m.userId && userName.has(m.userId) && ` · ${userName.get(m.userId)}`}
                </span>
              </span>
            </RowButton>
          </li>
        ))}
      </ul>

      {editing && (
        <FormSheet
          title={member ? t('settings.editMember') : t('settings.addMember')}
          action={saveMember}
          onClose={() => setEditing(null)}
          footer={
            member && (
              <DangerButton
                label={tc('delete')}
                onClick={() => {
                  if (run(() => removeMember(member.id), t('settings.confirmDeleteMember', { name: member.name })))
                    setEditing(null);
                }}
              />
            )
          }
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
          {member && members.length > 1 && (
            <Group label={t('settings.order')} hint={members.map((m) => m.name).join(' · ')}>
              <button type="button" className={secondaryButton} disabled={pending || position <= 0} onClick={() => run(() => moveMember(member.id, -1))}>
                <ArrowUp className="size-4" />
                {t('settings.moveUp')}
              </button>
              <button type="button" className={secondaryButton} disabled={pending || position === members.length - 1} onClick={() => run(() => moveMember(member.id, 1))}>
                <ArrowDown className="size-4" />
                {t('settings.moveDown')}
              </button>
            </Group>
          )}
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
}: {
  calendar: FamilyCalendarView;
  members: MemberItem[];
  onEdit: () => void;
}) {
  const t = useTranslations('family');
  const locale = useLocale();
  const owner = members.find((m) => m.id === calendar.memberId);
  return (
    <li className="py-0.5">
      <RowButton label={t('settings.editCalendar')} onClick={onEdit}>
        <Dot color={calendar.color} />
        <span className={`min-w-0 flex-1 ${calendar.enabled ? '' : 'opacity-60'}`}>
          <span className="block break-words text-sm">{calendar.name}</span>
          <span className="block break-words text-xs text-muted-foreground">
            {calendar.urlHost}
            {owner && ` · ${owner.name}`}
          </span>
          <span className="block text-xs text-muted-foreground">
            {calendar.lastSuccessAt
              ? t('settings.lastSync', { date: formatStamp(locale, calendar.lastSuccessAt) })
              : t('settings.neverSynced')}
          </span>
        </span>
      </RowButton>
      <ErrorText code={calendar.lastError ?? undefined} tone="warning" />
    </li>
  );
}

function CalendarSheet({
  kind,
  calendar,
  members,
  footer,
  onClose,
}: {
  kind: 'calendar' | 'football';
  calendar?: FamilyCalendarView;
  members: MemberItem[];
  footer?: ReactNode;
  onClose: () => void;
}) {
  const t = useTranslations('family');
  const title = calendar
    ? t('settings.editCalendar')
    : kind === 'football'
      ? t('settings.customTeam')
      : t('settings.addCalendar');
  return (
    <FormSheet title={title} action={saveCalendar} onClose={onClose} footer={footer}>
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
          <CalendarRow key={c.id} calendar={c} members={members} onEdit={() => setEditing({ calendar: c })} />
        ))}
      </ul>
      <p className="mt-2 max-w-prose text-xs text-muted-foreground">{t('settings.calendarsAlexa')}</p>
      {editing && (
        <CalendarSheet
          kind="calendar"
          calendar={editing.calendar}
          members={members}
          onClose={() => setEditing(null)}
          footer={
            editing.calendar && (
              <DangerButton
                label={tc('delete')}
                onClick={() => {
                  const { id, name } = editing.calendar!;
                  if (run(() => removeCalendar(id), t('settings.confirmDeleteCalendar', { name }))) setEditing(null);
                }}
              />
            )
          }
        />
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
      <BlockHeader title={t('settings.teams')} />
      <div className="mb-2 flex flex-wrap gap-2">
        {presets
          .filter((p) => !followed.has(p.id))
          .map((p) => (
            <button key={p.id} type="button" disabled={pending} className={secondaryButton} onClick={() => run(() => follow(p.id))}>
              <Dot color={p.color} />
              {t('settings.follow')} · {p.name}
            </button>
          ))}
        <button type="button" className={secondaryButton} onClick={() => setEditing({})}>
          <Plus className="size-4" />
          {t('settings.customTeam')}
        </button>
      </div>
      <ErrorText code={error} />
      <ErrorText code={warning} tone="warning" />
      <ul className="divide-y divide-border">
        {calendars.map((c) => (
          <CalendarRow key={c.id} calendar={c} members={members} onEdit={() => setEditing({ calendar: c })} />
        ))}
      </ul>
      {editing && (
        <CalendarSheet
          kind="football"
          calendar={editing.calendar}
          members={members}
          onClose={() => setEditing(null)}
          footer={
            editing.calendar && (
              <DangerButton
                label={t('settings.unfollow')}
                onClick={() => {
                  const { id, name } = editing.calendar!;
                  if (run(() => removeCalendar(id), t('settings.confirmUnfollow', { name }))) setEditing(null);
                }}
              />
            )
          }
        />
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
        {kiosks.map((k) => {
          const view = k.revokedAt ? undefined : controls[k.id];
          const seen = k.revokedAt
            ? t('settings.revoked')
            : k.lastSeenAt
              ? t('settings.lastSeen', { date: formatStamp(locale, k.lastSeenAt) })
              : t('settings.neverSeen');
          const name = (
            <span className="min-w-0 flex-1">
              <span className="block break-words text-sm font-medium">{k.name}</span>
              {/* Con la app conectada, su estado (abajo) ya dice cuándo se vio. */}
              {!view?.statusAt && <span className="block text-xs text-muted-foreground">{seen}</span>}
            </span>
          );
          return (
            <li key={k.id} className="space-y-1 py-2">
              {k.revokedAt ? (
                <div className="flex min-h-12 items-center opacity-60">{name}</div>
              ) : (
                <RowButton label={t('settings.rename')} onClick={() => setEditing({ kiosk: k })}>
                  {name}
                </RowButton>
              )}
              {view && <KioskControlPanel id={k.id} view={view} />}
            </li>
          );
        })}
      </ul>

      {editing && (
        <FormSheet
          title={kiosk ? t('settings.rename') : t('settings.addKiosk')}
          action={kiosk ? renameKiosk : addKiosk}
          onClose={close}
          footer={
            kiosk && (
              <DangerButton
                label={t('settings.revoke')}
                onClick={() => {
                  if (run(() => revokeKiosk(kiosk.id), t('settings.confirmRevoke', { name: kiosk.name }))) close();
                }}
              />
            )
          }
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
