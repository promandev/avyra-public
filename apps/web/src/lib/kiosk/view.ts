/** Lo que el render necesita ya cargado. Sin dependencias del servidor. */

import type { DayCell } from '../family-challenges-logic.ts';
import type { TaskGroup } from '../family-tasks-logic.ts';
import type { AgendaEntry } from '../family-types.ts';
import type { Panel } from './panel.ts';
import type { Section } from './sections.ts';

export type WeatherIcon = 'clear' | 'partly' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'storm';

export interface MemberView {
  id: string;
  name: string;
  color: string;
  emoji: string | null;
  kind: 'adult' | 'child';
}

export interface WeatherView {
  icon: WeatherIcon;
  isDay: boolean;
  temperature: number;
  feelsLike: number | null;
  max: number | null;
  min: number | null;
  /** 'HH:MM' en la hora del sitio; `null` si el proveedor no lo da. */
  sunrise: string | null;
  sunset: string | null;
  hours: { hour: string; temperature: number; icon: WeatherIcon; isDay: boolean; rain: number }[];
  days: { day: string; icon: WeatherIcon; max: number; min: number; rain: number }[];
}

export interface HomeView {
  average: number;
  rooms: { name: string; temperature: number }[];
}

export interface ChallengeView {
  id: string;
  title: string;
  emoji: string | null;
  /** La semana en curso, de lunes a domingo. */
  cells: DayCell[];
}

export interface ChildBoard {
  member: MemberView;
  challenges: ChallengeView[];
  reward: { goal: number; prize: string } | null;
  /** Caritas verdes de la semana. */
  greens: number;
}

export interface CalendarView {
  week: number;
  /** Los siete días, de lunes a domingo. */
  days: { day: string; entries: AgendaEntry[] }[];
  nextMatches: AgendaEntry[];
}

export interface NoteView {
  id: string;
  body: string;
  color: string;
  pinned: boolean;
  authorName: string;
}

export interface ShoppingView {
  listId: string;
  listName: string;
  items: { uid: string; summary: string; done: boolean }[];
}

/** Horario de pantalla que manda Avyra al iPad: con la pantalla a oscuras no se anima nada. */
export interface ScreenSettings {
  away: boolean;
  override: 'auto' | 'on' | 'off';
  /** Minutos desde medianoche. */
  offStart: number;
  offEnd: number;
  /** En tanto por ciento, como en Avyra. */
  dayBrightness: number;
  nightBrightness: number;
}

export interface KioskData {
  now: Date;
  today: string;
  /** Sección a la vista y si arranca en reposo (URL sin `?s=`). */
  section: Section;
  saver: boolean;
  members: MemberView[];
  weather: Panel<WeatherView | null>;
  /** `null`: el hogar no tiene climatizadores. */
  home: Panel<HomeView | null>;
  calendar: Panel<CalendarView>;
  challenges: Panel<ChildBoard[]>;
  tasks: Panel<TaskGroup[]>;
  notes: Panel<NoteView[]>;
  shopping: Panel<ShoppingView | null>;
  screen: ScreenSettings | null;
}
