/**
 * Synchronous PAK Map Registry & Loader for Classic 8 Maps, Tycoon 5+1 Cities, and Remake Maps.
 * Imports upstream side-effect rule modules so every map's custom rules register cleanly.
 */
import { host } from './bridge';
import { parseBoard, type Board, type RawMap } from '../../upstream/game/src/core/board';
import { STOCK_TABLE, stockGroup } from '../../upstream/game/src/core/modules/stocks';

// Register all upstream map-specific rule sets
import '../../upstream/game/src/core/kabukicho';
import '../../upstream/game/src/core/jiqing';
import '../../upstream/game/src/core/changan';
import '../../upstream/game/src/core/qingming';
import '../../upstream/game/src/core/plots';
import '../../upstream/game/src/core/shengshi';
import '../../upstream/game/src/core/shengshi-city';
import '../../upstream/game/src/core/chongqing';

export interface VitaMapInfo {
  id: number;
  name: string;
  kind: 'orig' | 'custom';
  dataPath: string;
  postcardPath: string;
  hidden?: boolean;
  tycoonFinale?: boolean;
}

export interface MapDecor {
  x: number;
  y: number;
  res: number;
  s?: number;
}

export interface GroundMeta {
  worldSize: number;
  grid: number;
  tilePx: number;
}

export interface VitaMapArt {
  mapId: number;
  name: string;
  board: Board;
  ground: GroundMeta;
  decor: MapDecor[];
  stepMarks: boolean;
  landscapeScale?: number[];
  padScale?: number;
  padImages?: Record<number, string>;
  builds?: { lots: number[][]; fac: Record<string, number[]>; chain?: number };
  reveal?: boolean;
  sea?: boolean;
  theme?: string;
  levels?: Board['levels'];
  walkers?: number[][][];
  walkerKinds?: number[];
  walkerHot?: [number, number, number, number][];
  walkerAreas?: [number, number, number, number, number[]][];
}

type ExtendedRawMap = RawMap & {
  decorations?: MapDecor[];
  step_marks?: boolean;
  landscape_scale?: number[];
  pad_scale?: number;
  reveal?: boolean;
  sea?: boolean;
  walkers?: number[][][];
  walker_kinds?: number[];
  walker_hot?: [number, number, number, number][];
  walker_areas?: [number, number, number, number, number[]][];
  pad_images?: Record<number, string>;
  build_sprites?: { lots: number[][]; fac: Record<string, number[]>; chain?: number };
  theme?: string;
  tycoon?: unknown;
};

let cachedMaps: VitaMapInfo[] | null = null;
const rawMapCache = new Map<number, ExtendedRawMap>();

function shortName(n: string): string {
  return n.replace(/^地[圖图]\s*\d+\s*[・·•‧]\s*/, '').replace(/主[題题]$/, '');
}

export function getMapList(): VitaMapInfo[] {
  if (cachedMaps) return cachedMaps;
  const list: VitaMapInfo[] = [];

  const origJson = host.read_text('maps/maps.json');
  let postcards: number[] = [];
  const pcJson = host.read_text('maps/remake/orig-postcards.json');
  if (pcJson) {
    try {
      postcards = (JSON.parse(pcJson) as { ids?: number[] }).ids ?? [];
    } catch {
      /* ignore */
    }
  }

  if (origJson) {
    try {
      const m = JSON.parse(origJson) as { maps: { id: number; name: string; thumbnail: string; data?: string }[] };
      for (const x of m.maps) {
        const pc = `maps/remake/orig-${x.id}-postcard.jpg`;
        const thumb = `maps/${x.thumbnail.replace(/\.\w+$/, '.jpg')}`;
        list.push({
          id: x.id,
          name: shortName(x.name),
          kind: 'orig',
          dataPath: `maps/${x.data ?? `map-${x.id}.json`}`,
          postcardPath: postcards.includes(x.id) && host.pak_exists(pc) ? pc : thumb,
        });
      }
    } catch (e) {
      host.log(`[maps] maps.json parse error: ${String(e)}`);
    }
  }

  const remakeJson = host.read_text('maps/remake/index.json');
  if (remakeJson) {
    try {
      const r = JSON.parse(remakeJson) as {
        maps: { id: number; name: string; data: string; thumbnail: string; hidden?: boolean; tycoon?: string }[];
      };
      for (const x of r.maps) {
        const pc = `maps/${x.thumbnail.replace(/\.\w+$/, '.jpg')}`;
        list.push({
          id: x.id,
          name: x.name,
          kind: 'custom',
          dataPath: `maps/${x.data}`,
          postcardPath: host.pak_exists(pc) ? pc : `grounds/${x.id}/preview.jpg`,
          hidden: !!x.hidden,
          tycoonFinale: x.tycoon === 'finale',
        });
      }
    } catch (e) {
      host.log(`[maps] remake/index.json parse error: ${String(e)}`);
    }
  }

  cachedMaps = list;
  return list;
}

