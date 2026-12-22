//! Drawn maps of ports from OpenFreeMap (OpenStreetMap data), and photos of them from PDOK (the
//! Netherlands) and EOX (elsewhere). A map or photo is only downloaded when the user presses the
//! button for it; after that it is read from the app data directory, offline.
//! Which tiles make up a map is decided in src/lib/domain/portMap.ts, while downloading: the coarse
//! tiles show where the water of the port is. For a photo that is portPhoto.ts. Until the download
//! is complete, its tiles stay in memory.
//!
//! OpenFreeMap's terms allow this for at most 3000 tiles and 50 MB at a time, with at most 4
//! requests at once and a User-Agent that names the app. PDOK and EOX name no numbers; EOX asks to
//! spread the requests and to keep the tiles on the device.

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
const PHOTOS_DIR: &str = "port-photos";
const EXTENSION: &str = "zip";
/// What the map or photo covers, written and read by portMap.ts.
const AREA: &str = "area.json";
const HOST: &str = "https://tiles.openfreemap.org/";
const TILE_JSON: &str = "https://tiles.openfreemap.org/planet";
const USER_AGENT: &str = concat!("Vaarpapieren/", env!("CARGO_PKG_VERSION"));

/// Web Mercator, as the drawn map: zoom, column and row.
const PDOK: &str = "https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/{z}/{x}/{y}.jpeg";
/// The images of 2016: the only year that is free to use in any app.
const EOX: &str = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg";

const ATTEMPTS: u32 = 3;
const PAUSE: Duration = Duration::from_millis(800);
/// Far more than a real tile, so a broken file cannot fill the memory.
const MAX_TILE_SIZE: u64 = 20_000_000;

/// Zoom, x and y.
type Tile = (u8, u32, u32);

/// Where the tiles come from; as `source` in portMaps.ts.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Map,
    Pdok,
    Eox,
}

struct Limits {
    tiles: usize,
    bytes: usize,
    parallel: usize,
    zoom: u8,
}

impl Source {
    fn is_photo(self) -> bool {
        self != Source::Map
    }

    fn limits(self) -> Limits {
        match self {
            Source::Map => Limits { tiles: 3000, bytes: 50_000_000, parallel: 4, zoom: 14 },
            // Agreed with the user: a photo takes at most 60 MB.
            Source::Pdok => Limits { tiles: 9000, bytes: 60_000_000, parallel: 4, zoom: 18 },
            Source::Eox => Limits { tiles: 3000, bytes: 60_000_000, parallel: 2, zoom: 14 },
        }
    }
}

#[derive(Deserialize)]
struct TileJson {
    tiles: Vec<String>,
}

fn maps_dir(app: &AppHandle, photos: bool) -> Result<PathBuf, String> {
    let dir = if photos { PHOTOS_DIR } else { MAPS_DIR };
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join(dir))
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

fn check_tiles(tiles: &[Tile], limits: &Limits) -> Result<(), String> {
    if tiles.is_empty() || tiles.len() > limits.tiles {
        return Err(format!("Cannot download {} tiles", tiles.len()));
    }
    match tiles.iter().find(|&&(z, x, y)| z > limits.zoom || x >= 1 << z || y >= 1 << z) {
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

/// When it is too busy, EOX sends to a web page instead of giving an error.
fn is_jpeg(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xff, 0xd8])
}

