//! Drawn maps of ports from OpenFreeMap (OpenStreetMap data). A map is only downloaded when the
//! user presses the button for it; after that it is read from the app data directory, offline.
//! Which tiles make up a map is decided in src/lib/domain/portMap.ts.
//!
//! OpenFreeMap's terms allow this for at most 3000 tiles and 50 MB at a time, with at most 4
//! requests at once and a User-Agent that names the app.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::{header, Client, StatusCode};
use serde::Deserialize;
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Manager};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const MAPS_DIR: &str = "port-maps";
const EXTENSION: &str = "zip";
const HOST: &str = "https://tiles.openfreemap.org/";
const TILE_JSON: &str = "https://tiles.openfreemap.org/planet";
const USER_AGENT: &str = concat!("Vaarpapieren/", env!("CARGO_PKG_VERSION"));

const MAX_TILES: usize = 3000;
const MAX_BYTES: usize = 50_000_000;
const MAX_PARALLEL: usize = 4;
const ATTEMPTS: u32 = 2;
/// Far more than a real tile, so a broken file cannot fill the memory.
const MAX_TILE_SIZE: u64 = 20_000_000;

/// Zoom, x and y.
type Tile = (u8, u32, u32);

#[derive(Deserialize)]
struct TileJson {
    tiles: Vec<String>,
}

fn maps_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join(MAPS_DIR))
}

/// Only a plain name, as made by `mapId` in portMap.ts: no folders and no `..`.
fn is_map_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.bytes().all(|b| b.is_ascii_digit() || b == b'-' || b == b'_')
}

fn map_path(dir: &Path, id: &str) -> Result<PathBuf, String> {
    if !is_map_id(id) {
        return Err(format!("Invalid map: {id}"));
    }
    Ok(dir.join(id).with_extension(EXTENSION))
}

fn check_tiles(tiles: &[Tile]) -> Result<(), String> {
    if tiles.is_empty() || tiles.len() > MAX_TILES {
        return Err(format!("Cannot download {} tiles", tiles.len()));
    }
    match tiles.iter().find(|&&(z, x, y)| z > 14 || x >= 1 << z || y >= 1 << z) {
        Some(tile) => Err(format!("Invalid tile: {tile:?}")),
        None => Ok(()),
    }
}

/// The address of the tiles holds the date of the map data, so it is asked for each time.
fn tile_template(json: TileJson) -> Result<String, String> {
    json.tiles
        .into_iter()
        .find(|t| t.starts_with(HOST) && ["{z}", "{x}", "{y}"].iter().all(|part| t.contains(part)))
        .ok_or_else(|| "Unexpected answer from OpenFreeMap".into())
}

fn tile_url(template: &str, (z, x, y): Tile) -> String {
    template.replace("{z}", &z.to_string()).replace("{x}", &x.to_string()).replace("{y}", &y.to_string())
}

fn client() -> Result<Client, String> {
    // The updater does the same, but only once it looks for an update.
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())
}

/// A tile as sent, gzipped or not. Empty where the map has none.
async fn fetch_tile(client: &Client, url: String) -> Result<Vec<u8>, String> {
    let mut attempt = 1;
    loop {
        let result = async {
            let answer = client.get(&url).header(header::ACCEPT_ENCODING, "gzip").send().await?;
            if matches!(answer.status(), StatusCode::NOT_FOUND | StatusCode::NO_CONTENT) {
                return Ok(Vec::new());
            }
            Ok::<_, reqwest::Error>(answer.error_for_status()?.bytes().await?.to_vec())
        }
        .await;
        match result {
            Err(_) if attempt < ATTEMPTS => attempt += 1,
            other => return other.map_err(|e| e.to_string()),
        }
    }
}

fn unzipped(bytes: Vec<u8>) -> Result<Vec<u8>, String> {
    if !bytes.starts_with(&[0x1f, 0x8b]) {
        return Ok(bytes);
    }
    let mut out = Vec::new();
    flate2::read::MultiGzDecoder::new(bytes.as_slice())
        .take(MAX_TILE_SIZE)
        .read_to_end(&mut out)
        .map_err(|e| e.to_string())?;
    Ok(out)
}

async fn fetch_all(tiles: &[Tile], progress: impl Fn(usize)) -> Result<Vec<(Tile, Vec<u8>)>, String> {
    let client = client()?;
    let json = client.get(TILE_JSON).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    let template = tile_template(json.json().await.map_err(|e| e.to_string())?)?;

    let mut stream = futures_util::stream::iter(tiles.iter().copied().map(|tile| {
        let request = fetch_tile(&client, tile_url(&template, tile));
        async move { request.await.map(|bytes| (tile, bytes)) }
    }))
    .buffer_unordered(MAX_PARALLEL);

    let mut size = 0;
    let mut fetched = Vec::with_capacity(tiles.len());
    while let Some(result) = stream.next().await {
        let (tile, bytes) = result?;
        size += bytes.len();
        if size > MAX_BYTES {
            return Err("The map is too large".into());
        }
        fetched.push((tile, bytes));
        progress(fetched.len());
    }
    Ok(fetched)
}

/// First to a temporary file, then renamed, so a map is either complete or not there.
fn write_map(path: &Path, tiles: Vec<(Tile, Vec<u8>)>) -> Result<(), String> {
    let partial = path.with_extension("partial");
    let result = (|| -> Result<(), String> {
        fs::create_dir_all(path.parent().expect("maps folder")).map_err(|e| e.to_string())?;
        let mut zip = ZipWriter::new(File::create(&partial).map_err(|e| e.to_string())?);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for ((z, x, y), bytes) in tiles {
            zip.start_file(format!("{z}-{x}-{y}.pbf"), options).map_err(|e| e.to_string())?;
            zip.write_all(&unzipped(bytes)?).map_err(|e| e.to_string())?;
        }
        zip.finish().map_err(|e| e.to_string())?;
        Ok(())
    })();
    if let Err(err) = result {
        let _ = fs::remove_file(&partial);
        return Err(err);
    }
    fs::rename(&partial, path).map_err(|e| e.to_string())
}

