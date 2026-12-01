/* Palette from the art bible (sRGB swatches). Material direction, not a filter. */
export const PAL = {
  coal: 0x171615,
  gunmetal: 0x333638,
  rustBrick: 0x79463a,
  agedWood: 0x785337,
  cream: 0xe9d8b7,
  oxideRed: 0xb64230,
  amber: 0xd9a449,
  leather: 0x4a3227,
  olive: 0x55583d,
  chrome: 0xb6b7b3,
  // Cooler working value so chrome keeps its contrast under the warm pendants.
  chromeCool: 0xaab4bc,
  // Supporting tones derived from the swatches above.
  concrete: 0x4a4744,
  concreteDark: 0x3a3836,
  brickDark: 0x5c352c,
  tile: 0x8d969a,
  bikeBlack: 0x1c1b1d,
  tyre: 0x262422,
  flameOrange: 0xdb6a2c,
  lampOff: 0x4a2620,
  screen: 0x2f4a5a,
  ink: 0x0a0908,
  highlight: 0xf2ca46,
} as const;
