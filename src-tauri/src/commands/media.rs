// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

use crate::db::{check_outside, data_dir, DbState};
use serde::Serialize;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

use std::process::Command;

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// A recently-imported media file, joined to the note it belongs to.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RecentMediaRow {
    pub filename: String,
    pub media_type: String,
    pub note_id: String,
    pub note_title: String,
    pub created_at: i64,
}

/// Copy a media file into the assets directory and return the filename.
///
/// Deliberately does NOT insert a media_refs row here — the note with
/// note_id may not exist in the DB yet (draft in NoteCreator). The
/// media_refs row is written by register_media_ref once the note is saved.
#[tauri::command]
pub fn import_media(
    _state: State<'_, DbState>,
    file_path: String,
    _note_id: String,
) -> Result<String, String> {
    import_from(&data_dir(), &file_path)
}

/// `data` is Jnana's data folder: nothing in it (database, keys) may be copied out as media.
fn import_from(data: &Path, file_path: &str) -> Result<String, String> {
    let source = Path::new(file_path);
    if !source.exists() {
        return Err(format!("File does not exist: {}", file_path));
    }
    check_outside(data, source)?;

    // Sanitise the extension before interpolating it into the filename — the same
    // way save_asset/import_file do. Not currently exploitable (the name is a UUID),
    // but kept consistent as defense in depth against a value like "../../evil".
    let ext: String = source
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    let uuid = uuid::Uuid::new_v4().to_string();
    let filename = if ext.is_empty() { uuid } else { format!("{}.{}", uuid, ext) };

    let dir = data.join("assets");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create assets dir: {}", e))?;

    let dest = dir.join(&filename);
    std::fs::copy(source, &dest).map_err(|e| {
        log::error!("import_media: failed to copy {} → {}: {}", file_path, dest.display(), e);
        format!("Failed to copy media file: {}", e)
    })?;

    Ok(filename)
}

/// Where LibreOffice's converter may live, tried in order. PATH names first, then
/// each platform's standard install, because a GUI app often doesn't inherit the
/// shell PATH: the Windows installer doesn't add LibreOffice to it, macOS apps
/// opened from Finder get a minimal PATH, and some Linux distros (and Flatpak)
/// only expose `libreoffice`. A path that doesn't exist on this OS just fails to
/// spawn and the next one is tried.
const SOFFICE_CANDIDATES: &[&str] = &[
    "soffice",
    "libreoffice",
    r"C:\Program Files\LibreOffice\program\soffice.exe",
    r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    "/var/lib/flatpak/exports/bin/org.libreoffice.LibreOffice",
];

/// Pandoc: a Homebrew install if there is one (Apple Silicon, then Intel) —
/// Finder-launched macOS apps don't see Homebrew on PATH — otherwise PATH.
fn pandoc_program() -> &'static str {
    ["/opt/homebrew/bin/pandoc", "/usr/local/bin/pandoc"]
        .into_iter()
        .find(|p| Path::new(p).exists())
        .unwrap_or("pandoc")
}

#[tauri::command]
pub async fn convert_to_pdf(file_path: String) -> Result<String, String> {
    let source_path = Path::new(&file_path);
    if !source_path.exists() {
        return Err("File does not exist".to_string());
    }

    let out_dir = std::env::temp_dir();
    let out_name = source_path
        .with_extension("pdf")
        .file_name()
        .map(|n| n.to_os_string())
        .ok_or_else(|| "Invalid source file name".to_string())?;
    let out_file = out_dir.join(out_name);
    let mut success = false;

    // LibreOffice only (PATH, then standard install locations). Pandoc is no fallback:
    // it needs a separate PDF engine, and LibreOffice isn't one it accepts.
    for candidate in SOFFICE_CANDIDATES {
        let mut cmd = Command::new(candidate);
        // Pass paths as OsStr via .arg() rather than to_str().unwrap() so a
        // non-UTF-8 temp path can't panic the converter.
        cmd.arg("--headless")
            .arg("--convert-to")
            .arg("pdf")
            .arg(&file_path)
            .arg("--outdir")
            .arg(&out_dir);
        if let Ok(status) = cmd.status() {
            if status.success() {
                success = true;
                break;
            }
        }
    }

    if !success || !out_file.exists() {
        log::error!("convert_to_pdf: LibreOffice missing or failed");
        return Err("Converting to PDF needs LibreOffice, which wasn't found or couldn't read this file. Extracting the text works without it for .docx and .odt files.".to_string());
    }

    Ok(out_file.to_string_lossy().to_string())
}

