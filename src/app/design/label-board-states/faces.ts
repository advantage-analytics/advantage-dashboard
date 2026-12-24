/** Stand-in profile pictures, drawn here so no real person's photo is used. */

function face(
  ground: string,
  skin: string,
  hair: string,
  shirt: string,
  /** Hair behind the head, then hair over the forehead. */
  [back, front]: [string, string],
): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="${ground}"/><path d="${back}" fill="${hair}"/><path d="M12 84c0-17 12-25 28-25s28 8 28 25z" fill="${shirt}"/><path d="M33 48h14v13a7 7 0 0 1-14 0z" fill="${skin}"/><ellipse cx="40" cy="36" rx="14.5" ry="17.5" fill="${skin}"/><path d="${front}" fill="${hair}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const LONG: [string, string] = [
  "M19 62c-3-40 4-50 21-50s24 10 21 50z",
  "M24 36c0-14 6-20 16-20s16 6 16 20c-4-9-9-12-15-13-7 1-13 4-17 13z",
];
const SHORT: [string, string] = [
  "M24 36c-2-17 6-24 16-24s18 7 16 24z",
  "M24 34c0-12 5-18 16-18s16 6 16 18c-3-7-6-9-9-9-8 1-18 0-23 9z",
];
const BUN: [string, string] = [
  "M31 12a9 8 0 0 1 18 0c8 4 9 13 7 24H24c-2-11-1-20 7-24z",
  "M24 35c1-12 6-17 16-17s15 5 16 17c-5-8-9-10-16-10s-11 2-16 10z",
];

export const FACES: Record<string, string> = {
  lena: face("#C9D6E6", "#EBC3A4", "#6B4A35", "#3C4A5E", LONG),
  "maya-rao": face("#D5DCD2", "#B97F5B", "#231C1A", "#F1F3F5", BUN),
  "sam-ortiz": face("#CFD3DA", "#D9A57F", "#2E2522", "#51677F", SHORT),
  "ana-duarte": face("#DDD9E3", "#8D5A3F", "#1C1716", "#6F7F96", LONG),
};
