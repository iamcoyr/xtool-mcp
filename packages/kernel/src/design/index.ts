/**
 * Vendor-neutral design model + geometry generators.
 *
 * A `Design` is the intermediate representation every vendor writer consumes:
 * SVG / parametric generators produce a Design, and each vendor pack serializes
 * that Design into its own project format (.xcs, .lbrn2, layered SVG, ...).
 */
export * from "./design.js";
export { designToSvg, svgToDesign, type SvgImportOptions } from "./svg.js";
export { generateTestGrid, type TestGridOptions, type TestGridResult, type TestGridCell, type GridParam } from "./testgrid.js";
export { generateBox, type BoxOptions, type BoxResult } from "./box.js";
