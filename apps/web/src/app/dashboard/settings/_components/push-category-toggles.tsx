'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Camera, CalendarHeart, Cat, Flame, Lightbulb, Loader2, PawPrint, Printer, Snowflake } from 'lucide-react';

import { VacuumIcon } from '@/components/vacuum-icon';
import { PUSH_SWITCHES, type PushCategoryPrefs, type PushSwitch } from '@/lib/push-categories';
import { setPushCategory } from '../actions';

/** El mismo icono con el que aparece cada sección en el menú. */
const ICONS: Record<PushSwitch, React.ComponentType<{ className?: string }>> = {
  cameras: Camera,
  pets: PawPrint,
  lights: Lightbulb,
  heating: Flame,
  ac: Snowflake,
  vacuum: VacuumIcon,
  litter: Cat,
  printer: Printer,
  family: CalendarHeart,
};

interface Props {
  prefs: PushCategoryPrefs;
}

export function PushCategoryToggles({ prefs }: Props) {
  const t = useTranslations('account');
  // Se pinta el valor optimista para que el interruptor responda al instante;
  // si el servidor lo rechaza se vuelve a lo que había.
  const [local, setLocal] = useState(prefs);
  const [pendingCategory, setPendingCategory] = useState<PushSwitch | null>(null);
  const [, startTransition] = useTransition();

  function toggle(category: PushSwitch) {
    const next = !local[category];
    setLocal((prev) => ({ ...prev, [category]: next }));
    setPendingCategory(category);
    startTransition(async () => {
      const result = await setPushCategory(category, next);
      if (result.error) setLocal((prev) => ({ ...prev, [category]: !next }));
      setPendingCategory(null);
    });
  }

  return (
    <div className="space-y-2">
      <ul className="divide-y divide-border rounded-md border border-border">
        {PUSH_SWITCHES.map((category) => {
          const Icon = ICONS[category];
          // Las mascotas son un matiz de Cámaras: con ésta apagada no llega ninguna.
          const nested = category === 'pets';
          const on = local[category] && (!nested || local.cameras);
          return (
            <li key={category} className={`flex items-center gap-3 py-2.5 pr-3 ${nested ? 'pl-10' : 'pl-3'}`}>
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{t(`pushCategory_${category}`)}</p>
                {(category === 'litter' || category === 'family') && (
                  <p className="text-xs text-foreground/70">{t(`pushCategoryHint_${category}`)}</p>
                )}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={t(`pushCategory_${category}`)}
                onClick={() => toggle(category)}
                disabled={pendingCategory === category || (nested && !local.cameras)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50 ${
                  on ? 'bg-primary' : 'bg-muted-foreground/30'
                }`}
              >
                <span
                  className={`absolute top-0.5 flex size-5 items-center justify-center rounded-full bg-background transition-all ${
                    on ? 'left-[1.375rem]' : 'left-0.5'
                  }`}
                >
                  {pendingCategory === category && <Loader2 className="size-3 animate-spin" />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
