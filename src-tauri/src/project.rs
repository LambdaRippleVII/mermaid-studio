use serde::Serialize;
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{atomic::{AtomicU32, Ordering}, Mutex},
};
use tempfile::NamedTempFile;

type Result<T> = std::result::Result<T, String>;
static NEXT: AtomicU32 = AtomicU32::new(1);

#[derive(Serialize)]
pub struct Project {
    pub id: u32,
    name: String,
    paths: Vec<String>,
}

#[derive(Default)]
pub struct Workspace(Mutex<Option<(u32, PathBuf)>>);

fn err(e: std::io::Error) -> String { e.to_string() }

fn diagram(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".mmd") || lower.ends_with(".mermaid")
}

pub(crate) fn valid_component(s: &str) -> bool {
    let stem = s.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    !s.is_empty() && !s.ends_with(['.', ' '])
        && !s.contains(['\\', ':', '/', '*', '?', '<', '>', '|', '"'])
        && !s.chars().any(char::is_control)
        && !matches!(stem.as_str(), "CON" | "NUL" | "PRN" | "AUX" | "CONIN$" | "CONOUT$")
        && !["COM", "LPT"].iter().any(|prefix| stem.strip_prefix(prefix).is_some_and(|n| {
            n.chars().count() == 1 && "0123456789¹²³".contains(n)
        }))
}

fn indirect(m: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        m.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    { m.is_symlink() }
}

fn resolve(root: &Path, path: &str, create: bool) -> Result<PathBuf> {
    if !diagram(path) || !path.split('/').all(valid_component) {
        return Err("仅允许项目内的 Mermaid 相对路径".into());
    }
    let mut full = root.to_owned();
    let mut parts = path.split('/').peekable();
    while let Some(part) = parts.next() {
        full.push(part);
        let last = parts.peek().is_none();
        if create && last { break; }
        let meta = full.symlink_metadata().map_err(err)?;
        if indirect(&meta) || (last && !meta.is_file()) || (!last && !meta.is_dir()) {
            return Err("不允许访问链接或特殊文件".into());
        }
    }
    let existing = if create { full.parent().unwrap() } else { &full };
    if !existing.canonicalize().map_err(err)?.starts_with(root) {
        return Err("路径超出当前项目".into());
    }
    Ok(full)
}

pub fn scan(root: PathBuf) -> Result<(PathBuf, Project)> {
    let root = root.canonicalize().map_err(err)?;
    let name = root.file_name().unwrap_or(root.as_os_str()).to_string_lossy().into_owned();
    let mut pending = vec![(root.clone(), String::new())];
    let mut paths = vec![];
    while let Some((dir, prefix)) = pending.pop() {
        for entry in fs::read_dir(dir).map_err(err)? {
            let entry = entry.map_err(err)?;
            let Ok(name) = entry.file_name().into_string() else { continue };
            if !valid_component(&name) || matches!(name.as_str(), ".git" | "node_modules" | "target") { continue; }
            let meta = entry.path().symlink_metadata().map_err(err)?;
            if indirect(&meta) { continue; }
            if meta.is_dir() {
                pending.push((entry.path(), format!("{prefix}{name}/")));
            } else if meta.is_file() && diagram(&name) {
                paths.push(format!("{prefix}{name}"));
            }
        }
    }
    paths.sort();
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    Ok((root, Project { id, name, paths }))
}

fn read_utf8(file: &File) -> Result<String> {
    let mut text = String::new();
    file.take(16 * 1024 * 1024 + 1).read_to_string(&mut text).map_err(err)?;
    if text.len() > 16 * 1024 * 1024 { return Err("文件大于 16 MiB".into()); }
    Ok(text)
}

impl Workspace {
    pub fn stage(&self, root: PathBuf, id: u32) -> Result<()> {
        *self.0.lock().map_err(|_| "工作区不可用")? = Some((id, root));
        Ok(())
    }

    fn with_root<T>(&self, id: u32, f: impl FnOnce(&Path) -> Result<T>) -> Result<T> {
        let state = self.0.lock().map_err(|_| "工作区不可用")?;
        let (_, root) = state.as_ref().filter(|(n, _)| *n == id).ok_or("项目已切换，请重新打开")?;
        f(root)
    }

    pub fn read(&self, id: u32, path: &str) -> Result<String> {
        self.with_root(id, |root| read_utf8(&File::open(resolve(root, path, false)?).map_err(err)?))
    }

    pub fn save(&self, id: u32, path: &str, text: &str, original: Option<&str>) -> Result<()> {
        if text.len() > 16 * 1024 * 1024 { return Err("文件大于 16 MiB".into()); }
        self.with_root(id, |root| {
            let full = resolve(root, path, original.is_none())?;
            let mut tmp = NamedTempFile::new_in(full.parent().unwrap()).map_err(err)?;
            tmp.write_all(text.as_bytes()).map_err(err)?;
            tmp.as_file().sync_all().map_err(err)?;
            if let Some(expected) = original {
                let mut options = OpenOptions::new();
                options.read(true);
                #[cfg(windows)]
                {
                    use std::os::windows::fs::OpenOptionsExt;
                    options.share_mode(1 | 4); // 允许读取和原子替换，不与写入者共存
                }
                let current = options.open(resolve(root, path, false)?).map_err(err)?;
                if read_utf8(&current)? != expected {
                    return Err("磁盘内容已变化，未覆盖原文件。请重新加载或另存。".into());
                }
                let handle = same_file::Handle::from_file(current.try_clone().map_err(err)?).map_err(err)?;
                if handle != same_file::Handle::from_path(&full).map_err(err)? {
                    return Err("文件已被替换，请重新加载".into());
                }
                drop(handle);
                drop(current);
                tmp.persist(full).map_err(|e| err(e.error))?;
            } else {
                resolve(root, path, true)?;
                tmp.persist_noclobber(full).map_err(|e| err(e.error))?;
            }
            Ok(())
        })
    }
}

