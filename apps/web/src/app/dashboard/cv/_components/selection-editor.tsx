'use client';

import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { ghostButton, inputClass, primaryButton, type BankBullet, type BankShape, type Selection } from './api';

const CROSS_NOTE_KEY = 'includeCrossProjectNote';

type Lang = 'en' | 'es';

/**
 * Las variantes válidas son las claves del banco en inglés (igual que en
 * render.ts); en español el texto sale de la copia `_es` y queda vacío si falta.
 */
function localizedVariants(en: Record<string, string>, es: Record<string, string> | undefined, lang: Lang) {
  return Object.fromEntries(Object.entries(en).map(([id, text]) => [id, lang === 'es' ? es?.[id] ?? '' : text]));
}

function move<T>(list: T[], index: number, delta: number): T[] {
  const next = [...list];
  const target = index + delta;
  if (target < 0 || target >= next.length) return next;
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

/**
 * Editor de la selección de una oferta ya generada: quitar, añadir y ordenar
 * bullets, proyectos y empresas, variante o texto del titular y del resumen,
 * grupos de skills, experiencia previa e idioma. Al recompilar no se llama al
 * modelo, y el servidor valida cada id contra el banco igual que con el modelo.
 */
export function SelectionEditor({
  bank,
  selection,
  disabled,
  onRender,
}: {
  bank: BankShape | null;
  selection: Selection;
  disabled: boolean;
  onRender: (selection: Selection) => Promise<boolean>;
}) {
  const t = useTranslations('cv.editor');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Selection>(() => structuredClone(selection));
  const [rendering, setRendering] = useState(false);
  const lang: Lang = draft.lang ?? 'en';

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(selection), [draft, selection]);

  if (!open) {
    return (
      <section className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl p-5 text-sm">
        <p className="text-muted-foreground">{t('intro')}</p>
        <button type="button" onClick={() => setOpen(true)} disabled={!bank} className={ghostButton}>
          {bank ? t('open') : <Loader2 className="size-4 animate-spin" />}
        </button>
      </section>
    );
  }
  if (!bank) return null;

  const bulletText = (b: BankBullet) => (lang === 'es' ? b.text_es ?? b.text : b.text).replace(/\*\*/g, '');
  const missingEs = (b: BankBullet) => lang === 'es' && !b.text_es;
  const experience = draft.experience ?? {};

  const setCompany = (jobId: string, value: Record<string, string[] | boolean | undefined> | null) =>
    setDraft({ ...draft, experience: { ...experience, [jobId]: value } });

  const render = async () => {
    setRendering(true);
    await onRender(draft);
    setRendering(false);
  };

  return (
    <section className="glass space-y-6 rounded-2xl p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t('title')}</h2>
        <div className="inline-flex rounded-full border border-border/60 p-1" role="group" aria-label={t('language')}>
          {(['es', 'en'] as const).map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={lang === l}
              onClick={() => setDraft({ ...draft, lang: l })}
              className={`rounded-full px-3 py-0.5 text-xs transition ${lang === l ? 'bg-primary/15 font-medium' : 'hover:bg-accent/40'}`}
            >
              {l.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <VariantField
        label={t('headline')}
        value={draft.headline ?? 'default'}
        variants={localizedVariants(bank.headlineVariants, bank.headlineVariants_es, lang)}
        onChange={(headline) => setDraft({ ...draft, headline })}
      />
      <VariantField
        label={t('summary')}
        value={draft.summary ?? 'default'}
        variants={localizedVariants(bank.summaryVariants, bank.summaryVariants_es, lang)}
        onChange={(summary) => setDraft({ ...draft, summary })}
        multiline
      />

      <div className="space-y-4">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('experience')}</h3>
        {bank.experience.map((job) => {
          const jobSel = experience[job.id];
          const included = jobSel !== null;
          const current = jobSel ?? {};
          return (
            <div key={job.id} className="space-y-3 rounded-xl border border-border/50 p-3">
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={included}
                  onChange={(e) => setCompany(job.id, e.target.checked ? {} : null)}
                  className="size-4 accent-primary"
                />
                {job.company}
              </label>
              {included &&
                job.projects.map((project) => {
                  const ids = Array.isArray(current[project.id]) ? (current[project.id] as string[]) : [];
                  return (
                    <BulletList
                      key={project.id}
                      title={lang === 'es' ? project.client_es ?? project.client : project.client}
                      bullets={project.bullets}
                      ids={ids}
                      text={bulletText}
                      missing={missingEs}
                      onChange={(next) => setCompany(job.id, { ...current, [project.id]: next })}
                    />
                  );
                })}
              {included && job.crossProjectNote && (
                <label className="flex items-center gap-2 pl-1 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={current[CROSS_NOTE_KEY] !== false}
                    onChange={(e) => setCompany(job.id, { ...current, [CROSS_NOTE_KEY]: e.target.checked })}
                    className="size-4 accent-primary"
                  />
                  {t('crossNote')}
                </label>
              )}
            </div>
          );
        })}
      </div>

      <BulletList
        title={`${t('personalProject')} · ${bank.personalProject.name}`}
        bullets={bank.personalProject.bullets}
        ids={draft.personalProject ?? []}
        text={bulletText}
        missing={missingEs}
        onChange={(personalProject) => setDraft({ ...draft, personalProject })}
      />

      <SkillGroups bank={bank} lang={lang} value={draft.skills ?? []} onChange={(skills) => setDraft({ ...draft, skills })} />

      {bank.previousExperience && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={draft.includePreviousExperience === true}
            onChange={(e) => setDraft({ ...draft, includePreviousExperience: e.target.checked })}
            className="size-4 accent-primary"
          />
          {t('previousExperience')}
        </label>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={render} disabled={disabled || rendering} className={primaryButton}>
          {rendering && <Loader2 className="size-4 animate-spin" />}
          {t('render')}
        </button>
        {dirty && (
          <button type="button" onClick={() => setDraft(structuredClone(selection))} className={ghostButton}>
            {t('reset')}
          </button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('renderHint')}</p>
    </section>
  );
}

function VariantField({
  label,
  value,
  variants,
  onChange,
  multiline = false,
}: {
  label: string;
  value: string;
  variants: Record<string, string>;
  onChange: (value: string) => void;
  multiline?: boolean;
}) {
  const t = useTranslations('cv.editor');
  const isVariant = value in variants;
  const [custom, setCustom] = useState(isVariant ? '' : value);
  const CUSTOM = '__custom__';
  return (
    <div className="space-y-1.5">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      <select
        value={isVariant ? value : CUSTOM}
        onChange={(e) => onChange(e.target.value === CUSTOM ? custom || (variants.default ?? '') : e.target.value)}
        className={inputClass}
      >
        {Object.keys(variants).map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
        <option value={CUSTOM}>{t('adaptedOption')}</option>
      </select>
      {isVariant ? (
        variants[value] ? (
          <p className="text-muted-foreground">{variants[value].replace(/\*\*/g, '')}</p>
        ) : (
          <p className="text-xs text-destructive">{t('missingEs')}</p>
        )
      ) : multiline ? (
        <textarea
          value={value}
          rows={3}
          onChange={(e) => {
            setCustom(e.target.value);
            onChange(e.target.value);
          }}
          className={inputClass}
        />
      ) : (
        <input
          value={value}
          onChange={(e) => {
            setCustom(e.target.value);
            onChange(e.target.value);
          }}
          className={inputClass}
        />
      )}
      {!isVariant && <p className="text-xs text-muted-foreground">{t('adaptedHint')}</p>}
    </div>
  );
}

function BulletList({
  title,
  bullets,
  ids,
  text,
  missing,
  onChange,
}: {
  title: string;
  bullets: BankBullet[];
  ids: string[];
  text: (b: BankBullet) => string;
  missing: (b: BankBullet) => boolean;
  onChange: (ids: string[]) => void;
}) {
  const t = useTranslations('cv.editor');
  const byId = new Map(bullets.map((b) => [b.id, b]));
  const available = bullets.filter((b) => !ids.includes(b.id));
  return (
    <div className="space-y-1.5">
      <p className={`font-medium ${ids.length ? '' : 'text-muted-foreground'}`}>
        {title}
        {ids.length === 0 && <span className="ml-2 text-xs font-normal">{t('notIncluded')}</span>}
      </p>
      {ids.length > 0 && (
        <ol className="space-y-1">
          {ids.map((id, i) => {
            const b = byId.get(id);
            return (
              <li key={id} className="flex items-start gap-1 rounded-lg bg-background/40 py-1 pl-2.5 pr-1">
                <span className="min-w-0 flex-1 py-1 leading-snug">
                  {b ? text(b) : id}
                  {b && missing(b) && <span className="ml-1.5 text-xs text-destructive">{t('missingEs')}</span>}
                </span>
                <button type="button" onClick={() => onChange(move(ids, i, -1))} disabled={i === 0} className={ghostButton} aria-label={t('up')}>
                  <ArrowUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onChange(move(ids, i, 1))}
                  disabled={i === ids.length - 1}
                  className={ghostButton}
                  aria-label={t('down')}
                >
                  <ArrowDown className="size-3.5" />
                </button>
                <button type="button" onClick={() => onChange(ids.filter((x) => x !== id))} className={ghostButton} aria-label={t('remove')}>
                  <X className="size-3.5" />
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {available.length > 0 && (
        <label className="flex items-center gap-2">
          <Plus className="size-4 shrink-0 text-muted-foreground" />
          <select
            value=""
            onChange={(e) => e.target.value && onChange([...ids, e.target.value])}
            className={`${inputClass} py-1.5 text-xs`}
            aria-label={t('addBullet', { title })}
          >
            <option value="">{t('addBullet', { title })}</option>
            {available.map((b) => (
              <option key={b.id} value={b.id}>
                {text(b).slice(0, 110)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

function SkillGroups({
  bank,
  lang,
  value,
  onChange,
}: {
  bank: BankShape;
  lang: Lang;
  value: { id: string; items?: string[] }[];
  onChange: (value: { id: string; items?: string[] }[]) => void;
}) {
  const t = useTranslations('cv.editor');
  const groups = new Map(bank.skillGroups.map((g) => [g.id, g]));
  const label = (id: string) => {
    const g = groups.get(id);
    return g ? (lang === 'es' ? g.label_es ?? g.label : g.label) : id;
  };
  const available = bank.skillGroups.filter((g) => !value.some((v) => v.id === g.id));
  return (
    <div className="space-y-1.5">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('skills')}</h3>
      <ol className="space-y-1">
        {value.map((entry, i) => (
          <li key={entry.id} className="flex items-center gap-1 rounded-lg bg-background/40 py-1 pl-2.5 pr-1">
            <span className="min-w-0 flex-1">
              <span className="font-medium">{label(entry.id)}</span>
              <span className="ml-2 text-xs text-muted-foreground">
                {(entry.items ?? groups.get(entry.id)?.items ?? []).join(', ')}
              </span>
            </span>
            <button type="button" onClick={() => onChange(move(value, i, -1))} disabled={i === 0} className={ghostButton} aria-label={t('up')}>
              <ArrowUp className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onChange(move(value, i, 1))}
              disabled={i === value.length - 1}
              className={ghostButton}
              aria-label={t('down')}
            >
              <ArrowDown className="size-3.5" />
            </button>
            <button type="button" onClick={() => onChange(value.filter((v) => v.id !== entry.id))} className={ghostButton} aria-label={t('remove')}>
              <X className="size-3.5" />
            </button>
          </li>
        ))}
      </ol>
      {available.length > 0 && (
        <label className="flex items-center gap-2">
          <Plus className="size-4 shrink-0 text-muted-foreground" />
          <select
            value=""
            onChange={(e) => e.target.value && onChange([...value, { id: e.target.value }])}
            className={`${inputClass} py-1.5 text-xs`}
            aria-label={t('addSkill')}
          >
            <option value="">{t('addSkill')}</option>
            {available.map((g) => (
              <option key={g.id} value={g.id}>
                {label(g.id)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
