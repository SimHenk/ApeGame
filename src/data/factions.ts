import type { FactionDef } from './types';
import { HUMANS } from './humans';

/** Factions that are planned but not built yet. They show up in the menu as "coming soon". */
function comingSoon(id: string, name: string, tagline: string): FactionDef {
  return {
    ...HUMANS,
    id,
    name,
    tagline,
    playable: false,
  };
}

export const FACTIONS: FactionDef[] = [
  HUMANS,
  comingSoon('apes', 'Apes', 'Recruit fast and hide warriors up in the trees.'),
  comingSoon('neanderthals', 'Neanderthals', 'Hit the hardest and tame wild animals like mammoths.'),
];

export function getFaction(id: string): FactionDef {
  const f = FACTIONS.find((x) => x.id === id);
  if (!f) throw new Error(`Unknown faction ${id}`);
  return f;
}
