#!/usr/bin/env python3
"""Builds the world map of the Voyages page: src/assets/land.json and public/satellite/.

Sources, both free to use:
- Natural Earth 1:50m land and lakes, public domain: ne_50m_land.zip and ne_50m_lakes.zip from
  https://naciscdn.org/naturalearth/50m/physical/ (unpack both).
- NASA Blue Marble Next Generation, credit "NASA Earth Observatory": the 21600x10800 image of
  August with topography and bathymetry, world.topo.bathy.200408.3x21600x10800.jpg, from
  https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/

    python3 -I scripts/build-map.py ne_50m_land.shp ne_50m_lakes.shp world.jpg

Needs ffmpeg and cwebp. Everything is in the Mercator projection, as on a sea chart. The satellite
image is cut into the usual square map tiles (zoom/x-y), 512 pixels each.
"""
import concurrent.futures
import json
import math
import mmap
import pathlib
import shutil
import struct
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
LAND = ROOT / "src/assets/land.json"
TILES = ROOT / "public/satellite"
UNITS = 100_000  # the width of the world in land.json
TOLERANCE = 6  # units a coastline may move to leave out points
MIN_SIZE = {"land": 8, "lakes": 60}  # smaller shapes are left out, in units
TILE = 512
ZOOMS = (3, 5)  # the world and a continent
QUALITY = 62


def mercator(lon, lat):
    lat = max(-85.05, min(85.05, lat))
    return (lon + 180) / 360, 0.5 - math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) / (2 * math.pi)


def polygons(path):
    """The polygons in a shapefile: lists of rings, which are lists of (lon, lat)."""
    data = pathlib.Path(path).read_bytes()
    at = 100
    while at < len(data):
        length = struct.unpack(">i", data[at + 4 : at + 8])[0] * 2
        body = data[at + 8 : at + 8 + length]
        at += 8 + length
        if struct.unpack("<i", body[:4])[0] != 5:
            continue
        parts, points = struct.unpack("<2i", body[36:44])
        starts = [*struct.unpack(f"<{parts}i", body[44 : 44 + 4 * parts]), points]
        xy = struct.unpack(f"<{2 * points}d", body[44 + 4 * parts : 44 + 4 * parts + 16 * points])
        yield [list(zip(xy[2 * a : 2 * b : 2], xy[2 * a + 1 : 2 * b : 2])) for a, b in zip(starts, starts[1:])]


def simplify(points):
    """Douglas-Peucker: keeps the points that matter for the shape."""
    keep, stack = {0, len(points) - 1}, [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = points[a], points[b]
        dx, dy = bx - ax, by - ay
        size = math.hypot(dx, dy)
        far, index = 0, 0
        for i in range(a + 1, b):
            x, y = points[i][0] - ax, points[i][1] - ay
            d = abs(x * dy - y * dx) / size if size else math.hypot(x, y)
            if d > far:
                far, index = d, i
        if far > TOLERANCE:
            keep.add(index)
            stack += [(a, index), (index, b)]
    return [points[i] for i in sorted(keep)]


def encode(ring, kind):
    """A ring as [x, y, dx, dy, dx, dy, ...] in whole units; None when it is too small to see."""
    points = [(x * UNITS, y * UNITS) for x, y in (mercator(*p) for p in ring)]
    xs, ys = zip(*points)
    if max(max(xs) - min(xs), max(ys) - min(ys)) < MIN_SIZE[kind]:
        return None
    points = [(round(x), round(y)) for x, y in simplify(points)]
    if len(points) < 4:
        return None
    flat, last = [], (0, 0)
    for p in points[:-1]:  # the last point repeats the first
        flat += [p[0] - last[0], p[1] - last[1]]
        last = p
    return flat


def shapes(path, kind):
    """All polygons, each a list of encoded rings."""
    encoded = ([r for r in (encode(ring, kind) for ring in polygon) if r] for polygon in polygons(path))
    return [rings for rings in encoded if rings]


def build_tiles(image, zoom, work):
    size = TILE << zoom
    height = min(10800, size)
    raw = work / f"{zoom}.raw"
    subprocess.run(["ffmpeg", "-v", "error", "-i", image, "-vf", f"scale={size}:{height}:flags=lanczos", "-pix_fmt", "rgb24", "-f", "rawvideo", raw], check=True)
    out = TILES / str(zoom)
    out.mkdir(parents=True)
    stride, finer = size * 3, 3

    def source_row(y):  # the row in the plain image for a row of the Mercator map
        lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + 0.5) / size))))
        return (90 - lat) / 180 * height

    def band(ty):
        first = max(0, int(source_row(ty * TILE)) - 3)
        last = min(height, int(source_row((ty + 1) * TILE - 1)) + 4)
        with raw.open("rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
            part = m[first * stride : last * stride]
        # Finer rows first, so picking the nearest one gives no steps far north and south.
        fine = subprocess.run(
            ["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{size}x{last - first}", "-i", "-", "-vf", f"scale={size}:{(last - first) * finer}:flags=bicubic",
             "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], input=part, stdout=subprocess.PIPE, check=True).stdout
        rows = []
        for y in range(ty * TILE, (ty + 1) * TILE):
            i = min((last - first) * finer - 1, max(0, int((source_row(y) - first) * finer)))
            rows.append(fine[i * stride : (i + 1) * stride])
        for tx in range(1 << zoom):
            cut = slice(tx * TILE * 3, (tx + 1) * TILE * 3)
            ppm = work / f"{zoom}-{tx}-{ty}.ppm"
            ppm.write_bytes(b"P6\n%d %d\n255\n" % (TILE, TILE) + b"".join(row[cut] for row in rows))
            subprocess.run(["cwebp", "-quiet", "-q", str(QUALITY), "-m", "6", ppm, "-o", out / f"{tx}-{ty}.webp"], check=True)
            ppm.unlink()

    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        list(pool.map(band, range(1 << zoom)))
    raw.unlink()


def main(land, lakes, image=None):
    LAND.write_text(json.dumps({"units": UNITS, "land": shapes(land, "land"), "lakes": shapes(lakes, "lakes")}, separators=(",", ":")) + "\n")
    print("land.json", LAND.stat().st_size, "bytes")
    if image is None:  # only the coastlines
        return
    if TILES.exists():
        shutil.rmtree(TILES)
    with tempfile.TemporaryDirectory() as work:
        for zoom in ZOOMS:
            build_tiles(image, zoom, pathlib.Path(work))
            files = list((TILES / str(zoom)).iterdir())
            print("satellite", zoom, len(files), "tiles,", sum(f.stat().st_size for f in files), "bytes")


main(*sys.argv[1:])
