#!/bin/bash
# Builds the Windows desktop app from Linux (the cloud sessions this project is developed in) and puts it in
# desktop/bin, where git delivers it to the PC with the app's other files. Needs the MinGW cross-compiler
# (apt-get install gcc-mingw-w64-x86-64 g++-mingw-w64-x86-64) and the Rust target added below.
set -euo pipefail
cd "$(dirname "$0")"
rustup target add x86_64-pc-windows-gnu >/dev/null
cargo build --release --target x86_64-pc-windows-gnu
out=target/x86_64-pc-windows-gnu/release
cp "$out/steam-trend-desk.exe" "bin/Steam Trend Desk.exe"
# WebView2Loader.dll comes with Microsoft's WebView2 SDK (fetched by the webview2-com-sys crate) and must sit next to the exe.
cp "$out/WebView2Loader.dll" bin/
ls -la bin
