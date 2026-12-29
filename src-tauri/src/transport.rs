use std::{
    collections::HashMap, io::{Read, Write}, path::Path,
    process::{Child, Command, Stdio}, sync::{Arc, Mutex},
};
use tauri::{State, Url};
use tempfile::NamedTempFile;

const LIMIT: usize = 16 * 1024 * 1024;
type Result<T> = std::result::Result<T, String>;
type Process = Arc<Mutex<Child>>;

#[derive(Default, Clone)]
pub struct Requests(Arc<Mutex<HashMap<String, Option<Process>>>>);

fn checked_url(raw: &str) -> Result<String> {
    let url = Url::parse(raw).map_err(|_| "模型地址无效")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || (url.scheme() == "http" && local))
        || !url.has_host() || !url.username().is_empty() || url.password().is_some()
        || url.query().is_some() || url.fragment().is_some()
        || !url.path().ends_with("/chat/completions") || url.as_str().contains(['"', '\\']) {
        return Err("仅允许 HTTPS 或本机 HTTP 的聊天接口".into());
    }
    Ok(url.to_string())
}

// curl reads this configuration solely from an anonymous stdin pipe. Never put
// the token or the diagram in process arguments, temporary files or errors.
fn quoted(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"")
}
fn config(url: &str, key: &str, payload: &str) -> Result<String> {
    let url = checked_url(url)?;
    if key.len() > 8192 || !key.bytes().all(|c| c.is_ascii_graphic()) {
        return Err("密钥格式不正确".into());
    }
    if payload.len() > LIMIT || payload.chars().any(char::is_control) || !payload.starts_with('{') {
        return Err("请求格式或长度不正确".into());
    }
    let mut cfg = format!("url = \"{}\"\n", url);
    if !key.is_empty() {
        cfg.push_str(&format!("header = \"Authorization: Bearer {}\"\n", quoted(key)));
    }
    cfg.push_str(&format!("data-raw = \"{}\"\n", quoted(payload)));
    Ok(cfg)
}

fn curl() -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new(Path::new(&std::env::var_os("SystemRoot").unwrap_or_default()).join("System32/curl.exe"));
        cmd.creation_flags(0x08000000);
        cmd
    }
    #[cfg(not(windows))]
    { Command::new("/usr/bin/curl") }
}

fn response(bytes: Vec<u8>) -> Result<String> {
    let mut text = String::from_utf8(bytes).map_err(|_| "模型返回的内容不是 UTF-8")?;
    let (json, status) = text.rsplit_once('\n').ok_or("模型响应无效")?;
    let code = status.parse::<u16>().map_err(|_| "响应状态无效")?;
    if !(200..300).contains(&code) { return Err(format!("模型服务返回 HTTP {code}")); }
    let len = json.len();
    if len > LIMIT { return Err("模型回复过大".into()); }
    text.truncate(len);
    Ok(text)
}

impl Requests {
    fn reserve(&self, id: &str) -> Result<()> {
        let mut running = self.0.lock().map_err(|_| "请求队列不可用")?;
        if running.len() >= 16 || running.contains_key(id) { return Err("模型请求繁忙".into()); }
        running.insert(id.to_owned(), None);
        Ok(())
    }
    fn send(&self, id: &str, cfg: String) -> Result<String> {
        let mut running = self.0.lock().map_err(|_| "请求队列不可用")?;
        if !running.contains_key(id) { return Err("请求已取消".into()); }
        // Disable user curlrc, URL globbing, redirects and implicit proxying of loopback traffic.
        let mut child = curl().args(["-q", "--silent", "--globoff", "--proto", "=https,http",
            "--max-redirs", "0", "--noproxy", "localhost,127.0.0.1,::1", "--connect-timeout", "15",
            "--max-time", "120", "--max-filesize", "16777216", "--header", "Content-Type: application/json",
            "--write-out", "\n%{http_code}", "--config", "-"])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().map_err(|_| "无法启动系统 HTTPS 客户端 curl")?;
        let mut stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let handle = Arc::new(Mutex::new(child));
        running.insert(id.to_owned(), Some(handle.clone()));
        drop(running);
        let write = stdin.write_all(cfg.as_bytes());
        drop(stdin);
        drop(cfg);
        let mut bytes = Vec::new();
        let read = stdout.take(LIMIT as u64 + 5).read_to_end(&mut bytes);
        let mut child = handle.lock().map_err(|_| "请求已结束")?;
        if write.is_err() || read.is_err() || bytes.len() > LIMIT + 4 { let _ = child.kill(); }
        let status = child.wait().map_err(|_| "请求失败")?;
        match status.code() {
            Some(0) => response(bytes),
            Some(28) => Err("模型请求超时".into()),
            Some(63) => Err("模型回复过大".into()),
            _ => Err("模型请求失败，请检查地址和网络连接".into()),
        }
    }
}