/// A tile as sent, gzipped or not. Empty where there is none.
async fn fetch_tile(client: &Client, url: String, photo: bool) -> Result<Vec<u8>, String> {
    let mut attempt = 1;
    loop {
        let result = async {
            let answer = client.get(&url).header(header::ACCEPT_ENCODING, "gzip").send().await.map_err(|e| e.to_string())?;
            if matches!(answer.status(), StatusCode::NOT_FOUND | StatusCode::NO_CONTENT) {
                return Ok(Vec::new());
            }
            let bytes = answer.error_for_status().map_err(|e| e.to_string())?.bytes().await.map_err(|e| e.to_string())?.to_vec();
            if photo && !is_jpeg(&bytes) { Err("Not a photo".to_string()) } else { Ok(bytes) }
        }
        .await;
        match result {
            Err(_) if attempt < ATTEMPTS => {
                tokio::time::sleep(PAUSE * attempt).await;
                attempt += 1;
            }
            other => return other,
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
    source: Source,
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

async fn start(source: Source, existing: HashMap<Tile, Vec<u8>>) -> Result<Download, String> {
    let client = client()?;
    let template = match source {
        Source::Map => {
            let json = client.get(TILE_JSON).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
            tile_template(json.json().await.map_err(|e| e.to_string())?)?
        }
        Source::Pdok => PDOK.into(),
        Source::Eox => EOX.into(),
    };
    Ok(Download { source, client, template, tiles: existing, count: 0, size: 0 })
}

impl Download {
    /// Gets the tiles that are not there yet. `progress` gets the number of tiles that are in,
    /// and the bytes that the whole download took so far. A map that is too large is an error; a
    /// photo is complete without its last tiles, which only make a part of it sharper.
    async fn fetch(&mut self, tiles: &[Tile], progress: impl Fn(usize, usize)) -> Result<(), String> {
        let limits = self.source.limits();
        check_tiles(tiles, &limits)?;
        let missing: Vec<Tile> = tiles.iter().copied().filter(|tile| !self.tiles.contains_key(tile)).collect();
        self.count += missing.len();
        if self.count > limits.tiles {
            return Err("The map has too many tiles".into());
        }
        let mut done = tiles.len() - missing.len();
        progress(done, self.size);
        let (client, template, photo) = (&self.client, &self.template, self.source.is_photo());
        let mut stream = futures_util::stream::iter(missing.into_iter().map(|tile| {
            let request = fetch_tile(client, tile_url(template, tile), photo);
            async move { request.await.map(|bytes| (tile, bytes)) }
        }))
        .buffer_unordered(limits.parallel);
        while let Some(result) = stream.next().await {
            let (tile, bytes) = result?;
            self.size += bytes.len();
            if self.size > limits.bytes {
                return if photo { Ok(()) } else { Err("The map is too large".into()) };
            }
            self.tiles.insert(tile, if photo { bytes } else { unzipped(bytes)? });
            done += 1;
            progress(done, self.size);
        }
        Ok(())
    }
}

/// First to a temporary file, then renamed, so a map is either complete or not there.
fn write_map(path: &Path, area: &str, tiles: &[(Tile, Vec<u8>)], photo: bool) -> Result<(), String> {
    let partial = path.with_extension("partial");
    let result = (|| -> Result<(), String> {
        fs::create_dir_all(path.parent().expect("maps folder")).map_err(|e| e.to_string())?;
        let mut zip = ZipWriter::new(File::create(&partial).map_err(|e| e.to_string())?);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zip.start_file(AREA, options).map_err(|e| e.to_string())?;
        zip.write_all(area.as_bytes()).map_err(|e| e.to_string())?;
        // Packing a photo again does not make it smaller.
        let (ending, packed) = if photo { ("jpg", options.compression_method(CompressionMethod::Stored)) } else { ("pbf", options) };
        for ((z, x, y), bytes) in tiles {
            zip.start_file(format!("{z}-{x}-{y}.{ending}"), packed).map_err(|e| e.to_string())?;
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
    let mut parts = name.strip_suffix(".pbf").or_else(|| name.strip_suffix(".jpg"))?.split('-');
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

/// Only these tiles, as a photo is too large to keep all of it in memory.
fn read_some(path: &Path, wanted: &[Tile]) -> Result<Vec<(Tile, Vec<u8>)>, String> {
    let mut zip = open_map(path)?;
    let mut tiles = Vec::new();
    for &(z, x, y) in wanted {
        let Ok(file) = zip.by_name(&format!("{z}-{x}-{y}.jpg")) else { continue };
        let mut bytes = Vec::new();
        file.take(MAX_TILE_SIZE).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        tiles.push(((z, x, y), bytes));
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

/// Downloads tiles for the map or photo of one port, and keeps them until `save_port_map`. Starts
/// from what is already there. Returns the contents when `contents` is set.
#[tauri::command]
pub async fn fetch_map_tiles(
    app: AppHandle,
    downloads: State<'_, Downloads>,
    id: String,
    source: Source,
    tiles: Vec<Tile>,
    contents: bool,
    progress: Channel<(usize, usize)>,
) -> Result<Response, String> {
    let path = map_path(&maps_dir(&app, source.is_photo())?, &id)?;
    // Taken out while it is fetching, and only put back when all went well: an error ends the download.
    let waiting = downloads.waiting.lock().map_err(|e| e.to_string())?.remove(&id).filter(|download| download.source == source);
    let (download, answer) = downloads
        .run(&id, async {
            let mut download = match waiting {
                Some(download) => download,
                None => start(source, if path.exists() { read_tiles(&path)? } else { HashMap::new() }).await?,
            };
            download
                .fetch(&tiles, |done, bytes| {
                    let _ = progress.send((done, bytes));
                })
                .await?;
            let answer = if contents { pack(tiles.iter().filter_map(|tile| download.tiles.get(tile).map(|bytes| (*tile, bytes.as_slice())))) } else { Vec::new() };
            Ok((download, answer))
        })
        .await?;
    downloads.waiting.lock().map_err(|e| e.to_string())?.insert(id, download);
    Ok(Response::new(answer))
}

/// Writes the map or photo with these tiles, which have all been fetched. `area` is what it covers.
/// Returns the size of the file.
#[tauri::command]
pub async fn save_port_map(app: AppHandle, downloads: State<'_, Downloads>, id: String, source: Source, tiles: Vec<Tile>, area: String) -> Result<u64, String> {
    let photo = source.is_photo();
    let path = map_path(&maps_dir(&app, photo)?, &id)?;
    let waiting = downloads.waiting.lock().map_err(|e| e.to_string())?.remove(&id);
    let mut download = waiting.filter(|download| download.source == source).ok_or("No map to save")?;
    let mut found = Vec::new();
    for tile in tiles {
        match download.tiles.remove(&tile) {
            Some(bytes) => found.push((tile, bytes)),
            None if photo => {} // did not fit, see `fetch`
            None => return Err(format!("Missing tile: {tile:?}")),
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        write_map(&path, &area, &found, photo)?;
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

/// Removes the map or photo of a port from this computer. Only called after the user confirmed it.
#[tauri::command]
pub fn remove_port_map(app: AppHandle, id: String, photo: bool) -> Result<(), String> {
    match fs::remove_file(map_path(&maps_dir(&app, photo)?, &id)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[tauri::command]
pub async fn read_port_map(app: AppHandle, id: String) -> Result<Response, String> {
    let path = map_path(&maps_dir(&app, false)?, &id)?;
    let tiles = tauri::async_runtime::spawn_blocking(move || read_tiles(&path)).await.map_err(|e| e.to_string())??;
    Ok(Response::new(pack(tiles.iter().map(|(tile, bytes)| (*tile, bytes.as_slice())))))
}

/// The tiles that the photo of a port is made of.
#[tauri::command]
pub async fn list_photo_tiles(app: AppHandle, id: String) -> Result<Vec<Tile>, String> {
    let path = map_path(&maps_dir(&app, true)?, &id)?;
    tauri::async_runtime::spawn_blocking(move || Ok(open_map(&path)?.file_names().filter_map(parse_tile_name).collect()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_photo_tiles(app: AppHandle, id: String, tiles: Vec<Tile>) -> Result<Response, String> {
    let path = map_path(&maps_dir(&app, true)?, &id)?;
    let tiles = tauri::async_runtime::spawn_blocking(move || read_some(&path, &tiles)).await.map_err(|e| e.to_string())??;
    Ok(Response::new(pack(tiles.iter().map(|(tile, bytes)| (*tile, bytes.as_slice())))))
}

/// The maps or photos that are on this computer, each with the area it covers and the size of
/// its file. Leaves out what cannot be read.
#[tauri::command]
pub fn list_port_maps(app: AppHandle, photos: bool) -> Result<Vec<(String, String, u64)>, String> {
    let entries = match fs::read_dir(maps_dir(&app, photos)?) {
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
        let map = Source::Map.limits();
        assert!(check_tiles(&[(14, 8000, 5000)], &map).is_ok());
        assert!(check_tiles(&[], &map).is_err());
        assert!(check_tiles(&[(5, 32, 0)], &map).is_err());
        assert!(check_tiles(&[(15, 0, 0)], &map).is_err());
        assert!(check_tiles(&vec![(14, 0, 0); 3001], &map).is_err());
        assert!(check_tiles(&[(18, 134421, 86043)], &Source::Pdok.limits()).is_ok());
        assert!(check_tiles(&[(15, 0, 0)], &Source::Eox.limits()).is_err());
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
    fn knows_where_the_photos_are() {
        assert_eq!(tile_url(PDOK, (18, 3, 7)), "https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/18/3/7.jpeg");
        // Row before column, and only the images of 2016.
        assert_eq!(tile_url(EOX, (14, 3, 7)), "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/GoogleMapsCompatible/14/7/3.jpg");
        assert!(is_jpeg(&[0xff, 0xd8, 0xff]));
        assert!(!is_jpeg(b"<!DOCTYPE html>"));
        let sources: Vec<Source> = serde_json::from_str("[\"map\",\"pdok\",\"eox\"]").unwrap();
        assert_eq!(sources, [Source::Map, Source::Pdok, Source::Eox]);
    }

    #[test]
    fn reads_only_the_wanted_part_of_a_photo() {
        let path = map_path(&temp_dir("photo"), "12640_1038400").unwrap();
        write_map(&path, "{}", &[((18, 3, 7), b"quay".to_vec()), ((17, 1, 3), b"port".to_vec())], true).unwrap();
        assert_eq!(read_some(&path, &[(17, 1, 3), (17, 9, 9)]).unwrap(), [((17, 1, 3), b"port".to_vec())]);
        assert_eq!(read_tiles(&path).unwrap().len(), 2);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn a_saved_map_reads_back_the_same() {
        let path = map_path(&temp_dir("round-trip"), "12640_1038400").unwrap();
        write_map(&path, "{\"harbour\":[]}", &[((14, 3, 7), b"harbour".to_vec()), ((5, 1, 2), vec![])], false).unwrap();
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
        let mut download = Download { source: Source::Map, client: client().unwrap(), template: String::new(), tiles, count: 3000, size: 0 };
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
            let mut download = start(Source::Map, HashMap::new()).await?;
            download.fetch(&tiles, |_, _| {}).await.map(|()| download)
        });
        assert!(download.unwrap().tiles.values().all(|bytes| bytes.len() > 100));
    }
}