/// Largest XML part read out of a document: a guard against a zip bomb.
const MAX_DOCUMENT_XML: u64 = 100 * 1024 * 1024;

/// The main XML part of a DOCX or ODT, which core/documentText.ts turns into text.
#[tauri::command]
pub async fn read_document_xml(file_path: String) -> Result<String, String> {
    use std::io::Read;
    let ext = Path::new(&file_path).extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let part = match ext.as_str() {
        "docx" => "word/document.xml",
        "odt" => "content.xml",
        _ => return Err("Only .docx and .odt files are supported.".to_string()),
    };
    let file = std::fs::File::open(&file_path).map_err(|e| format!("Failed to open the document: {e}"))?;
    let damaged = |_| "The document is damaged or password-protected.".to_string();
    let mut zip = zip::ZipArchive::new(file).map_err(damaged)?;
    let entry = zip.by_name(part).map_err(damaged)?;
    let mut xml = String::new();
    let read = entry.take(MAX_DOCUMENT_XML + 1).read_to_string(&mut xml).map_err(|_| "The document is damaged.".to_string())?;
    if read as u64 > MAX_DOCUMENT_XML {
        return Err("The document is too large.".to_string());
    }
    Ok(xml)
}

#[tauri::command]
pub async fn extract_text(file_path: String) -> Result<String, String> {
    let mut cmd = Command::new(pandoc_program());
    cmd.args(["-t", "plain", &file_path]);

    match cmd.output() {
        Ok(output) if output.status.success() => {
            Ok(String::from_utf8_lossy(&output.stdout).to_string())
        }
        _ => {
            log::error!("extract_text: pandoc failed for {}", file_path);
            Err("Failed to extract text using Pandoc. Make sure Pandoc is installed, or try importing as PDF.".to_string())
        }
    }
}

/// Strip a UTF-8 BOM, then decode lossily (UTF-8 assumed). Spreadsheet exports
/// and hand-written CSVs are overwhelmingly UTF-8; other encodings degrade to
/// replacement chars rather than failing the import.
fn decode_text(bytes: &[u8]) -> String {
    let body = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    String::from_utf8_lossy(body).to_string()
}

/// Read a data file as CSV text for the "insert as editable table" import.
/// `.csv`/`.tsv`/`.txt` are read directly; `.xlsx`/`.xls` are converted to CSV
/// (first/active sheet) via LibreOffice headless — same converter as
/// `convert_to_pdf`, so it inherits the PATH + common-install-location probing.
#[tauri::command]
pub async fn read_table_file(file_path: String) -> Result<String, String> {
    let source_path = Path::new(&file_path);
    if !source_path.exists() {
        return Err("File does not exist".to_string());
    }
    let ext = source_path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();

    if ext == "csv" || ext == "tsv" || ext == "txt" {
        let bytes = std::fs::read(source_path).map_err(|e| format!("Failed to read file: {}", e))?;
        return Ok(decode_text(&bytes));
    }

    if ext == "xlsx" || ext == "xls" {
        let out_dir = std::env::temp_dir();
        let out_name = source_path
            .with_extension("csv")
            .file_name()
            .map(|n| n.to_os_string())
            .ok_or_else(|| "Invalid source file name".to_string())?;
        let out_file = out_dir.join(&out_name);
        let _ = std::fs::remove_file(&out_file); // clear any stale conversion

        let mut success = false;
        for candidate in SOFFICE_CANDIDATES {
            let mut cmd = Command::new(candidate);
            cmd.arg("--headless")
                .arg("--convert-to")
                .arg("csv")
                .arg(&file_path)
                .arg("--outdir")
                .arg(&out_dir);
            if let Ok(status) = cmd.status() {
                if status.success() {
                    success = true;
                    break;
                }
            }
        }
        if !success || !out_file.exists() {
            log::error!("read_table_file: LibreOffice csv conversion failed for {}", file_path);
            return Err("Failed to read the spreadsheet. Install LibreOffice to import .xlsx/.xls as a table.".to_string());
        }
        let bytes = std::fs::read(&out_file).map_err(|e| format!("Failed to read converted CSV: {}", e))?;
        let _ = std::fs::remove_file(&out_file);
        return Ok(decode_text(&bytes));
    }

    Err(format!("Unsupported file type for table import: .{}", ext))
}

