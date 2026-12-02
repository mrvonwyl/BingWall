import { describe, expect, it, vi } from 'vitest';
import {
  buildImageUrl,
  downloadImage,
  fetchBingImages,
  toStoredMetadata,
} from './bing.js';
import type { HPImageArchiveResponse } from './bing.models.js';

const sampleResponse: HPImageArchiveResponse = {
  images: [
    {
      startdate: '20260810',
      fullstartdate: '202608100700',
      urlbase: '/th?id=OHR.Sample_EN-US1234567890',
      copyright: 'Sample copyright (© Someone)',
      copyrightlink: 'https://www.bing.com/search?q=sample',
      title: 'Sample title',
    },
  ],
};

describe('fetchBingImages', () => {
  it('fetches the HPImageArchive endpoint for the given market and returns its images', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      expect(url).toContain('mkt=de-DE');
      expect(url).toContain('n=8');
      return { ok: true, status: 200, json: async () => sampleResponse, arrayBuffer: async () => new ArrayBuffer(0) };
    });

    const images = await fetchBingImages(fetchImpl, 'de-DE');

    expect(images).toEqual(sampleResponse.images);
  });
});

describe('buildImageUrl', () => {
  it('appends the resolution suffix to the urlbase on bing.com', () => {
    const url = buildImageUrl(sampleResponse.images[0], 'UHD');

    expect(url).toBe('https://www.bing.com/th?id=OHR.Sample_EN-US1234567890_UHD.jpg');
  });
});

describe('toStoredMetadata', () => {
  it('splits the description out of the copyright attribution and formats the date', () => {
    const entry = {
      ...sampleResponse.images[0],
      startdate: '20260815',
      fullstartdate: '202608152300',
      title: 'Where swans started a legend',
      copyright: 'Ruins of Ross Errilly Friary, County Galway, Ireland (© Maria Janus/Shutterstock)',
    };

    expect(toStoredMetadata(entry, 'en-GB')).toEqual({
      date: '2026-08-16',
      title: 'Where swans started a legend',
      description: 'Ruins of Ross Errilly Friary, County Galway, Ireland',
      copyright: '© Maria Janus/Shutterstock',
      copyrightlink: entry.copyrightlink,
    });
  });
});

describe('toStoredMetadata date', () => {
  it("dates a de-DE image by the day in Germany, where it went live at midnight", () => {
    const entry = { ...sampleResponse.images[0], startdate: '20261201', fullstartdate: '202612012300' };

    expect(toStoredMetadata(entry, 'de-DE').date).toBe('2026-12-02');
  });

  it('dates a ja-JP image by the day in Japan, where it went live at midnight', () => {
    const entry = { ...sampleResponse.images[0], startdate: '20261202', fullstartdate: '202612021500' };

    expect(toStoredMetadata(entry, 'ja-JP').date).toBe('2026-12-03');
  });

  it("falls back to Bing's startdate when fullstartdate is malformed", () => {
    const entry = { ...sampleResponse.images[0], startdate: '20261201', fullstartdate: 'garbage' };

    expect(toStoredMetadata(entry, 'de-DE').date).toBe('2026-12-01');
  });
});

describe('downloadImage', () => {
  it('fetches the given url and returns the response body as an ArrayBuffer', async () => {
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    const fetchImpl = vi.fn(async (url: string) => {
      expect(url).toBe('https://www.bing.com/image.jpg');
      return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => bytes };
    });

    const result = await downloadImage(fetchImpl, 'https://www.bing.com/image.jpg');

    expect(result).toBe(bytes);
  });

  it('throws when the download fails', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({}),
      arrayBuffer: async () => new ArrayBuffer(0),
    }));

    await expect(downloadImage(fetchImpl, 'https://www.bing.com/missing.jpg')).rejects.toThrow(
      'Image download failed',
    );
  });
});
