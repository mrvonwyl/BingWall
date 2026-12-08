export type BingImageEntry = {
  startdate: string;
  // When the image went live in its market (local midnight there), in UTC: YYYYMMDDHHmm.
  fullstartdate: string;
  urlbase: string;
  copyright: string;
  copyrightlink: string;
  title: string;
};

export type HPImageArchiveResponse = {
  images: BingImageEntry[];
};

export type FetchImpl = (url: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  arrayBuffer: () => Promise<ArrayBuffer>;
}>;

export type ImageResolution = '1024x768' | '1280x720' | '1366x768' | '1920x1080' | '1920x1200' | 'UHD';

export const MARKETS = ['en-US', 'en-GB', 'de-DE', 'ja-JP'] as const;

export type Market = (typeof MARKETS)[number];

// The time zone whose midnight each market's image changes at.
export const MARKET_TIME_ZONES: Record<Market, string> = {
  'en-US': 'America/Los_Angeles',
  'en-GB': 'Europe/London',
  'de-DE': 'Europe/Berlin',
  'ja-JP': 'Asia/Tokyo',
};

export type StoredImageMetadata = {
  date: string;
  title: string;
  description: string;
  copyright: string;
  copyrightlink: string;
  // The image's file in the data folder. Absent for an image stored before file names were recorded, whose
  // file is the legacy `YYYY-MM-DD.jpg`. Resolve it with `resolveImagePath`, never by hand.
  fileName?: string;
};
