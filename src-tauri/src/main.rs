// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod db;
// Used on Linux only; also built for tests, so every platform checks it.
#[cfg(any(target_os = "linux", test))]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod media_server;

use commands::agent_runs::*;
use commands::ai::*;
use commands::ai_presets::*;
use commands::ai_rules::*;
use commands::ai_workspace::*;
use commands::annotations::*;
use commands::assets::*;
use commands::canvas::*;
use commands::chat::*;
use commands::data::*;
use commands::embeddings::*;
use commands::export::*;
use commands::folders::*;
use commands::fonts::*;
use commands::launch::*;
use commands::media::*;
use commands::media_layout::*;
use commands::notes::*;
use commands::plugins::*;
use commands::plugin_loader::*;
use commands::themes::*;
use commands::user_tools::*;
use commands::vaults::*;
use commands::web::*;
use commands::web_search::*;
use commands::workspaces::*;
use commands::note_templates::*;

use std::io::{Read, Seek, SeekFrom};
use std::sync::Mutex;

use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_log::{Target, TargetKind};
use tauri_plugin_opener::OpenerExt;

/// WebKitGTK ships with getUserMedia switched off and denies every permission
/// request it isn't told how to answer; wry configures neither, so voice notes
/// can't reach the microphone on Linux. Turn media streams on for the app's own
/// webview and grant microphone/camera requests only — anything else
/// (geolocation, notifications…) keeps WebKitGTK's default deny. macOS needs no
/// code: wry already grants capture there; Info.plist carries the usage text.
#[cfg(target_os = "linux")]
fn enable_linux_microphone(app: &tauri::App) {
    use glib::prelude::ObjectExt;
    use webkit2gtk::{PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, WebViewExt};

    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let result = window.with_webview(|webview| {
        let view = webview.inner();
        if let Some(settings) = WebViewExt::settings(&view) {
            settings.set_enable_media_stream(true);
        }
        view.connect_permission_request(|_, request| {
            if request.is::<UserMediaPermissionRequest>() {
                request.allow();
                return true;
            }
            false
        });
    });
    if let Err(e) = result {
        log::warn!("could not enable microphone access: {e}");
    }
}

/// True for the app's own WebView origins — the only legitimate callers of the
/// `jnana-asset://` scheme. Tauri v2 uses `tauri://localhost` (macOS/Linux) and
/// `http(s)://tauri.localhost` / `http://<scheme>.localhost` (Windows). In
/// `tauri dev` the WebView is served by the Vite dev server, so the origin also
/// carries a port (`http://localhost:1420`) — strip it before matching, or
/// fetch-based consumers (pdf.js) get a `null` ACAO and are CORS-blocked in dev.
fn is_app_origin(origin: &str) -> bool {
    let host = origin
        .strip_prefix("tauri://")
        .or_else(|| origin.strip_prefix("https://"))
        .or_else(|| origin.strip_prefix("http://"));
    match host {
        // Origin is `scheme://host[:port]` (no path), so the first `:` starts the
        // port — everything before it is the host we match against.
        Some(h) => {
            let host_only = h.split(':').next().unwrap_or(h);
            host_only == "localhost" || host_only.ends_with(".localhost")
        }
        None => false,
    }
}

/// The `Access-Control-Allow-Origin` value for an asset response. Narrowed from a
/// blanket `*`: reflect the request's `Origin` only when it's an app origin, else
/// deny with `null`. Media elements (`<img>`/`<video>`) send no Origin and aren't
/// CORS-checked, so they're unaffected; fetch-based consumers (pdf.js) run from the
/// app origin and are reflected — but an arbitrary web origin is no longer allowed.
fn asset_acao(request: &tauri::http::Request<Vec<u8>>) -> String {
    request
        .headers()
        .get("origin")
        .and_then(|v| v.to_str().ok())
        .filter(|o| is_app_origin(o))
        .map(|o| o.to_string())
        .unwrap_or_else(|| "null".to_string())
}

fn mime_from_ext(ext: &str) -> &'static str {
    match ext {
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        "mkv" => "video/x-matroska",
        "ogg" => "video/ogg",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "oga" | "opus" => "audio/ogg",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => "application/octet-stream",
    }
}

