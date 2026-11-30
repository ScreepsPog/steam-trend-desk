fn main() {
    // The page's bridge (window.desk) calls these; capabilities/remote.json allows them from the local server.
    let commands = &[
        "desk_info",
        "desk_loading_state",
        "desk_get_update",
        "desk_check_update",
        "desk_apply_update",
        "desk_theme",
        "desk_window",
        "desk_open_external",
        "desk_retry_update",
        "desk_open_logs",
        "desk_selftest",
    ];
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(commands)))
        .expect("tauri build");
}
