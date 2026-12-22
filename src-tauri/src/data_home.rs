//! The app identifier names the data folder, and it changed after 1.3.x. At startup, before
//! anything opens the database, the folder of an earlier version is renamed to the current one.
//!
//! The app never starts on an empty folder while earlier data exists: when renaming fails (say,
//! a file is still in use on Windows), it keeps using the earlier folder and tries again the
//! next time.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use tauri::Config;

const DB_FILE: &str = "vaarpapieren.db";
/// Never removed with a leftover folder: a database, and scans received from an iPhone.
const KEEP: [&str; 2] = [DB_FILE, "continuity"];
const RENAME_ATTEMPTS: u32 = 10;
const RENAME_PAUSE: Duration = Duration::from_millis(300);

/// Earlier identifiers have the form `nl.<name>.vaarpapieren`.
fn is_earlier_identifier(name: &str) -> bool {
    name.strip_prefix("nl.")
        .and_then(|rest| rest.strip_suffix(".vaarpapieren"))
        .is_some_and(|middle| !middle.is_empty() && !middle.contains('.'))
}

/// Moves earlier data to the current identifier, or makes `config` use the earlier one when that
/// is not possible. Development builds never move anything: they share the data of the installed
/// app, which may still be an earlier version.
pub fn prepare(config: &mut Config) {
    let Some(base) = dirs::data_dir() else { return };
    let may_move = !cfg!(debug_assertions);
    let identifier = settle(&base, &config.identifier, may_move);
    if identifier != config.identifier {
        config.identifier = identifier;
    } else if may_move {
        move_leftovers(&leftover_dirs(), &config.identifier);
    }
}

/// The identifier whose folder under `base` holds the data, after moving it if needed.
fn settle(base: &Path, current: &str, may_move: bool) -> String {
    let target = base.join(current);
    if target.join(DB_FILE).exists() {
        return current.to_string();
    }
    let Some(earlier) = find_earlier(base) else {
        return current.to_string();
    };
    if may_move {
        let _ = fs::remove_dir(&target); // only succeeds when it is empty
        if rename(&base.join(&earlier), &target) {
            return current.to_string();
        }
    }
    earlier
}

/// The folder of an earlier version with a database; the last used one if there are several.
fn find_earlier(base: &Path) -> Option<String> {
    let modified = |name: &String| -> SystemTime {
        fs::metadata(base.join(name).join(DB_FILE))
            .and_then(|m| m.modified())
            .unwrap_or(SystemTime::UNIX_EPOCH)
    };
    fs::read_dir(base)
        .ok()?
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| is_earlier_identifier(name) && base.join(name).join(DB_FILE).is_file())
        .max_by_key(modified)
}

/// Right after an update the previous process may need a moment to let go of its files.
fn rename(from: &Path, to: &Path) -> bool {
    for attempt in 0..RENAME_ATTEMPTS {
        if attempt > 0 {
            std::thread::sleep(RENAME_PAUSE);
        }
        match fs::rename(from, to) {
            Ok(()) => return true,
            Err(err) => eprintln!("Could not move the data folder: {err}"),
        }
    }
    false
}

/// Folders where the system keeps caches, webview data and window settings per identifier.
fn leftover_dirs() -> Vec<PathBuf> {
    #[cfg(target_os = "macos")]
    let dirs = dirs::home_dir()
        .map(|home| {
            let library = home.join("Library");
            ["Caches", "WebKit", "HTTPStorages", "Preferences"].map(|d| library.join(d)).to_vec()
        })
        .unwrap_or_default();
    #[cfg(windows)]
    let dirs = dirs::data_local_dir().into_iter().collect();
    #[cfg(not(any(target_os = "macos", windows)))]
    let dirs = Vec::new();
    dirs
}

