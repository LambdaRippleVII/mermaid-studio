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

fn checked_endpoint(raw: &str, models: bool) -> Result<String> {
    let url = Url::parse(raw).map_err(|_| "模型地址无效")?;
    if !url.has_host() || !matches!(url.scheme(), "http" | "https") || !url.username().is_empty() || url.password().is_some()
        || url.query().is_some() || url.fragment().is_some()
        || !(if models { url.path().ends_with("/models") } else { url.path().ends_with("/chat/completions") }) || url.as_str().contains(['"', '\\']) {
        return Err("模型接口地址无效或包含不允许的凭据/参数".into());
    }
    Ok(url.to_string())
}

// curl reads this configuration solely from an anonymous stdin pipe. Never put
// the token or the diagram in process arguments, temporary files or errors.
fn quoted(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"")
}
#[cfg(test)]
fn checked_url(raw: &str) -> Result<String> { checked_endpoint(raw, false) }
fn config(url: &str, key: &str, payload: &str) -> Result<String> { config_for(url, key, Some(payload)) }
fn config_for(url: &str, key: &str, payload: Option<&str>) -> Result<String> {
    let url = checked_endpoint(url, payload.is_none())?;
    if key.len() > 8192 || !key.bytes().all(|c| c.is_ascii_graphic()) {
        return Err("密钥格式不正确".into());
    }
    if let Some(payload) = payload {
        if payload.len() > LIMIT || payload.chars().any(char::is_control) || !serde_json::from_str::<serde_json::Value>(payload).map(|v| v.is_object()).unwrap_or(false) { return Err("请求格式或长度不正确".into()); }
    }
    let mut cfg = format!("url = \"{}\"\n", url);
    if !key.is_empty() {
        cfg.push_str(&format!("header = \"Authorization: Bearer {}\"\n", quoted(key)));
    }
    cfg.push_str(&format!("header = {:?}\n", "Accept: application/json, text/event-stream"));
    if let Some(payload) = payload {
        cfg.push_str(&format!("request = {:?}\nheader = {:?}\n", "POST", "Content-Type: application/json"));
        cfg.push_str(&format!("data-raw = \"{}\"\n", quoted(payload)));
    } else { cfg.push_str(&format!("request = {:?}\n", "GET")); }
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
    let text = String::from_utf8(bytes).map_err(|_| "模型返回的内容不是 UTF-8")?;
    let (json, status) = text.rsplit_once("\n__MERMAID_HTTP_STATUS__:").ok_or("模型响应缺少状态边界")?;
    let code = status.parse::<u16>().map_err(|_| "响应状态无效")?;
    if !(200..300).contains(&code) {
        let detail = serde_json::from_str::<serde_json::Value>(json).ok()
            .and_then(|value| value.get("error").and_then(|error| error.get("message")).and_then(|message| message.as_str()).map(str::trim).filter(|message| !message.is_empty()).map(str::to_owned));
        return Err(match detail { Some(message) => format!("模型服务 HTTP {code}：{message}"), None => format!("模型服务 HTTP {code}，请检查接口、权限和服务状态。") });
    }
    let body = json.to_owned();
    if body.len() > LIMIT { return Err("模型回复过大".into()); }
    if body.trim_start().starts_with("<") {
        let title = json.split("<title").nth(1).and_then(|s| s.split('>').nth(1)).and_then(|s| s.split("</title>").next()).map(str::trim).filter(|s| !s.is_empty()).unwrap_or("未提供标题");
        let title: String = title.chars().take(160).collect();
        return Err(format!("模型接口返回 HTML 页面：HTTP {code}；页面标题={title}。检查 API 路由、登录页、反向代理或 WAF 拦截。"));
    }
    Ok(body)
}

