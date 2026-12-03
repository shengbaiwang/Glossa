// Independent PDFKit workers never share an OCR job or a reading canvas.
#[cfg(target_os = "macos")]
mod mac {
    use sha2::{Digest, Sha256};
    use std::collections::{HashMap, VecDeque};
    use std::fs::{File, Metadata};
    use std::io::{Read, Seek};
    use std::os::unix::fs::MetadataExt;
    use std::path::{Path, PathBuf};
    use std::process::Stdio;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, LazyLock, Mutex};
    use tauri::{AppHandle, Manager};
    use tokio::sync::{oneshot, Semaphore};

    static SLOTS: Semaphore = Semaphore::const_new(2);
    type Request = (Arc<AtomicBool>, Option<oneshot::Sender<()>>);
    static REQUESTS: LazyLock<Mutex<HashMap<String, Request>>> = LazyLock::new(Default::default);

    // ctime detects in-place changes even if size and mtime were restored.
    #[derive(PartialEq, Eq, Clone)]
    struct Stamp(u64, u64, i64, i64, u64);
    fn stamp(m: Metadata) -> Stamp {
        Stamp(m.dev(), m.ino(), m.ctime(), m.ctime_nsec(), m.len())
    }
    type Certificate = (Stamp, String);
    static VERIFIED: Mutex<VecDeque<Certificate>> = Mutex::new(VecDeque::new());

    fn current(path: &Path) -> Result<Stamp, String> {
        path.metadata()
            .map(stamp)
            .map_err(|_| "pdf_source_changed".into())
    }

    fn prepare(
        app: &AppHandle,
        path: &Path,
        expected: &str,
        cancelled: &AtomicBool,
    ) -> Result<(File, Stamp, PathBuf), String> {
        let path = path.canonicalize().map_err(|_| "pdf_access_denied")?;
        if !app.asset_protocol_scope().is_allowed(&path) {
            return Err("pdf_access_denied".into());
        }
        let mut file = File::open(&path).map_err(|_| "pdf_access_denied")?;
        let meta = file.metadata().map_err(|_| "pdf_access_denied")?;
        if !meta.is_file() || meta.len() > 2 * 1024 * 1024 * 1024 {
            return Err("pdf_size_limit".into());
        }
        let initial = stamp(meta);
        let cert = (initial.clone(), expected.to_owned());
        if !VERIFIED.lock().unwrap().contains(&cert) {
            let mut hash = Sha256::new();
            let mut buf = vec![0; 256 * 1024];
            loop {
                if cancelled.load(Ordering::Relaxed) {
                    return Err("pdf_thumbnail_cancelled".into());
                }
                let n = file.read(&mut buf).map_err(|_| "pdf_source_changed")?;
                if n == 0 {
                    break;
                }
                hash.update(&buf[..n]);
            }
            if format!("sha256:{:x}", hash.finalize()) != expected || current(&path)? != initial {
                return Err("pdf_source_changed".into());
            }
            file.rewind().map_err(|_| "pdf_source_changed")?;
            let mut verified = VERIFIED.lock().unwrap();
            if verified.len() >= 32 {
                verified.pop_front();
            }
            verified.push_back(cert);
        }
        Ok((file, initial, crate::pdf_enhancement::helper(app)?))
    }

    pub fn cancel(id: &str) {
        if let Some((flag, sender)) = REQUESTS.lock().unwrap().get_mut(id) {
            flag.store(true, Ordering::Relaxed);
            if let Some(sender) = sender.take() {
                let _ = sender.send(());
            }
        }
    }

    pub async fn render(
        app: AppHandle,
        source: String,
        expected: String,
        index: usize,
        width: u32,
        id: String,
    ) -> Result<Vec<u8>, String> {
        if !(1..=1200).contains(&width)
            || id.len() != 36
            || expected.len() != 71
            || !expected.starts_with("sha256:")
        {
            return Err("invalid_pdf_thumbnail".into());
        }
        let flag = Arc::new(AtomicBool::new(false));
        let (tx, mut rx) = oneshot::channel();
        {
            let mut requests = REQUESTS.lock().unwrap();
            if requests.contains_key(&id) || requests.len() >= 32 {
                return Err("pdf_thumbnail_busy".into());
            }
            requests.insert(id.clone(), (flag.clone(), Some(tx)));
        }
        let run = async {
            let permit = SLOTS.acquire().await.map_err(|_| "pdf_thumbnail_busy")?;
            let path = PathBuf::from(source);
            let verify_path = path.clone();
            let ((file, initial, helper), _permit) =
                tauri::async_runtime::spawn_blocking(move || {
                    prepare(&app, &verify_path, &expected, &flag).map(|prepared| (prepared, permit))
                })
                .await
                .map_err(|_| "pdf_thumbnail_failed")??;
            let output = tokio::process::Command::new(helper)
                .args(["--thumbnail", &index.to_string(), &width.to_string()])
                .stdin(Stdio::from(file))
                .stderr(Stdio::null())
                .kill_on_drop(true)
                .output()
                .await
                .map_err(|_| "pdf_thumbnail_failed")?;
            if current(&path)? != initial {
                return Err("pdf_source_changed".into());
            }
            if !output.status.success() || !output.stdout.starts_with(&[0xff, 0xd8]) {
                return Err("pdf_thumbnail_failed".into());
            }
            Ok(output.stdout)
        };
        let result = tokio::select! { biased;
            _ = &mut rx => Err("pdf_thumbnail_cancelled".into()),
            value = run => value,
        };
        REQUESTS.lock().unwrap().remove(&id);
        result
    }
}

#[tauri::command]
pub fn pdf_cancel_thumbnail(request_id: String) {
    #[cfg(target_os = "macos")]
    mac::cancel(&request_id);
    #[cfg(not(target_os = "macos"))]
    let _ = request_id;
}

#[tauri::command]
pub async fn pdf_thumbnail(
    app: tauri::AppHandle,
    source: String,
    expected: String,
    index: usize,
    width: u32,
    request_id: String,
) -> Result<tauri::ipc::Response, String> {
    #[cfg(target_os = "macos")]
    return mac::render(app, source, expected, index, width, request_id)
        .await
        .map(tauri::ipc::Response::new);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, source, expected, index, width, request_id);
        Err("pdf_thumbnail_unsupported".into())
    }
}