/// Renames these to the current identifier too. When the current one already has its own, the
/// earlier one is only removed if it holds nothing but data the system rebuilds. Best effort:
/// what is still in use now goes at a later start.
fn move_leftovers(dirs: &[PathBuf], current: &str) {
    for entry in dirs.iter().filter_map(|dir| fs::read_dir(dir).ok()).flatten().flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let (identifier, extension) = match name.strip_suffix(".plist") {
            Some(identifier) => (identifier, ".plist"),
            None => (name, ""),
        };
        if !is_earlier_identifier(identifier) {
            continue;
        }
        let path = entry.path();
        let target = path.with_file_name(format!("{current}{extension}"));
        if !target.exists() {
            let _ = fs::rename(&path, &target);
        } else if !KEEP.iter().any(|kept| path.join(kept).exists()) {
            let _ = if path.is_dir() { fs::remove_dir_all(&path) } else { fs::remove_file(&path) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CURRENT: &str = "nl.vaarpapieren.desktop";
    const EARLIER: &str = "nl.example.vaarpapieren";

    fn base(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vaarpapieren-home-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn data(base: &Path, identifier: &str, content: &str) {
        fs::create_dir_all(base.join(identifier).join("files")).unwrap();
        fs::write(base.join(identifier).join(DB_FILE), content).unwrap();
        fs::write(base.join(identifier).join("files/1.pdf"), content).unwrap();
    }

    fn read(base: &Path, identifier: &str, file: &str) -> String {
        fs::read_to_string(base.join(identifier).join(file)).unwrap()
    }

    #[test]
    fn recognises_only_earlier_identifiers() {
        assert!(is_earlier_identifier(EARLIER));
        for other in [CURRENT, "nl..vaarpapieren", "nl.vaarpapieren", "com.example.vaarpapieren", "nl.a.b.vaarpapieren"] {
            assert!(!is_earlier_identifier(other), "{other}");
        }
    }

    #[test]
    fn matches_the_configured_identifier() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["identifier"], CURRENT);
    }

    #[test]
    fn moves_database_and_files_once() {
        let base = base("move");
        data(&base, EARLIER, "mine");
        fs::create_dir_all(base.join(CURRENT)).unwrap(); // an empty folder is no obstacle
        assert_eq!(settle(&base, CURRENT, true), CURRENT);
        assert!(!base.join(EARLIER).exists());
        assert_eq!(read(&base, CURRENT, DB_FILE), "mine");
        assert_eq!(read(&base, CURRENT, "files/1.pdf"), "mine");
        assert_eq!(settle(&base, CURRENT, true), CURRENT);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn a_new_installation_uses_the_current_identifier() {
        let base = base("new");
        assert_eq!(settle(&base, CURRENT, true), CURRENT);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn never_replaces_current_data() {
        let base = base("both");
        data(&base, EARLIER, "old");
        data(&base, CURRENT, "new");
        assert_eq!(settle(&base, CURRENT, true), CURRENT);
        assert_eq!(read(&base, CURRENT, DB_FILE), "new");
        assert_eq!(read(&base, EARLIER, DB_FILE), "old");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn keeps_using_the_earlier_folder_when_it_cannot_move() {
        let base = base("blocked");
        data(&base, EARLIER, "mine");
        fs::create_dir_all(base.join(CURRENT)).unwrap();
        fs::write(base.join(CURRENT).join("something"), "in the way").unwrap();
        assert_eq!(settle(&base, CURRENT, true), EARLIER);
        assert_eq!(read(&base, EARLIER, DB_FILE), "mine");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn development_builds_move_nothing() {
        let base = base("dev");
        data(&base, EARLIER, "mine");
        assert_eq!(settle(&base, CURRENT, false), EARLIER);
        assert!(!base.join(CURRENT).exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn leftovers_are_renamed() {
        let base = base("leftovers");
        fs::create_dir_all(base.join(EARLIER).join("continuity")).unwrap();
        fs::write(base.join(format!("{EARLIER}.plist")), "settings").unwrap();
        fs::create_dir_all(base.join("com.other.app")).unwrap();
        move_leftovers(&[base.clone()], CURRENT);
        assert!(!base.join(EARLIER).exists());
        assert!(!base.join(format!("{EARLIER}.plist")).exists());
        assert!(base.join(CURRENT).join("continuity").exists());
        assert!(base.join(format!("{CURRENT}.plist")).exists());
        assert!(base.join("com.other.app").exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn leftovers_with_documents_are_never_removed() {
        let base = base("leftovers-keep");
        fs::create_dir_all(base.join(CURRENT)).unwrap();
        fs::create_dir_all(base.join(EARLIER).join("cache")).unwrap();
        fs::create_dir_all(base.join("nl.scans.vaarpapieren/continuity")).unwrap();
        data(&base, "nl.withdata.vaarpapieren", "mine");
        move_leftovers(&[base.clone()], CURRENT);
        assert!(!base.join(EARLIER).exists());
        assert!(base.join("nl.scans.vaarpapieren/continuity").exists());
        assert_eq!(read(&base, "nl.withdata.vaarpapieren", DB_FILE), "mine");
        let _ = fs::remove_dir_all(&base);
    }
}
