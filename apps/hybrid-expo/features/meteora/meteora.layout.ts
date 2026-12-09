/**
 * Meteora layout constants (#1110).
 *
 * METEORA_SCREEN_MARGIN is the pool screens' shared side gutter: the header,
 * the price row, the four numbers, the farm line, the section titles, the
 * timeframe row, the chart legend and every block below the chart sit this
 * far in from the screen edge, and loading, loaded and error states use the
 * same margin. Only the pool detail's price-chart canvas runs edge to edge;
 * the block that hosts it must balance its negative margin exactly against
 * this constant so nothing else escapes the gutter (see
 * MeteoraPoolPhaseTwoScreen's fullWidthChart style).
 *
 * Frame: `Pool detail > top` (docs/design/meteora.mock.html).
 */
export const METEORA_SCREEN_MARGIN = 16;
