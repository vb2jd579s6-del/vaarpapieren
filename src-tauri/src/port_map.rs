//! Drawn maps of ports from OpenFreeMap (OpenStreetMap data). A map is only downloaded when the
//! user presses the button for it; after that it is read from the app data directory, offline.
//! Which tiles make up a map is decided in src/lib/domain/portMap.ts, while downloading: the coarse
//! tiles show where the water of the port is. Until the map is complete, its tiles stay in memory.
//!
//! OpenFreeMap's terms allow this for at most 3000 tiles and 50 MB at a time, with at most 4
//! requests at once and a User-Agent that names the app.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use futures_util::future::{AbortHandle, Abortable};
use futures_util::StreamExt;
use reqwest::{header, Client, StatusCode};
use serde::Deserialize;
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Manager, State};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const MAPS_DIR: &str = "port-maps";
const EXTENSION: &str = "zip";
/// What the map covers, written and read by portMap.ts.
const AREA: &str = "area.json";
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

/// A map that is being downloaded.
struct Download {
    client: Client,
    template: String,
    /// Also the tiles of the map it adds to.
    tiles: HashMap<Tile, Vec<u8>>,
    /// Asked for so far, and their size: the limits are for the whole download.
    count: usize,
    size: usize,
}

/// The downloads that are not saved yet, by map.
#[derive(Default)]
pub struct Downloads {
    waiting: Mutex<HashMap<String, Download>>,
    /// To stop the ones that are fetching right now.
    fetching: Mutex<HashMap<String, AbortHandle>>,
}

impl Downloads {
    /// Runs one fetch, which `stop` can end at any moment; the download is then forgotten.
    async fn run<T>(&self, id: &str, fetch: impl Future<Output = Result<T, String>>) -> Result<T, String> {
        let (handle, registration) = AbortHandle::new_pair();
        self.fetching.lock().map_err(|e| e.to_string())?.insert(id.into(), handle);
        let result = Abortable::new(fetch, registration).await;
        self.fetching.lock().map_err(|e| e.to_string())?.remove(id);
        result.unwrap_or_else(|_| Err("Stopped".into()))
    }

    fn stop(&self, id: &str) -> Result<(), String> {
        if let Some(handle) = self.fetching.lock().map_err(|e| e.to_string())?.remove(id) {
            handle.abort();
        }
        self.waiting.lock().map_err(|e| e.to_string())?.remove(id);
        Ok(())
    }
}

async fn start(existing: HashMap<Tile, Vec<u8>>) -> Result<Download, String> {
    let client = client()?;
    let json = client.get(TILE_JSON).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    let template = tile_template(json.json().await.map_err(|e| e.to_string())?)?;
    Ok(Download { client, template, tiles: existing, count: 0, size: 0 })
}

impl Download {
    /// Gets the tiles that are not there yet. `progress` gets the number of tiles that are in,
    /// and the bytes that the whole download took so far.
    async fn fetch(&mut self, tiles: &[Tile], progress: impl Fn(usize, usize)) -> Result<(), String> {
        check_tiles(tiles)?;
        let missing: Vec<Tile> = tiles.iter().copied().filter(|tile| !self.tiles.contains_key(tile)).collect();
        self.count += missing.len();
        if self.count > MAX_TILES {
            return Err("The map has too many tiles".into());
        }
        let mut done = tiles.len() - missing.len();
        progress(done, self.size);
        let (client, template) = (&self.client, &self.template);
        let mut stream = futures_util::stream::iter(missing.into_iter().map(|tile| {
            let request = fetch_tile(client, tile_url(template, tile));
            async move { request.await.map(|bytes| (tile, bytes)) }
        }))
        .buffer_unordered(MAX_PARALLEL);
        while let Some(result) = stream.next().await {
            let (tile, bytes) = result?;
            self.size += bytes.len();
            if self.size > MAX_BYTES {
                return Err("The map is too large".into());
            }
            self.tiles.insert(tile, unzipped(bytes)?);
            done += 1;
            progress(done, self.size);
        }
        Ok(())
    }
}