#[derive(Serialize)]
pub struct SingleFile { pub id: String, pub name: String, pub text: String }

#[derive(Default,Clone)]
pub struct SingleFiles(std::sync::Arc<Mutex<std::collections::HashMap<String, PathBuf>>>);

impl SingleFiles {
    fn open(&self, path: PathBuf) -> Result<SingleFile> {
        let name = path.file_name().and_then(|n| n.to_str()).ok_or("无效文件名")?.to_owned();
        let root = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new(".")).canonicalize().map_err(err)?;
        let full = resolve(&root, &name, false)?;
        let text = read_utf8(&File::open(&full).map_err(err)?)?;
        let mut sessions = self.0.lock().map_err(|_| "文件会话不可用")?;
        let id = sessions.iter().find(|(_,p)| **p == full).map(|(id,_)| id.clone())
            .unwrap_or_else(|| format!("single-{}",NEXT.fetch_add(1,Ordering::Relaxed)));
        sessions.insert(id.clone(), full);
        Ok(SingleFile { id, name, text })
    }
}

pub async fn choose_file(files: tauri::State<'_, SingleFiles>) -> Result<Option<SingleFile>> {
    let Some(file) = rfd::AsyncFileDialog::new().set_title("打开 Mermaid 文件")
        .add_filter("Mermaid 图表", &["mmd", "mermaid"]).pick_file().await else { return Ok(None); };
    let path = file.path().to_owned();
    let files = files.inner().clone();
    tauri::async_runtime::spawn_blocking(move || files.open(path)).await.map_err(|e| e.to_string())?.map(Some)
}

pub fn startup_file(files: tauri::State<'_, SingleFiles>) -> Result<Option<SingleFile>> {
    let Some(path) = std::env::args_os().skip(1).map(PathBuf::from)
        .find(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(diagram)) else { return Ok(None) };
    files.open(path).map(Some)
}

pub fn save_single(files: &SingleFiles, id: &str, text: &str, original: &str) -> Result<()> {
    let sessions = files.0.lock().map_err(|_| "文件会话不可用")?;
    let path = sessions.get(id).ok_or("文件会话已失效")?;
    // Use an isolated workspace to share validation and conflict protection without switching projects.
    let local = Workspace::default();
    local.stage(path.parent().ok_or("目录无效")?.to_owned(), 1)?;
    local.save(1, path.file_name().and_then(|n| n.to_str()).ok_or("无效文件名")?, text, Some(original))
}

#[test]
fn independent_single_files() {
    let dir = tempfile::tempdir().unwrap();
    let state = SingleFiles::default();
    let path = dir.path().join("订单 图.mmd");
    fs::write(&path, "A").unwrap();
    let file = state.open(path.clone()).unwrap();
    assert_eq!(file.text,"A");
    assert_eq!(state.open(path.clone()).unwrap().id,file.id);
    save_single(&state,&file.id,"B","A").unwrap();
    assert!(save_single(&state,&file.id,"C","A").is_err());
    assert_eq!(fs::read_to_string(path).unwrap(),"B");
    assert!(save_single(&state,"unknown","X","B").is_err());
    assert!(state.open(dir.path().join("foo.txt")).is_err());
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn scan_and_guard_revisions() {
        let dir = tempdir().unwrap();
        fs::create_dir(dir.path().join("目录")).unwrap();
        fs::write(dir.path().join("目录/test.MMD"), "old\r\n").unwrap();
        fs::write(dir.path().join("隐藏.txt"), "ignored").unwrap();
        let (root, project) = scan(dir.path().to_owned()).unwrap();
        assert_eq!(project.paths, ["目录/test.MMD"]);
        let state = Workspace::default();
        let id = project.id;
        state.stage(root, id).unwrap();
        let path = &project.paths[0];
        assert_eq!(state.read(id, path).unwrap(), "old\r\n");
        assert!(state.save(id, path, "bad", None).is_err());
        state.save(id, path, "new", Some("old\r\n")).unwrap();
        fs::write(dir.path().join(path), "external").unwrap();
        assert!(state.save(id, path, "bad", Some("new")).is_err());
        assert_eq!(state.read(id, path).unwrap(), "external");
        state.save(id, "新文件.mermaid", "ok", None).unwrap();
        assert_eq!(state.read(id, "新文件.mermaid").unwrap(), "ok");
    }

    #[test]
    fn reject_outside_and_stale_sessions() {
        let dir = tempdir().unwrap();
        let state = Workspace::default();
        state.stage(dir.path().canonicalize().unwrap(), 5).unwrap();
        for path in ["../x.mmd", "x/../z.mmd", "C:/file.mmd", "/file.mmd", "a.mmd:ads.mmd", "..\\test.mmd", "CON.mmd", "test.txt"] {
            assert!(state.save(5, path, "bad", None).is_err(), "{path}");
        }
        assert!(state.save(4, "x.mmd", "bad", None).is_err());
        assert!(scan(dir.path().join("missing")).is_err());
        state.save(5, "x.mmd", "ok", None).unwrap();
    }
}
