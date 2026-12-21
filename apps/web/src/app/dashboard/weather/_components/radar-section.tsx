import { getRadarFrames } from '@/lib/weather';
import { RadarCard } from './radar-card';

/** Lee la lista de fotogramas en el servidor (cacheada 5 min) y se la pasa al mapa. */
export async function RadarSection({
  latitude,
  longitude,
  utcOffsetSeconds,
}: {
  latitude: number;
  longitude: number;
  utcOffsetSeconds: number;
}) {
  const radar = await getRadarFrames();
  return (
    <RadarCard latitude={latitude} longitude={longitude} utcOffsetSeconds={utcOffsetSeconds} radar={radar} />
  );
}