export function getPlayableMaps(): VitaMapInfo[] {
  return getMapList().filter(m => !m.hidden && host.pak_exists(`grounds/${m.id}/meta.json`));
}

export function mapInfoById(id: number): VitaMapInfo | undefined {
  return getMapList().find(m => m.id === id);
}

export function mapNameOf(id: number): string {
  return mapInfoById(id)?.name ?? `地圖 ${id}`;
}

export function loadRawMapData(id: number): ExtendedRawMap {
  const hit = rawMapCache.get(id);
  if (hit) return hit;
  const info = mapInfoById(id);
  const path = info?.dataPath ?? `maps/map-${id}.json`;
  const txt = host.read_text(path);
  if (!txt) throw new Error(`無法載入地圖資料: ${path}`);
  const parsed = JSON.parse(txt) as ExtendedRawMap;
  if (rawMapCache.size >= 4) {
    const first = rawMapCache.keys().next().value;
    if (first !== undefined) rawMapCache.delete(first);
  }
  rawMapCache.set(id, parsed);
  return parsed;
}

export function loadMapArt(id: number): VitaMapArt {
  const raw = loadRawMapData(id);
  const board = parseBoard(raw);
  const metaTxt = host.read_text(`grounds/${id}/meta.json`);
  const ground: GroundMeta = metaTxt
    ? (JSON.parse(metaTxt) as GroundMeta)
    : { worldSize: raw.width ?? 2304, grid: 4, tilePx: 384 };

  let padImages: Record<number, string> | undefined;
  if (raw.pad_images) {
    padImages = {};
    for (const [k, rel] of Object.entries(raw.pad_images)) {
      const clean = rel.replace(/^\.?\//, '').replace(/^assets\//, '');
      const base = clean.startsWith('maps/') ? clean : `maps/${clean}`;
      const pngPath = base.replace(/\.\w+$/, '.png');
      if (host.pak_exists(pngPath)) padImages[Number(k)] = pngPath;
    }
  }

  return {
    mapId: id,
    name: mapNameOf(id),
    board,
    ground,
    decor: raw.decorations ?? [],
    stepMarks: !!raw.step_marks,
    landscapeScale: raw.landscape_scale,
    padScale: raw.pad_scale,
    padImages,
    builds: raw.build_sprites,
    reveal: !!raw.reveal,
    sea: !!raw.sea,
    theme: raw.theme,
    levels: board.levels,
    walkers: raw.walkers,
    walkerKinds: raw.walker_kinds,
    walkerHot: raw.walker_hot,
    walkerAreas: raw.walker_areas,
  };
}

export function mapStockNamesOf(id: number): string[] {
  try {
    const raw = loadRawMapData(id);
    const b = parseBoard(raw);
    return b.stockNames?.length === 12
      ? [...b.stockNames]
      : (STOCK_TABLE[stockGroup(b)] ?? STOCK_TABLE[0]).map(s => s.name);
  } catch {
    return STOCK_TABLE[0].map(s => s.name);
  }
}
