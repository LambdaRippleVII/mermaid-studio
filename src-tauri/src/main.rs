#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod project;
mod integration;
mod transport;
use project::{Project, SingleFile, SingleFiles, Workspace};
use tauri::State;

#[tauri::command]
async fn choose_project(state: State<'_, Workspace>) -> Result<Option<Project>, String> {
    let Some(folder) = rfd::AsyncFileDialog::new().set_title("打开 Mermaid 项目").pick_folder().await else {
        return Ok(None);
    };
    let root = folder.path().to_owned();
    let (root, project) = tauri::async_runtime::spawn_blocking(move || project::scan(root))
        .await.map_err(|e| e.to_string())??;
    state.stage(root, project.id)?;
    Ok(Some(project))
}

#[tauri::command]
fn read_diagram(state: State<'_, Workspace>, id: u32, path: String) -> Result<String, String> {
    state.read(id, &path)
}

#[tauri::command]
fn save_diagram(state: State<'_, Workspace>, id: u32, path: String, text: String, original: Option<String>) -> Result<(), String> {
    state.save(id, &path, &text, original.as_deref())
}

#[tauri::command]
async fn choose_file(files: State<'_, SingleFiles>) -> Result<Option<SingleFile>, String> { project::choose_file(files).await }
#[tauri::command]
fn startup_file(files: State<'_, SingleFiles>) -> Result<Option<SingleFile>, String> { project::startup_file(files) }
#[tauri::command]
fn save_single(files: State<'_, SingleFiles>, id: String, text: String, original: String) -> Result<(), String> { project::save_single(&files, &id, &text, &original) }
#[tauri::command]
fn windows_integration(action: String) -> Result<String, String> { integration::windows_integration(&action) }

fn main() {
    tauri::Builder::default()
        .manage(Workspace::default())
        .manage(SingleFiles::default())
        .manage(transport::Requests::default())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![choose_project, read_diagram, save_diagram, choose_file, startup_file, save_single, windows_integration,
            transport::chat_request, transport::models_request, transport::cancel_chat, transport::save_export])
        .run(tauri::generate_context!())
        .expect("Mermaid Studio 无法启动");
}
