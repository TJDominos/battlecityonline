import { ENEMY_COLUMNS, PLAYER_COLUMNS } from "./arena.js";

const LETTERS: Record<string, readonly string[]> = {
  A: ["01110", "11011", "11011", "11111", "11011", "11011", "11011"],
  B: ["11110", "11011", "11011", "11110", "11011", "11011", "11110"],
  E: ["11111", "11000", "11000", "11110", "11000", "11000", "11111"],
  I: ["1111", "0110", "0110", "0110", "0110", "0110", "1111"],
  K: ["11011", "11010", "11100", "11100", "11010", "11011", "11011"],
  L: ["11000", "11000", "11000", "11000", "11000", "11000", "11111"],
  N: ["10001", "11001", "10101", "10101", "10011", "10011", "10001"],
  O: ["01110", "11011", "11011", "11011", "11011", "11011", "01110"],
  T: ["11111", "01110", "00100", "00100", "00100", "00100", "00100"],
  " ": ["00"],
};

type Paint = (color: string, x: number, y: number, width: number, height: number) => void;

function paintWith(context: CanvasRenderingContext2D): Paint {
  return (color, x, y, width, height) => {
    context.fillStyle = color;
    context.fillRect(x, y, width, height);
  };
}

function drawLetter(paint: Paint, glyph: readonly string[], left: number, accent: boolean): void {
  glyph.forEach((row, y) => [...row].forEach((pixel, x) => {
    if (pixel === "1") paint(accent ? "#ffcf68" : "#f2e9c9", left + x, y, 1, 1);
  }));
}

export function drawHomeWordmark(canvas: HTMLCanvasElement): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const paint = paintWith(context);
  let left = 0;
  for (const [index, letter] of [..."TANK BATTLE ONLINE"].entries()) {
    const glyph = LETTERS[letter];
    drawLetter(paint, glyph, left, index < "TANK BATTLE".length);
    left += glyph[0].length + 1;
  }
}

const CELL = 12;
const HALF = CELL / 2;
const HALF_REGIONS: Record<string, readonly [number, number, number, number]> = {
  u: [0, 0, CELL, HALF], r: [HALF, 0, HALF, CELL], d: [0, HALF, CELL, HALF], l: [0, 0, HALF, CELL],
};

function drawBrick(paint: Paint, x: number, y: number): void {
  paint("#453026", x, y, CELL, CELL);
  for (let row = 0; row < 3; row++) {
    const offset = row % 2 ? 3 : 0;
    paint("#a7563d", x, y + 4 * row, CELL, 3);
    paint("#cc7c54", x + offset, y + 4 * row, 5, 1);
    paint("#653b2d", x + offset + 5, y + 4 * row, 1, 3);
  }
}

function drawSteel(paint: Paint, x: number, y: number): void {
  paint("#414e4b", x, y, CELL, CELL);
  paint("#8a9c98", x + 1, y + 1, 10, 10);
  paint("#afbdb4", x + 1, y + 1, 10, 1);
  paint("#586763", x + 2, y + 5, 8, 2);
  paint("#667673", x + 1, y + 10, 10, 1);
}

function drawSurface(paint: Paint, tile: string, x: number, y: number): void {
  if (tile === "~") {
    paint("#2d5861", x, y, CELL, CELL);
    paint("#4f8289", x + 1, y + 3, 6, 1);
    paint("#4f8289", x + 5, y + 8, 6, 1);
  } else if (tile === "*") {
    paint("#293f2a", x, y, CELL, CELL);
    paint("#517748", x + 2, y + 2, 5, 3);
    paint("#3f613a", x + 6, y + 6, 5, 4);
    paint("#71905a", x + 1, y + 8, 3, 2);
  } else if (tile === "I") {
    paint("#8bb6b8", x, y, CELL, CELL);
    paint("#c7e1db", x + 2, y + 3, 7, 1);
    paint("#557f91", x + 4, y + 7, 7, 1);
  }
}

function drawDefense(
  context: CanvasRenderingContext2D, paint: Paint, tile: string, x: number, y: number,
): void {
  const region = HALF_REGIONS[tile.toLowerCase()];
  if (region) {
    context.save();
    context.beginPath();
    context.rect(x + region[0], y + region[1], region[2], region[3]);
    context.clip();
  }
  if (tile === "#" || tile === "+" || (region && tile === tile.toLowerCase())) drawBrick(paint, x, y);
  else drawSteel(paint, x, y);
  if (region) context.restore();
  if (tile === "+" || tile === "=") {
    paint("#2a2d28", x, y + HALF - 1, CELL, 2);
    paint(tile === "+" ? "#de8b59" : "#c6d6d3", x + 2, y + HALF, 8, 1);
  }
}

function drawMarker(paint: Paint, color: string, x: number, y: number, down: boolean): void {
  paint(color, x + 3, y + (down ? 4 : 6), 6, 2);
  paint(color, x + 5, y + (down ? 6 : 4), 2, 2);
}

