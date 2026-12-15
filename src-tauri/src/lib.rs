use std::sync::Mutex;

use tauri::{ipc::Response, State};

/// The same limit the app applies to any file it is given.
const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;

/// Files the app was asked to open: "Abrir com o Fluva", or a PDF
/// double-clicked once Fluva is its default app, arrive as command-line
/// arguments. They are read once at startup and handed to the page on
/// request — nothing else on disk is reachable through these commands.
struct OpenedFiles(Mutex<Vec<(String, Vec<u8>)>>);

fn files_from_args() -> Vec<(String, Vec<u8>)> {
  std::env::args_os()
    .skip(1)
    .map(std::path::PathBuf::from)
    .filter(|path| {
      let accepted = path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "pdf" | "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "avif"))
        .unwrap_or(false);
      accepted && std::fs::metadata(path).map(|m| m.is_file() && m.len() <= MAX_FILE_BYTES).unwrap_or(false)
    })
    .filter_map(|path| {
      let name = path.file_name()?.to_string_lossy().into_owned();
      let bytes = std::fs::read(&path).ok()?;
      Some((name, bytes))
    })
    .collect()
}

#[tauri::command]
fn opened_file_names(files: State<OpenedFiles>) -> Vec<String> {
  files.0.lock().unwrap().iter().map(|(name, _)| name.clone()).collect()
}

/// Hands over one opened file's bytes, once — they're not kept around after.
#[tauri::command]
fn take_opened_file(index: usize, files: State<OpenedFiles>) -> Response {
  let mut list = files.0.lock().unwrap();
  let bytes = list.get_mut(index).map(|(_, bytes)| std::mem::take(bytes)).unwrap_or_default();
  Response::new(bytes)
}

/// Android-only bridge to the Kotlin `DocumentScannerPlugin` (Google's ML Kit
/// Document Scanner). The plugin class lives in the app module, so it's loaded
/// by name instead of coming from a separate crate.
#[cfg(target_os = "android")]
mod scanner {
  use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Manager, Runtime,
  };

  pub struct Scanner<R: Runtime>(pub PluginHandle<R>);

  pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("document-scanner")
      .setup(|app, api| {
        let handle = api.register_android_plugin("com.cyberhat.fluva", "DocumentScannerPlugin")?;
        app.manage(Scanner(handle));
        Ok(())
      })
      .build()
  }
}

#[cfg(target_os = "android")]
#[derive(serde::Deserialize)]
struct ScanResult {
  cancelled: Option<bool>,
  path: Option<String>,
}

/// Opens the Android document scanner and returns the scanned PDF's bytes,
/// raw (not JSON), like `take_opened_file`. Zero bytes means the user closed
/// the scanner without scanning. Errors are strings starting with a code:
/// `UNAVAILABLE` (no or outdated Google Play services), `DOWNLOAD_FAILED` (the
/// scanner couldn't be downloaded on first use), `TOO_LARGE` (over the file
/// limit), `FAILED` (anything else) and `UNSUPPORTED` (not the Android app).
#[tauri::command]
async fn scan_document(app: tauri::AppHandle) -> Result<Response, String> {
  #[cfg(not(target_os = "android"))]
  {
    let _ = app;
    Err("UNSUPPORTED: the document scanner exists only in the Android app".into())
  }
  #[cfg(target_os = "android")]
  {
    use tauri::{plugin::mobile::PluginInvokeError, Manager};

    let scanner = app.state::<scanner::Scanner<tauri::Wry>>();
    let result: ScanResult = scanner
      .0
      .run_mobile_plugin_async("scan", ())
      .await
      .map_err(|err| match err {
        PluginInvokeError::InvokeRejected(e) => {
          format!("{}: {}", e.code.unwrap_or_else(|| "FAILED".into()), e.message.unwrap_or_default())
        }
        other => format!("FAILED: {other}"),
      })?;
    if result.cancelled.unwrap_or(false) {
      return Ok(Response::new(Vec::new()));
    }
    let path = std::path::PathBuf::from(result.path.ok_or("FAILED: the scanner returned no file")?);
    // The page can't choose this path, but only read what the plugin writes.
    let in_scans_folder = path.parent().and_then(|p| p.file_name()).map(|n| n == "fluva-scans").unwrap_or(false);
    let is_pdf = path.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("pdf")).unwrap_or(false);
    if !in_scans_folder || !is_pdf {
      return Err("FAILED: the scanner returned an unexpected file".into());
    }
    let size = std::fs::metadata(&path).map_err(|e| format!("FAILED: {e}"))?.len();
    if size > MAX_FILE_BYTES {
      let _ = std::fs::remove_file(&path);
      return Err(format!("TOO_LARGE: the scan is {} MB, the limit is {} MB", size / 1024 / 1024, MAX_FILE_BYTES / 1024 / 1024));
    }
    let bytes = std::fs::read(&path).map_err(|e| format!("FAILED: {e}"));
    let _ = std::fs::remove_file(&path);
    Ok(Response::new(bytes?))
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default();
  #[cfg(target_os = "android")]
  let builder = builder.plugin(scanner::init());
  builder
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_opener::init())
    .manage(OpenedFiles(Mutex::new(files_from_args())))
    .invoke_handler(tauri::generate_handler![opened_file_names, take_opened_file, scan_document])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