fn parse_tile_name(name: &str) -> Option<Tile> {
    let mut parts = name.strip_suffix(".pbf")?.split('-');
    let tile = (parts.next()?.parse().ok()?, parts.next()?.parse().ok()?, parts.next()?.parse().ok()?);
    parts.next().is_none().then_some(tile)
}

/// All tiles in one piece, read by `unpackTiles` in portMap.ts: the number of tiles, then z, x, y
/// and size of each, then their contents; every number is 4 bytes, little-endian.
fn read_map(path: &Path) -> Result<Vec<u8>, String> {
    let mut zip = ZipArchive::new(File::open(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let mut head = Vec::new();
    let mut body = Vec::new();
    let mut count = 0_u32;
    for i in 0..zip.len() {
        let file = zip.by_index(i).map_err(|e| e.to_string())?;
        let Some((z, x, y)) = parse_tile_name(file.name()) else { continue };
        let start = body.len();
        file.take(MAX_TILE_SIZE).read_to_end(&mut body).map_err(|e| e.to_string())?;
        for number in [u32::from(z), x, y, (body.len() - start) as u32] {
            head.extend(number.to_le_bytes());
        }
        count += 1;
    }
    Ok([count.to_le_bytes().to_vec(), head, body].concat())
}

/// Downloads the map of one port. `progress` gets the number of tiles that are in.
#[tauri::command]
pub async fn download_port_map(app: AppHandle, id: String, tiles: Vec<Tile>, progress: Channel<usize>) -> Result<(), String> {
    let path = map_path(&maps_dir(&app)?, &id)?;
    check_tiles(&tiles)?;
    let fetched = fetch_all(&tiles, |done| {
        let _ = progress.send(done);
    })
    .await?;
    tauri::async_runtime::spawn_blocking(move || write_map(&path, fetched)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_port_map(app: AppHandle, id: String) -> Result<Response, String> {
    let path = map_path(&maps_dir(&app)?, &id)?;
    tauri::async_runtime::spawn_blocking(move || read_map(&path)).await.map_err(|e| e.to_string())?.map(Response::new)
}

/// The maps that are on this computer.
#[tauri::command]
pub fn list_port_maps(app: AppHandle) -> Result<Vec<String>, String> {
    let entries = match fs::read_dir(maps_dir(&app)?) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        other => other.map_err(|e| e.to_string())?,
    };
    Ok(entries
        .flatten()
        .filter_map(|entry| entry.file_name().to_str()?.strip_suffix(".zip").map(String::from))
        .filter(|id| is_map_id(id))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vaarpapieren-port-map-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn accepts_only_plain_map_names() {
        assert!(is_map_id("12640_1038400"));
        assert!(is_map_id("-40500_396300"));
        for bad in ["", "..", "../vaarpapieren", "a/b", "C:x", "1.zip"] {
            assert!(!is_map_id(bad), "{bad}");
        }
    }

    #[test]
    fn keeps_to_the_terms_of_the_source() {
        assert!(check_tiles(&[(14, 8000, 5000)]).is_ok());
        assert!(check_tiles(&[]).is_err());
        assert!(check_tiles(&[(5, 32, 0)]).is_err());
        assert!(check_tiles(&[(15, 0, 0)]).is_err());
        assert!(check_tiles(&vec![(14, 0, 0); MAX_TILES + 1]).is_err());
        assert!(USER_AGENT.starts_with("Vaarpapieren/"));
    }

    #[test]
    fn only_asks_openfreemap_for_tiles() {
        let json = |url: &str| TileJson { tiles: vec![url.into()] };
        let template = tile_template(json("https://tiles.openfreemap.org/planet/2026_pt/{z}/{x}/{y}.pbf")).unwrap();
        assert_eq!(tile_url(&template, (14, 3, 7)), "https://tiles.openfreemap.org/planet/2026_pt/14/3/7.pbf");
        assert!(tile_template(json("https://example.com/{z}/{x}/{y}.pbf")).is_err());
        assert!(tile_template(json("https://tiles.openfreemap.org/planet")).is_err());
    }

    #[test]
    fn a_saved_map_reads_back_the_same() {
        let path = map_path(&temp_dir("round-trip"), "12640_1038400").unwrap();
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        gz.write_all(b"harbour").unwrap();
        write_map(&path, vec![((14, 3, 7), gz.finish().unwrap()), ((5, 1, 2), vec![])]).unwrap();
        assert!(!path.with_extension("partial").exists());

        let mut expected = Vec::new();
        for n in [2_u32, 14, 3, 7, 7, 5, 1, 2, 0] {
            expected.extend(n.to_le_bytes());
        }
        expected.extend(b"harbour");
        assert_eq!(read_map(&path).unwrap(), expected);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    /// Uses the internet, so only by hand: `cargo test -- --ignored downloads`.
    #[test]
    #[ignore]
    fn downloads_tiles() {
        let tiles = [(5, 19, 16), (12, 2498, 2094), (14, 9995, 8376)];
        let fetched = tauri::async_runtime::block_on(fetch_all(&tiles, |_| {})).unwrap();
        assert_eq!(fetched.len(), 3);
        assert!(fetched.into_iter().all(|(_, bytes)| unzipped(bytes).unwrap().len() > 100));
    }
}