/// Insert a media_refs row after the note has been confirmed saved.
/// Call this from the frontend once save_note succeeds.
#[tauri::command]
pub fn register_media_ref(
    state: State<'_, DbState>,
    note_id: String,
    media_type: String,
    filename: String,
) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    // Use the filename as the media_refs.id — import_media already generates a UUID-based
    // filename, so it's unique. This lets PdfViewer (and other viewers) pass the filename
    // directly as mediaId when creating annotations, satisfying the FK constraint.
    crate::db::queries::insert_media_ref(&conn, &filename, &note_id, &media_type, &filename, "{}", now_ms())
        .map_err(|e| format!("Failed to insert media_ref: {}", e))
}

/// Most-recently imported media across the vault (for the dashboard's Recent Imports).
#[tauri::command]
pub fn recent_media(
    state: State<'_, DbState>,
    limit: u32,
    vault_id: Option<String>,
) -> Result<Vec<RecentMediaRow>, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    crate::db::queries::recent_media(&conn, limit as i64, vault_id.as_deref())
        .map_err(|e| format!("Failed to fetch recent media: {}", e))
}

#[tauri::command]
pub fn get_media_refs(
    state: State<'_, DbState>,
    note_id: String,
) -> Result<Vec<String>, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    crate::db::queries::fetch_media_refs(&conn, &note_id)
        .map_err(|e| format!("Failed to fetch media refs: {}", e))
}


#[tauri::command]
pub fn get_media_types(
    state: State<'_, DbState>,
    note_id: String,
    content: Option<String>,
) -> Result<Vec<String>, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    crate::db::queries::fetch_media_types(&conn, &note_id, content.as_deref())
        .map_err(|e| format!("Failed to fetch media refs: {}", e))
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_is_imported_from_the_data_folder() {
        let root = std::env::temp_dir().join(format!("jnana-import-{}", uuid::Uuid::new_v4()));
        let data = root.join("data");
        std::fs::create_dir_all(&data).unwrap();
        for p in [data.join("agent_tools.json"), root.join("a.txt")] {
            std::fs::write(p, "x").unwrap();
        }
        let import = |p: std::path::PathBuf| import_from(&data, &p.to_string_lossy());
        assert_eq!(import(data.join("agent_tools.json")), Err(crate::db::DATA_FOLDER.to_string()));
        assert!(!data.join("assets").exists());
        let name = import(root.join("a.txt")).unwrap();
        assert!(data.join("assets").join(name).is_file());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A GUI app often doesn't inherit the shell PATH (macOS apps opened from
    /// Finder never see Homebrew; the Windows installer doesn't add LibreOffice
    /// to PATH), so conversion probes each platform's standard install too.
    #[test]
    fn reads_the_main_part_of_a_document() {
        use std::io::Write;
        let path = |ext: &str| std::env::temp_dir().join(format!("jnana-doc-{}.{ext}", std::process::id()));
        let read = |p: &Path| tauri::async_runtime::block_on(read_document_xml(p.to_string_lossy().to_string()));
        for (ext, part) in [("docx", "word/document.xml"), ("odt", "content.xml")] {
            let mut zip = zip::ZipWriter::new(std::fs::File::create(path(ext)).unwrap());
            zip.start_file(part, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(b"<x>hi</x>").unwrap();
            zip.finish().unwrap();
            assert_eq!(read(&path(ext)).unwrap(), "<x>hi</x>");
        }
        std::fs::write(path("docx"), b"not a zip").unwrap();
        assert!(read(&path("docx")).is_err());
        assert!(read(&path("txt")).is_err());
        let _ = std::fs::remove_file(path("docx"));
        let _ = std::fs::remove_file(path("odt"));
    }

    #[test]
    fn soffice_candidates_cover_every_platform() {
        for expected in [
            "soffice",
            "libreoffice",
            r"C:\Program Files\LibreOffice\program\soffice.exe",
            "/Applications/LibreOffice.app/Contents/MacOS/soffice",
        ] {
            assert!(SOFFICE_CANDIDATES.contains(&expected), "missing {expected}");
        }
    }

    #[test]
    fn pandoc_falls_back_to_path_when_no_homebrew_install_exists() {
        if !Path::new("/opt/homebrew/bin/pandoc").exists() && !Path::new("/usr/local/bin/pandoc").exists() {
            assert_eq!(pandoc_program(), "pandoc");
        }
    }
}