#[tauri::command]
pub async fn chat_request(state: State<'_, Requests>, id: String, url: String, key: String, payload: String) -> Result<String> {
    let requests = state.inner().clone();
    let cfg = config(&url, &key, &payload)?;
    requests.reserve(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let result = requests.send(&id, cfg);
        if let Ok(mut pending) = requests.0.lock() { pending.remove(&id); }
        result
    }).await.map_err(|_| "请求执行失败")?
}

#[tauri::command]
pub fn cancel_chat(state: State<'_, Requests>, id: String) {
    if let Ok(mut requests) = state.0.lock() {
        if let Some(Some(child)) = requests.remove(&id) {
            if let Ok(mut process) = child.lock() { let _ = process.kill(); }
        }
    }
}

fn extension(path: &Path) -> Result<String> {
    if !path.is_absolute() && path.components().count() != 1 { return Err("文件名无效".into()); }
    let name = path.file_name().and_then(|s| s.to_str()).ok_or("文件名无效")?;
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
    if !crate::project::valid_component(name) || !matches!(ext.as_str(), "mmd" | "mermaid" | "svg" | "png" | "md") {
        return Err("不支持的导出文件类型".into());
    }
    Ok(ext)
}

#[tauri::command]
pub async fn save_export(filename: String, bytes: Vec<u8>) -> Result<bool> {
    if !crate::project::valid_component(&filename) { return Err("文件名无效".into()); }
    let ext = extension(Path::new(&filename))?;
    let Some(file) = rfd::AsyncFileDialog::new().set_title("导出图表").set_file_name(filename)
        .add_filter("图表文件", &[ext.as_str()]).save_file().await else { return Ok(false) };
    let path = file.path().to_owned();
    if extension(&path)? != ext { return Err("请选择与导出格式一致的后缀".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let mut tmp = NamedTempFile::new_in(path.parent().ok_or("目录无效")?).map_err(|_| "无法创建导出文件")?;
        tmp.write_all(&bytes).and_then(|_| tmp.as_file().sync_all()).map_err(|_| "导出写入失败")?;
        tmp.persist(path).map_err(|_| "无法保存文件，请检查访问权限")?;
        Ok(true)
    }).await.map_err(|_| "导出失败")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn model_url_policy() {
        for host in ["https://model.example", "http://127.0.0.1:8000", "http://[::1]", "http://localhost"] {
            assert!(checked_url(&format!("{host}/v1/chat/completions")).is_ok());
        }
        for host in ["http://example.org", "https://key@example.org", "file:///tmp", "http://localhost.example"] {
            assert!(checked_url(&format!("{host}/v1/chat/completions")).is_err());
        }
    }
    #[test]
    fn transport_guardrails() {
        let url = "https://example.org/v1/chat/completions";
        assert!(config(url, "a\nb", "{}").is_err());
        assert!(config(url, "", "{\n}").is_err());
        assert_eq!(config(url, "secret", r#"{"x":"测试"}"#).unwrap().lines().count(), 3);
        assert_eq!(response(b"{}\n200".to_vec()).unwrap(), "{}");
        assert_eq!(response(b"private\n302".to_vec()).unwrap_err(), "模型服务返回 HTTP 302");
    }
    #[test]
    fn cancel_queued_request() {
        let requests = Requests::default();
        requests.reserve("one").unwrap();
        assert!(requests.reserve("one").is_err());
        requests.0.lock().unwrap().remove("one");
        assert_eq!(requests.send("one", String::new()).unwrap_err(), "请求已取消");
    }
    #[test]
    fn restrict_exports() {
        assert_eq!(extension(Path::new("手册.md")).unwrap(), "md");
        for name in ["foo.exe", "foo.png.bat", "CON.svg", "foo", "a:m.md"] { assert!(extension(Path::new(name)).is_err()); }
        assert_eq!(extension(Path::new("图表.PNG")).unwrap(), "png");
    }
}
