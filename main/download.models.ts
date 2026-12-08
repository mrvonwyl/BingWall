export type DownloadWallpaperDeps = {
  // Holds the stored image that is copied.
  dataFolder: string;
  downloadsFolder: string;
  copyFile: (source: string, destination: string) => Promise<void>;
};

export type DownloadWallpaperResult = {
  destinationPath: string;
};
