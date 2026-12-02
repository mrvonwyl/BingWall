import type {
  BingImageEntry,
  FetchImpl,
  HPImageArchiveResponse,
  ImageResolution,
  Market,
  StoredImageMetadata,
} from './bing.models.js';
import { MARKET_TIME_ZONES } from './bing.models.js';

export async function fetchBingImages(fetchImpl: FetchImpl, market: string, signal?: AbortSignal): Promise<BingImageEntry[]> {
  const url = `https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=${market}`;
  const response = await fetchImpl(url, { signal });

  if (!response.ok) {
    throw new Error(`HPImageArchive request failed for market ${market}: HTTP ${response.status}`);
  }

  const body = (await response.json()) as HPImageArchiveResponse;
  return body.images;
}

export function buildImageUrl(entry: BingImageEntry, resolution: ImageResolution): string {
  return `https://www.bing.com${entry.urlbase}_${resolution}.jpg`;
}

const COPYRIGHT_ATTRIBUTION_PATTERN = /\s*\(([^()]*)\)\s*$/;

export async function downloadImage(fetchImpl: FetchImpl, url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetchImpl(url, { signal });

  if (!response.ok) {
    throw new Error(`Image download failed for ${url}: HTTP ${response.status}`);
  }

  return response.arrayBuffer();
}

// Bing's `startdate` is the UTC date the image went live, a day early for markets east of UTC. The stored
// date is the day in the market itself, where the image changes at midnight. A malformed `fullstartdate`
// falls back to `startdate` rather than failing the refresh.
function marketDate(entry: BingImageEntry, market: Market): string {
  const fullStart = entry.fullstartdate?.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (!fullStart) {
    return `${entry.startdate.slice(0, 4)}-${entry.startdate.slice(4, 6)}-${entry.startdate.slice(6, 8)}`;
  }
  const [, year, month, day, hour, minute] = fullStart;
  const wentLive = new Date(`${year}-${month}-${day}T${hour}:${minute}:00Z`);
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: MARKET_TIME_ZONES[market] }).format(wentLive);
}

export function toStoredMetadata(entry: BingImageEntry, market: Market): StoredImageMetadata {
  const attributionMatch = entry.copyright.match(COPYRIGHT_ATTRIBUTION_PATTERN);
  const description = attributionMatch ? entry.copyright.slice(0, attributionMatch.index).trim() : entry.copyright;
  const copyright = attributionMatch ? attributionMatch[1].trim() : entry.copyright;

  return {
    date: marketDate(entry, market),
    title: entry.title,
    description,
    copyright,
    copyrightlink: entry.copyrightlink,
  };
}
