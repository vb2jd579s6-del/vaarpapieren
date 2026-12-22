/** Reads a map tile in the Mapbox Vector Tile format (protobuf), as far as the drawn map needs it. */

export type Properties = Record<string, string | number | boolean>;

export interface Feature {
  type: "point" | "line" | "polygon";
  properties: Properties;
  /** Points, lines or rings as x, y, x, y, ... in units of the tile; rings are not closed. */
  parts: number[][];
}

/** Every layer is brought back to this size. */
export const TILE_UNITS = 4096;

const TYPES = [null, "point", "line", "polygon"] as const;

class Reader {
  at: number;
  constructor(
    readonly bytes: Uint8Array,
    from = 0,
    readonly end = bytes.length,
  ) {
    this.at = from;
  }

  /** Plain numbers instead of bits, so values over 32 bits stay right. */
  varint(): number {
    let [value, scale] = [0, 1];
    for (;;) {
      if (this.at >= this.end) throw new Error("Unexpected end of the map tile");
      const byte = this.bytes[this.at++];
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) return value;
      scale *= 128;
    }
  }

  /** The next field: its number, and how it is written. */
  field(): { id: number; wire: number } {
    const key = this.varint();
    return { id: Math.floor(key / 8), wire: key % 8 };
  }

  /** A part with a length in front. */
  part(): Reader {
    const length = this.varint();
    const start = this.at;
    if (start + length > this.end) throw new Error("Unexpected end of the map tile");
    this.at += length;
    return new Reader(this.bytes, start, this.at);
  }

  text(): string {
    const { bytes, at, end } = this.part();
    return new TextDecoder().decode(bytes.subarray(at, end));
  }

  float(size: 4 | 8): number {
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.at, size);
    this.at += size;
    return size === 4 ? view.getFloat32(0, true) : view.getFloat64(0, true);
  }

  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.at += 8;
    else if (wire === 2) this.part();
    else if (wire === 5) this.at += 4;
    else throw new Error(`Unknown field in the map tile: ${wire}`);
  }

  get done(): boolean {
    return this.at >= this.end;
  }
}

const zigzag = (n: number) => (n % 2 === 0 ? n / 2 : -(n + 1) / 2);

function readValue(r: Reader): string | number | boolean {
  let value: string | number | boolean = "";
  while (!r.done) {
    const { id, wire } = r.field();
    if (id === 1) value = r.text();
    else if (id === 2) value = r.float(4);
    else if (id === 3) value = r.float(8);
    else if (id === 4 || id === 5) value = r.varint();
    else if (id === 6) value = zigzag(r.varint());
    else if (id === 7) value = r.varint() !== 0;
    else r.skip(wire);
  }
  return value;
}

function readGeometry(r: Reader, scale: number): number[][] {
  const parts: number[][] = [];
  let [x, y] = [0, 0];
  while (!r.done) {
    const command = r.varint();
    const [kind, count] = [command % 8, Math.floor(command / 8)];
    if (kind === 7) continue; // closes the ring, which is clear from the type
    for (let i = 0; i < count; i++) {
      x += zigzag(r.varint());
      y += zigzag(r.varint());
      if (kind === 1) parts.push([]);
      parts[parts.length - 1].push(x * scale, y * scale);
    }
  }
  return parts;
}

/** The features per layer; only the layers in `wanted` are read. */
export function readTile(bytes: Uint8Array, wanted: ReadonlySet<string>): Map<string, Feature[]> {
  const layers = new Map<string, Feature[]>();
  const tile = new Reader(bytes);
  while (!tile.done) {
    const { id, wire } = tile.field();
    if (id !== 3) {
      tile.skip(wire);
      continue;
    }
    const layer = tile.part();
    let [name, extent] = ["", TILE_UNITS];
    const keys: string[] = [];
    const values: (string | number | boolean)[] = [];
    const features: Reader[] = [];
    while (!layer.done) {
      const field = layer.field();
      if (field.id === 1) name = layer.text();
      else if (field.id === 2) features.push(layer.part());
      else if (field.id === 3) keys.push(layer.text());
      else if (field.id === 4) values.push(readValue(layer.part()));
      else if (field.id === 5) extent = layer.varint();
      else layer.skip(field.wire);
    }
    if (!wanted.has(name)) continue;
    // The size and the names of the properties come after the features.
    layers.set(name, features.flatMap((r): Feature[] => {
      let type: Feature["type"] | null = null;
      let shape: Reader | null = null;
      const properties: Properties = {};
      while (!r.done) {
        const field = r.field();
        if (field.id === 2) {
          const tags = r.part();
          while (!tags.done) {
            const key = keys[tags.varint()];
            properties[key] = values[tags.varint()];
          }
        } else if (field.id === 3) type = TYPES[r.varint()] ?? null;
        else if (field.id === 4) shape = r.part();
        else r.skip(field.wire);
      }
      return type && shape ? [{ type, properties, parts: readGeometry(shape, TILE_UNITS / extent) }] : [];
    }));
  }
  return layers;
}