fn main() {
    // WebKitGTK's DMA-BUF renderer shows a blank white window on some Linux
    // GPU/driver setups (notably NVIDIA, often under Wayland). Disable it unless
    // the user set the variable themselves; it costs a little GPU speed where the
    // renderer would have worked. Set before any thread exists.
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    let builder = tauri::Builder::default();
    // WebKitGTK can't play media from `jnana-asset://` — see media_server.rs. If the
    // server can't start, the app still runs, without playback; that is logged in
    // `setup`, once the logger exists.
    #[cfg(target_os = "linux")]
    let (builder, media_error) = match media_server::start(db::safe_asset_file) {
        Ok(base) => (builder.plugin(media_server::plugin(&base)), None),
        Err(e) => (builder, Some(e)),
    };

    builder
        // Logging first so the database init/migrations below are captured. Writes
        // to stdout, a rotating file in the OS log dir, and the devtools console.
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir { file_name: Some("jnana".into()) }),
                    // Feeds Settings → Developer → Developer Log. Records that came
                    // *from* the webview are skipped so they don't echo back as Rust lines.
                    Target::new(TargetKind::Webview).filter(|m| !m.target().starts_with("webview")),
                ])
                .level(if cfg!(debug_assertions) {
                    log::LevelFilter::Debug
                } else {
                    log::LevelFilter::Info
                })
                .max_file_size(5_000_000)
                // Up to 5 × 5 MB: rotated files are kept (date-stamped) instead of
                // the previous file being discarded the moment it filled up.
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(5))
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        // AI settings (incl. the API key) live Rust-side — see commands/ai.rs.
        .manage(AiState(Mutex::new(load_config_from_disk())))
        // Cancellation flags for in-flight streaming chat requests.
        .manage(StreamCancels::default())
        // Form-made agent tools: keys and allowed programs, and the calls now running.
        .manage(ToolFileState(Mutex::new(load_tool_file(&db::data_dir()))))
        .manage(ToolCalls::default())
        // Initialize the database after the logger is installed so migrations and
        // any staged restore-swap are logged. Shared with all commands via state.
        .setup(move |app| {
            log::info!(
                "Jnana starting — v{} ({} {}, {} build)",
                env!("CARGO_PKG_VERSION"),
                std::env::consts::OS,
                std::env::consts::ARCH,
                if cfg!(debug_assertions) { "debug" } else { "release" }
            );
            let db_started = std::time::Instant::now();
            // A failed migration or corrupt database must not crash with a raw
            // panic (a WebView-less hard crash). Migrations are transactional
            // (db/schema.rs), so the on-disk schema is never half-applied and the
            // database file plus any existing backups stay intact — surface a
            // recoverable native dialog pointing the user at them, then exit
            // cleanly instead of unwinding.
            match db::init_db() {
                Ok(conn) => {
                    log::info!("init_db: ready in {} ms", db_started.elapsed().as_millis());
                    app.manage(Mutex::new(conn));
                }
                Err(e) => {
                    log::error!("init_db failed: {}", e);
                    let data_dir = db::data_dir();
                    let msg = format!(
                        "Jnana could not open its database.\n\n{e}\n\nYour notes and any backups are stored in:\n{}\n\nYou can restore a backup (or move the database file aside) from there, then relaunch. Detailed logs are in the app log folder.",
                        data_dir.display(),
                    );
                    let open_folder = app
                        .dialog()
                        .message(msg)
                        .title("Jnana — Database Error")
                        .kind(MessageDialogKind::Error)
                        .buttons(MessageDialogButtons::OkCancelCustom(
                            "Open data folder".into(),
                            "Quit".into(),
                        ))
                        .blocking_show();
                    if open_folder {
                        let _ = app
                            .opener()
                            .open_path(data_dir.to_string_lossy().to_string(), None::<&str>);
                    }
                    // Exit cleanly rather than propagating the error (which Tauri
                    // would surface as another raw panic).
                    std::process::exit(1);
                }
            }
            std::thread::spawn(prune_file_backups);
            #[cfg(target_os = "linux")]
            {
                if let Some(e) = &media_error {
                    log::error!("media server failed to start; video and audio won't play: {e}");
                }
                enable_linux_microphone(app);
            }
            Ok(())
        })
        .register_uri_scheme_protocol("jnana-asset", |_app, request| {
            let path = request.uri().path();
            let filename = path.trim_start_matches('/');
            // Narrowed CORS: reflect only app origins, deny others (was a blanket `*`).
            let acao = asset_acao(&request);

            // Shared guard: rejects traversal/absolute names and confirms the
            // resolved file stays inside assets_dir() (see db::safe_asset_file).
            let filepath = match db::safe_asset_file(filename) {
                Ok(p) => p,
                Err(_) => {
                    return tauri::http::Response::builder()
                        .status(400)
                        .header("Access-Control-Allow-Origin", acao.clone())
                        .body(b"Invalid filename".to_vec())
                        .unwrap();
                }
            };

            if !filepath.exists() {
                return tauri::http::Response::builder()
                    .status(404)
                    .header("Access-Control-Allow-Origin", acao.clone())
                    .body(b"Not found".to_vec())
                    .unwrap();
            }

            let ext = filepath
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("");
            let content_type = mime_from_ext(ext);

            let file_size = std::fs::metadata(&filepath)
                .map(|m| m.len())
                .unwrap_or(0);

            // Check for Range header (for video seeking / streaming)
            let range_header = request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());

            // `file_size > 0` guards the `file_size - 1` math below: a 0-byte asset
            // would underflow (u64 wrap / debug panic) and then try to allocate a
            // ~u64::MAX buffer. Empty files fall through to the full 200 response.
            if let (Some(ref range_str), true) = (&range_header, file_size > 0) {
                if let Some(range) = range_str.strip_prefix("bytes=") {
                    let parts: Vec<&str> = range.splitn(2, '-').collect();
                    let start: u64 = parts[0].parse().unwrap_or(0);
                    let end: u64 = if parts.len() > 1 && !parts[1].is_empty() {
                        parts[1].parse().unwrap_or(file_size - 1)
                    } else {
                        std::cmp::min(start + 8 * 1024 * 1024, file_size) - 1
                    };
                    let end = std::cmp::min(end, file_size - 1);
                    let length = (end - start + 1) as usize;

                    if let Ok(mut file) = std::fs::File::open(&filepath) {
                        let _ = file.seek(SeekFrom::Start(start));
                        let mut buffer = vec![0u8; length];
                        let _ = file.read_exact(&mut buffer);

                        return tauri::http::Response::builder()
                            .status(206)
                            .header("Access-Control-Allow-Origin", acao.clone())
                            .header("Content-Type", content_type)
                            .header(
                                "Content-Range",
                                format!("bytes {}-{}/{}", start, end, file_size),
                            )
                            .header("Content-Length", length.to_string())
                            .header("Accept-Ranges", "bytes")
                            .body(buffer)
                            .unwrap();
                    }
                }
            }

            // Full file response (for images or small files)
            let bytes = std::fs::read(&filepath).unwrap_or_default();
            tauri::http::Response::builder()
                .status(200)
                .header("Access-Control-Allow-Origin", acao)
                .header("Content-Type", content_type)
                .header("Content-Length", file_size.to_string())
                .header("Accept-Ranges", "bytes")
                .body(bytes)
                .unwrap()
        })
        .invoke_handler(tauri::generate_handler![
            get_all_notes,
            get_note,
            set_note_kind,
            save_note,
            delete_note,
            trash_note,
            convert_note_kind,
            restore_note,
            list_trashed_notes,
            empty_trash,
            purge_expired_trash,
            get_links,
            get_all_links,
            create_link,
            remove_link,
            sync_links,
            save_asset,
            save_temp_file,
            get_asset,
            get_asset_path,
            open_asset,
            import_media,
            convert_to_pdf,
            extract_text,
            read_document_xml,
            read_table_file,
            register_media_ref,
            get_media_refs,
            get_media_types,
            recent_media,
            save_annotation,
            get_annotations_for_note,
            get_annotations_for_media,
            update_annotation,
            update_annotation_position,
            delete_annotation,
            add_favourite,
            get_favourite_note_ids,
            remove_favourite,
            set_note_progress,
            list_note_progress,
            get_ai_config,
            set_ai_config,
            clear_ai_key,
            save_ai_preset,
            update_ai_preset,
            apply_ai_preset,
            rename_ai_preset,
            delete_ai_preset,
            ai_request,
            ai_chat_stream,
            ai_chat_cancel,
            transcribe_audio,
            import_file,
            export_notes,
            remove_export_files,
            write_text_file,
            write_binary_file,
            write_binary_file_raw,
            export_assets,
            get_storage_stats,
            create_backup,
            restore_backup,
            import_markdown_dir,
            open_logs_dir,
            get_data_dir,
            restart_app,
            list_workspaces,
            save_workspace,
            delete_workspace,
            list_workspace_counts,
            list_workspace_notes,
            add_workspace_note,
            add_workspace_notes,
            remove_workspace_note,
            set_workspace_note_pinned,
            list_note_workspace_ids,
            list_note_templates,
            save_note_template,
            delete_note_template,
            get_note_fields,
            list_note_fields,
            set_note_fields,
            count_field_answers,
            remove_field_answers,
            list_folders,
            save_folder,
            delete_folder,
            move_folder,
            set_note_folder,
            create_review_folder,
            create_staged_note,
            list_staged_notes,
            create_staged_item,
            list_staged_items,
            delete_staged_item,
            approve_review_folder,
            discard_staged_note,
            discard_review_folder,
            expire_review_folders,
            save_agent_run,
            list_agent_runs,
            delete_agent_run,
            mark_interrupted_runs,
            list_agents,
            save_agent,
            delete_agent,
            list_agent_permissions,
            set_agent_permissions,
            list_user_tools,
            save_user_tool,
            delete_user_tool,
            set_user_tool_key,
            run_user_tool,
            preview_user_tool,
            stop_user_tool,
            resolve_program,
            set_conversation_agent,
            list_apps,
            resolve_open_path,
            resolve_app_path,
            open_app,
            open_path,
            resolve_save_path,
            save_file,
            undo_saved_file,
            delete_file_backups,
            list_vaults,
            save_vault,
            delete_vault,
            set_note_vault,
            get_or_create_workspace_canvas,
            list_canvases,
            get_canvas,
            save_canvas,
            rename_canvas,
            delete_canvas,
            fetch_link_preview, fetch_page_html, web_search,
            save_note_embeddings,
            search_embeddings,
            delete_note_embeddings,
            get_indexed_note_ids,
            get_index_stats,
            get_index_times,
            save_attachment_text,
            get_attachment_text,
            get_all_attachment_text,
            list_conversations,
            get_conversation,
            save_conversation,
            delete_conversation,
            rename_conversation,
            list_presets,
            save_preset,
            delete_preset,
            list_projects,
            save_project,
            delete_project,
            list_project_knowledge,
            add_project_knowledge,
            remove_project_knowledge,
            list_rules,
            save_rule,
            delete_rule,
            list_project_rules,
            set_project_rules,
            list_themes,
            save_theme,
            delete_theme,
            get_active_theme,
            set_active_theme,
            install_fonts,
            list_fonts,
            remove_font,
            get_media_layout,
            set_media_layout,
            plugin_kv_get,
            plugin_kv_set,
            plugin_kv_delete,
            plugin_kv_list,
            plugin_kv_clear,
            plugin_kv_owners,
            scaffold_plugin,
            list_installed_plugins,
            read_zip_manifest,
            read_local_manifest,
            install_plugin,
            revoke_plugin_permissions,
            preview_plugin_grant,
            apply_plugin_grant,
            remove_plugin,
            read_plugin_main,
            package_plugin,
            fetch_plugin_catalog,
            preview_plugin_download,
            plugin_fetch,
            plugin_read_asset,
            plugin_read_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::is_app_origin;

    #[test]
    fn accepts_tauri_webview_origins() {
        for ok in [
            "tauri://localhost",
            "http://tauri.localhost",
            "https://tauri.localhost",
            "http://jnana-asset.localhost",
            "http://localhost",
            // `tauri dev` serves the WebView from the Vite dev server (with port).
            "http://localhost:1420",
        ] {
            assert!(is_app_origin(ok), "should accept {ok}");
        }
    }

    #[test]
    fn rejects_foreign_origins() {
        for bad in [
            "https://evil.com",
            "http://localhost.evil.com",
            // A port must not let a foreign host masquerade as localhost.
            "http://localhost.evil.com:1420",
            "https://evil.com:1420",
            "https://tauri.localhost.evil.com",
            "file://",
            "null",
            "",
        ] {
            assert!(!is_app_origin(bad), "should reject {bad}");
        }
    }
}