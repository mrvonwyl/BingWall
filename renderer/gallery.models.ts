// Widths and positions are in CSS pixels, measured along the strip from its left edge.
export type StripMeasurements = {
  viewportWidth: number;
  stripWidth: number;
  // Centre of the selected thumbnail; undefined when nothing is selected.
  activeCenter: number | undefined;
};

export type ThumbnailLoadWindow = {
  itemCount: number;
  // Index of the selected thumbnail; -1 when nothing is selected.
  selectedIndex: number;
  // How many thumbnails on each side of the selection get their image.
  radius: number;
};
