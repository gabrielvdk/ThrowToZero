/**
 * Gedeelde dartpijl-representatie en helpers voor x01 en Cricket.
 */

export const CRICKET_SECTORS = [20, 19, 18, 17, 16, 15, 25];

/** Cricket-getallen voor een potje; zonder Bull als die optie uit staat. */
export function getCricketSectors(match) {
  return match && match.cricketBull === false ? CRICKET_SECTORS.filter((s) => s !== 25) : CRICKET_SECTORS;
}

/**
 * Normaliseert en maakt een dart-object aan.
 * @param {number} sector 0 (Mis), 1..20, of 25 (Bull)
 * @param {number} multiplier 1, 2, of 3
 */
export function createDart(sector, multiplier = 1) {
  const cleanSector = Number(sector);
  if (!Number.isInteger(cleanSector) || cleanSector < 0 || (cleanSector > 20 && cleanSector !== 25)) {
    throw new Error(`Ongeldige sector: ${sector}`);
  }

  let cleanMult = Number(multiplier);
  if (cleanSector === 0) {
    cleanMult = 1;
  } else if (cleanSector === 25) {
    if (cleanMult !== 1 && cleanMult !== 2) {
      throw new Error(`Bull ondersteunt alleen 1x of 2x, niet ${multiplier}`);
    }
  } else if (![1, 2, 3].includes(cleanMult)) {
    throw new Error(`Ongeldige multiplier: ${multiplier}`);
  }

  const points = cleanSector * cleanMult;
  const isDouble = cleanSector > 0 && cleanMult === 2;

  return {
    sector: cleanSector,
    multiplier: cleanMult,
    points,
    isDouble,
    label: formatDartLabel(cleanSector, cleanMult),
  };
}

export function formatDartLabel(sector, multiplier = 1) {
  if (sector === 0) return 'Mis';
  if (sector === 25) return multiplier === 2 ? 'DBull' : 'Bull';
  if (multiplier === 3) return `T${sector}`;
  if (multiplier === 2) return `D${sector}`;
  return `${sector}`;
}