/// First to a temporary file, then renamed, so a map is either complete or not there.
fn write_map(path: &Path, area: &str, tiles: &[(Tile, Vec<u8>)]) -> Result<(), String> {
    let partial = path.with_extension("partial");
    let result = (|| -> Result<(), String> {
        fs::create_dir_all(path.parent().expect("maps folder")).map_err(|e| e.to_string())?;
        let mut zip = ZipWriter::new(File::create(&partial).map_err(|e| e.to_string())?);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zip.start_file(AREA, options).map_err(|e| e.to_string())?;
        zip.write_all(area.as_bytes()).map_err(|e| e.to_string())?;
        for ((z, x, y), bytes) in tiles {
            zip.start_file(format!("{z}-{x}-{y}.pbf"), options).map_err(|e| e.to_string())?;
            zip.write_all(bytes).map_err(|e| e.to_string())?;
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
fn pack<'a>(tiles: impl Iterator<Item = (Tile, &'a [u8])>) -> Vec<u8> {
    let mut head = Vec::new();
    let mut body = Vec::new();
    let mut count = 0_u32;
    for ((z, x, y), bytes) in tiles {
        for number in [u32::from(z), x, y, bytes.len() as u32] {
            head.extend(number.to_le_bytes());
        }
        body.extend(bytes);
        count += 1;
    }
    [count.to_le_bytes().to_vec(), head, body].concat()
}

fn open_map(path: &Path) -> Result<ZipArchive<File>, String> {
    ZipArchive::new(File::open(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn read_tiles(path: &Path) -> Result<HashMap<Tile, Vec<u8>>, String> {
    let mut zip = open_map(path)?;
    let mut tiles = HashMap::new();
    for i in 0..zip.len() {
        let file = zip.by_index(i).map_err(|e| e.to_string())?;
        let Some(tile) = parse_tile_name(file.name()) else { continue };
        let mut bytes = Vec::new();
        file.take(MAX_TILE_SIZE).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        tiles.insert(tile, bytes);
    }
    Ok(tiles)
}

fn read_area(path: &Path) -> Result<String, String> {
    let mut zip = open_map(path)?;
    let mut area = String::new();
    let file = zip.by_name(AREA).map_err(|e| e.to_string())?;
    file.take(MAX_TILE_SIZE).read_to_string(&mut area).map_err(|e| e.to_string())?;
    Ok(area)
}

/// Downloads tiles for the map of one port, and keeps them until `save_port_map`. Starts from the
/// map that is already there. Returns the contents when `contents` is set.
#[tauri::command]
pub async fn fetch_map_tiles(
    app: AppHandle,
    downloads: State<'_, Downloads>,
    id: String,
    tiles: Vec<Tile>,
    contents: bool,
    progress: Channel<(usize, usize)>,
) -> Result<Response, String> {
    let path = map_path(&maps_dir(&app)?, &id)?;
    // Taken out while it is fetching, and only put back when all went well: an error ends the download.
    let waiting = downloads.waiting.lock().map_err(|e| e.to_string())?.remove(&id);
    let (download, answer) = downloads
        .run(&id, async {
            let mut download = match waiting {
                Some(download) => download,
                None => start(if path.exists() { read_tiles(&path)? } else { HashMap::new() }).await?,
            };
            download
                .fetch(&tiles, |done, bytes| {
                    let _ = progress.send((done, bytes));
                })
                .await?;
            let answer = if contents { pack(tiles.iter().map(|tile| (*tile, download.tiles[tile].as_slice()))) } else { Vec::new() };
            Ok((download, answer))
        })
        .await?;
    downloads.waiting.lock().map_err(|e| e.to_string())?.insert(id, download);
    Ok(Response::new(answer))
}

/// Writes the map with these tiles, which have all been fetched. `area` is what it covers. Returns
/// the size of the file.
#[tauri::command]
pub async fn save_port_map(app: AppHandle, downloads: State<'_, Downloads>, id: String, tiles: Vec<Tile>, area: String) -> Result<u64, String> {
    let path = map_path(&maps_dir(&app)?, &id)?;
    let mut download = downloads.waiting.lock().map_err(|e| e.to_string())?.remove(&id).ok_or("No map to save")?;
    let tiles = tiles
        .into_iter()
        .map(|tile| download.tiles.remove(&tile).map(|bytes| (tile, bytes)).ok_or_else(|| format!("Missing tile: {tile:?}")))
        .collect::<Result<Vec<_>, _>>()?;
    tauri::async_runtime::spawn_blocking(move || {
        write_map(&path, &area, &tiles)?;
        fs::metadata(&path).map(|m| m.len()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stops a download, or forgets one that will not be saved.
#[tauri::command]
pub fn cancel_port_map(downloads: State<'_, Downloads>, id: String) -> Result<(), String> {
    downloads.stop(&id)
}

/// Removes the map of a port from this computer. Only called after the user confirmed it.
#[tauri::command]
pub fn remove_port_map(app: AppHandle, id: String) -> Result<(), String> {
    match fs::remove_file(map_path(&maps_dir(&app)?, &id)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[tauri::command]
pub async fn read_port_map(app: AppHandle, id: String) -> Result<Response, String> {
    let path = map_path(&maps_dir(&app)?, &id)?;
    let tiles = tauri::async_runtime::spawn_blocking(move || read_tiles(&path)).await.map_err(|e| e.to_string())??;
    Ok(Response::new(pack(tiles.iter().map(|(tile, bytes)| (*tile, bytes.as_slice())))))
}

/// The maps that are on this computer, each with the area it covers and the size of
/// its file. Leaves out what cannot be read.
#[tauri::command]
pub fn list_port_maps(app: AppHandle) -> Result<Vec<(String, String, u64)>, String> {
    let entries = match fs::read_dir(maps_dir(&app)?) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        other => other.map_err(|e| e.to_string())?,
    };
    Ok(entries
        .flatten()
        .filter_map(|entry| {
            let id = entry.file_name().to_str()?.strip_suffix(".zip").filter(|id| is_map_id(id))?.to_string();
            Some((id, read_area(&entry.path()).ok()?, entry.metadata().ok()?.len()))
        })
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
        write_map(&path, "{\"harbour\":[]}", &[((14, 3, 7), b"harbour".to_vec()), ((5, 1, 2), vec![])]).unwrap();
        assert!(!path.with_extension("partial").exists());
        assert_eq!(read_area(&path).unwrap(), "{\"harbour\":[]}");
        let tiles = read_tiles(&path).unwrap();
        assert_eq!(tiles, HashMap::from([((14, 3, 7), b"harbour".to_vec()), ((5, 1, 2), vec![])]));

        let mut expected = Vec::new();
        for n in [1_u32, 14, 3, 7, 7] {
            expected.extend(n.to_le_bytes());
        }
        expected.extend(b"harbour");
        assert_eq!(pack([((14, 3, 7), tiles[&(14, 3, 7)].as_slice())].into_iter()), expected);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn unzips_tiles() {
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        gz.write_all(b"harbour").unwrap();
        assert_eq!(unzipped(gz.finish().unwrap()).unwrap(), b"harbour");
        assert_eq!(unzipped(b"harbour".to_vec()).unwrap(), b"harbour");
    }

    #[test]
    fn the_limit_is_for_the_whole_download() {
        let tiles = HashMap::from([((14, 1, 1), vec![1])]);
        let mut download = Download { client: client().unwrap(), template: String::new(), tiles, count: MAX_TILES, size: 0 };
        // What is there already is not asked for again.
        assert!(tauri::async_runtime::block_on(download.fetch(&[(14, 1, 1)], |_, _| {})).is_ok());
        assert!(tauri::async_runtime::block_on(download.fetch(&[(14, 1, 2)], |_, _| {})).is_err());
    }

    #[test]
    fn a_download_can_be_stopped() {
        let downloads = Downloads::default();
        let fetch = async {
            downloads.stop("1_1").unwrap();
            std::future::pending::<Result<(), String>>().await
        };
        assert_eq!(tauri::async_runtime::block_on(downloads.run("1_1", fetch)), Err("Stopped".into()));
        assert!(downloads.fetching.lock().unwrap().is_empty());
        assert_eq!(tauri::async_runtime::block_on(downloads.run("1_1", async { Ok(3) })), Ok(3));
        assert!(downloads.stop("2_2").is_ok());
    }

    /// Uses the internet, so only by hand: `cargo test -- --ignored downloads`.
    #[test]
    #[ignore]
    fn downloads_tiles() {
        let tiles = [(5, 19, 16), (12, 2498, 2094), (14, 9995, 8376)];
        let download = tauri::async_runtime::block_on(async {
            let mut download = start(HashMap::new()).await?;
            download.fetch(&tiles, |_, _| {}).await.map(|()| download)
        });
        assert!(download.unwrap().tiles.values().all(|bytes| bytes.len() > 100));
    }
}
