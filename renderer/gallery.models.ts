// Widths and positions are in CSS pixels, measured along the strip from its left edge.
export type StripMeasurements = {
  viewportWidth: number;
  stripWidth: number;
  // Centre of the selected thumbnail; undefined when nothing is selected.
  activeCenter: number | undefined;
};
