import { z } from 'zod';
import { now, stamp } from './calendar';

// Input is normalised by the dialogue engine. Dates are local to Africa/Luanda.
export function slotRequest(text: string) {
  const iso = text.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  const local = text.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b/);
  const today = stamp(now()).slice(0, 10);
  let date = iso;
  if (!iso && local)
    date = [local[3] || today.slice(0, 4), local[2].padStart(2, '0'), local[1].padStart(2, '0')].join('-');
  if (!date && /\b(?:hoje|amanha)\b/.test(text))
    date = stamp(now() + (/\bamanha\b/.test(text) ? 86400 : 0)).slice(0, 10);
  const invalid = !!date && (!z.iso.date().safeParse(date).success || date < today);
  const period = /\bmanha\b/.test(text)
    ? ('morning' as const)
    : /\btarde\b/.test(text)
      ? ('afternoon' as const)
      : undefined;
  const other = /\boutr[oa] (?:profissional|medic[oa]|especialista|dentista)\b/.test(text);
  const more =
    /^(?:quero |ver |mostrar |tem |pode mostrar )?(?:mais|outr[oa]s?|proxim[oa]s?)(?: (?:horarios?|vagas?|opcoes|datas?))?[?!.]*$/.test(
      text,
    );
  return { date, period, other, more, invalid };
}