impl Requests {
    fn reserve(&self, id: &str) -> Result<()> {
        let mut running = self.0.lock().map_err(|_| "请求队列不可用")?;
        if running.len() >= 16 || running.contains_key(id) { return Err("模型请求繁忙".into()); }
        if id.is_empty() || id.len() > 128 { return Err("请求标识无效".into()); }
        running.insert(id.to_owned(), None);
        Ok(())
    }
    fn send(&self, id: &str, cfg: String) -> Result<String> {
        let mut running = self.0.lock().map_err(|_| "请求队列不可用")?;
        if !running.contains_key(id) { return Err("请求已取消".into()); }
        // Disable user curlrc, URL globbing, redirects and implicit proxying of loopback traffic.
        let mut child = curl().args(["-q", "--silent", "--globoff", "--proto", "=https,http",
            "--max-redirs", "0", "--noproxy", "localhost,127.0.0.1,::1", "--connect-timeout", "15",
            "--max-time", "120", "--max-filesize", "16777216",
            "--write-out", "\n__MERMAID_HTTP_STATUS__:%{http_code}", "--config", "-"])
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
        let read = stdout.take(LIMIT as u64 + 64).read_to_end(&mut bytes);
        let mut child = handle.lock().map_err(|_| "请求已结束")?;
        if write.is_err() || read.is_err() || bytes.len() > LIMIT + 63 { let _ = child.kill(); }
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
pub async fn models_request(state: State<'_, Requests>, id: String, url: String, key: String) -> Result<String> {
    let requests = state.inner().clone();
    let cfg = config_for(&url, &key, None)?;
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
        for host in ["https://key@example.org", "file:///tmp"] {
            assert!(checked_url(&format!("{host}/v1/chat/completions")).is_err());
        }
    }
    #[test]
    fn transport_guardrails() {
        let url = "https://example.org/v1/chat/completions";
        assert!(config(url, "a\nb", "{}").is_err());
        assert!(config(url, "", "not json").is_err());
        assert_eq!(config(url, "secret", r#"{"x":"测试"}"#).unwrap().lines().count(), 6);
        assert_eq!(response(b"{}\n__MERMAID_HTTP_STATUS__:200".to_vec()).unwrap(), "{}");
        assert_eq!(response(b"private\n__MERMAID_HTTP_STATUS__:302".to_vec()).unwrap_err(), "模型服务 HTTP 302，请检查接口、权限和服务状态。");
    }
    #[test]
    fn cancel_queued_request() {
        let requests = Requests::default();
        requests.reserve("one").unwrap();
        assert!(requests.reserve("one").is_err());
        requests.0.lock().unwrap().remove("one");
        assert_eq!(requests.send("one", String::new()).unwrap_err(), "请求已取消");
    }
    fn mock_http(body: Vec<u8>, expected_method: &'static str) -> (String, std::thread::JoinHandle<()>) {
        use std::net::TcpListener;
        use std::time::Duration;
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", server.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            let (mut socket, _) = server.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut request = Vec::new();
            let header_end = loop {
                let mut b = [0u8; 1024]; let n = socket.read(&mut b).unwrap(); assert!(n > 0); request.extend_from_slice(&b[..n]);
                if let Some(end) = request.windows(4).position(|w| w == b"\r\n\r\n") { break end+4; }
            };
            let headers = String::from_utf8(request[..header_end].to_vec()).unwrap();
            assert!(headers.starts_with(expected_method));
            assert!(headers.to_ascii_lowercase().contains("authorization: bearer mock-secret"));
            if expected_method == "POST" {
                assert!(headers.to_ascii_lowercase().contains("content-type: application/json"));
                let count: usize = headers.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v|v.trim().parse().unwrap())).unwrap();
                while request.len()-header_end < count { let mut b=[0u8;1024]; let n=socket.read(&mut b).unwrap(); assert!(n>0); request.extend_from_slice(&b[..n]); }
                let parsed:serde_json::Value = serde_json::from_slice(&request[header_end..header_end+count]).unwrap();
                assert_eq!(parsed["messages"][0]["content"], "你好，模型
请回复");
                assert_eq!(parsed["stream"], false);
            }
            let response=format!("HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len());
            socket.write_all(response.as_bytes()).unwrap(); socket.write_all(&body).unwrap();
        });
        (base,handle)
    }
    #[test]
    fn actual_curl_posts_utf8_and_preserves_json_body() {
        let expected = concat!("\u{feff}", r#"{"choices":[{"message":{"content":"正常中文响应"}}]}"#, "\n");
        let (base,server)=mock_http(expected.as_bytes().to_vec(),"POST");
        let payload=serde_json::json!({"model":"test","stream":false,"messages":[{"role":"user","content":"你好，模型
请回复"}]}).to_string();
        let requests=Requests::default(); requests.reserve("utf8").unwrap();
        let cfg=config(&format!("{base}/v1/chat/completions"),"mock-secret",&payload).unwrap();
        assert_eq!(requests.send("utf8",cfg).unwrap(),expected); server.join().unwrap();
    }
    #[test]
    fn actual_curl_get_models_without_post_body() {
        let expected=r#"{"data":[{"id":"中文模型"}]}"#;
        let (base,server)=mock_http(expected.as_bytes().to_vec(),"GET");
        let requests=Requests::default(); requests.reserve("models").unwrap();
        assert!(config_for(&format!("{base}/arbitrary"),"",None).is_err());
        let cfg=config_for(&format!("{base}/v1/models"),"mock-secret",None).unwrap();
        assert_eq!(requests.send("models",cfg).unwrap(),expected);server.join().unwrap();
    }
    #[test]
    fn actual_curl_preserves_sse_body() {
        let expected = concat!("data: ", r#"{"choices":[{"delta":{"content":"中文"}}]}"#, "\n\ndata: [DONE]\n\n");
        let (base,server)=mock_http(expected.as_bytes().to_vec(),"GET");
        let requests=Requests::default();requests.reserve("sse").unwrap();
        let cfg=config_for(&format!("{base}/v1/models"),"mock-secret",None).unwrap();
        assert_eq!(requests.send("sse",cfg).unwrap(),expected);server.join().unwrap();
    }
    #[test]
    fn response_boundary_and_http_errors_do_not_leak_body() {
        assert_eq!(response(b"private\n200".to_vec()).unwrap_err(),"模型响应缺少状态边界");
        assert!(response(b"private-secret\n__MERMAID_HTTP_STATUS__:503".to_vec()).unwrap_err().contains("HTTP 503"));
        assert!(!response(b"private-secret\n__MERMAID_HTTP_STATUS__:503".to_vec()).unwrap_err().contains("private"));
        assert!(checked_endpoint("https://model.example/v1/models",true).is_ok());
        assert!(checked_endpoint("https://model.example/v1/chat/completions",true).is_err());
        assert!(checked_endpoint("http://evil.example/v1/models",true).is_ok());
    }
    #[test]
    fn restrict_exports() {
        assert_eq!(extension(Path::new("手册.md")).unwrap(), "md");
        for name in ["foo.exe", "foo.png.bat", "CON.svg", "foo", "a:m.md"] { assert!(extension(Path::new(name)).is_err()); }
        assert_eq!(extension(Path::new("图表.PNG")).unwrap(), "png");
    }
}