function drawMapTile(
  context: CanvasRenderingContext2D, paint: Paint, tile: string, column: number, row: number, lastRow: number,
): void {
  const x = column * CELL;
  const y = row * CELL;
  paint((column + row) % 2 ? "#34382c" : "#30352b", x, y, CELL, CELL);
  if ("#X+=urdlURDL".includes(tile)) drawDefense(context, paint, tile, x, y);
  else if (tile === "B" || tile === "C") {
    paint("#55462b", x, y, CELL, CELL);
    paint("#efc66f", x + 2, y + 2, 8, 8);
    paint("#221f18", x + 4, y + 4, 4, 4);
  } else drawSurface(paint, tile, x, y);
  if (row === 0 && ENEMY_COLUMNS.includes(column)) drawMarker(paint, "#f68d75", x, y, true);
  if (row === lastRow && PLAYER_COLUMNS.includes(column)) drawMarker(paint, "#91dae0", x, y, false);
}

export function drawMap(canvas: HTMLCanvasElement, tiles: readonly string[]): void {
  const context = canvas.getContext("2d");
  if (!context || !tiles.length || !tiles[0].length) return;
  context.setTransform(canvas.width / (tiles[0].length * CELL), 0, 0, canvas.height / (tiles.length * CELL), 0, 0);
  const paint = paintWith(context);
  tiles.forEach((row, y) => [...row].forEach((tile, x) => drawMapTile(context, paint, tile, x, y, tiles.length - 1)));
}

type TankColors = readonly [armor: string, bright: string, shade: string];

function drawTank(paint: Paint, x: number, y: number, scale: number, colors: TankColors): void {
  const [armor, bright, shade] = colors;
  const pixel: Paint = (color, dx, dy, width, height) => paint(color,
    x + dx * scale, y + dy * scale, width * scale, height * scale);
  pixel("#181e17", -10, 7, 23, 7);
  pixel("#21261d", -11, -5, 21, 17);
  for (const tread of [-11, 6]) {
    pixel("#1b1e17", tread, -8, 5, 19);
    pixel("#766f50", tread + 1, -7, 3, 16);
    for (let lug = -6; lug < 9; lug += 4) pixel("#39392a", tread + 1, lug, 4, 2);
  }
  pixel(shade, -6, -7, 12, 18);
  pixel(armor, -6, -7, 12, 15);
  pixel(bright, -5, -7, 10, 2);
  pixel(shade, -4, -3, 9, 10);
  pixel(armor, -4, -4, 8, 8);
  pixel(bright, -3, -4, 6, 1);
  pixel("#33362a", -2, -15, 5, 13);
  pixel(bright, -2, -15, 3, 11);
  pixel(armor, -2, -15, 5, 2);
  pixel("#302e21", 1, 2, 2, 2);
  pixel(bright, -4, 7, 2, 1);
  pixel(bright, 3, 7, 2, 1);
}

function drawLandscape(paint: Paint): void {
  paint("#202820", 0, 0, 192, 128);
  paint("#2d3728", 0, 10, 192, 43);
  paint("#3a462e", 0, 23, 192, 38);
  paint("#485536", 0, 34, 192, 32);
  paint("#58613a", 0, 43, 192, 20);
  paint("#8e8252", 31, 43, 129, 3);
  paint("#ad935c", 59, 40, 75, 3);
  paint("#cfa367", 84, 35, 29, 5);
  paint("#e0b575", 91, 28, 15, 7);
  paint("#353d2b", 0, 46, 192, 82);
  paint("#49503a", 0, 55, 192, 7);
  paint("#404733", 0, 63, 192, 24);
  paint("#494735", 36, 77, 122, 20);
  paint("#534b36", 19, 93, 157, 16);
  paint("#5b5038", 0, 109, 192, 19);
  for (let index = 0; index < 86; index++) {
    const x = (index * 43) % 192;
    const y = 49 + (index * 29) % 79;
    paint(index % 4 ? "#53523a" : "#827252", x, y, index % 5 + 1, 1);
  }
}

function drawRuins(paint: Paint): void {
  const ruins = [[5, 79], [17, 79], [5, 67], [167, 59], [179, 59], [179, 47], [157, 116], [169, 116]];
  for (const [x, y] of ruins) drawBrick(paint, x, y);
  paint("#262e23", 0, 118, 32, 10);
  paint("#3a4630", 2, 114, 19, 8);
  paint("#606442", 5, 112, 8, 3);
  paint("#313c2c", 175, 90, 17, 8);
  paint("#4b5133", 182, 87, 10, 5);
}

export function drawLobbyArt(canvas: HTMLCanvasElement): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const paint = paintWith(context);
  drawLandscape(paint);
  drawRuins(paint);
  drawTank(paint, 139, 68, 1, ["#8ca774", "#b9d095", "#4c653f"]);
  drawTank(paint, 55, 77, 1, ["#6dabab", "#99d2ca", "#345e59"]);
  drawTank(paint, 97, 93, 2, ["#bd8e43", "#f7ca73", "#806235"]);
  paint("#9b8a59", 72, 117, 5, 1);
  paint("#9b8a59", 120, 113, 7, 1);
}
