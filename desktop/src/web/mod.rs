//! The app's own web server, the address the window shows (http://localhost:3777). Pages already moved
//! to Rust are drawn here (Trends and Monthly so far); everything else is passed through to the Next.js
//! server, which now listens privately on 127.0.0.1:3778. As more pages move here, Node.js is needed for
//! less, until only research runs use it.

pub mod art;
pub mod china_data;
pub mod china_page;
pub mod dates;
pub mod history;
pub mod idea_page;
pub mod ideas_page;
pub mod launch_page;
pub mod layout;
pub mod live;
pub mod measured;
pub mod monthly_page;
pub mod parts;
pub mod period;
pub mod report_parts;
pub mod report_page;
pub mod reports;
pub mod schedule;
pub mod text;
pub mod trends_page;
pub mod weekly_page;

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

use crate::server::BACKEND;
use crate::util;

pub const FRONT_PORT: u16 = 3777;

const DESK_JS: &str = include_str!("../../ui/desk.js");
const FONTS: [(&str, &[u8]); 4] = [
    ("barlow-400.woff2", include_bytes!("../../ui/fonts/barlow-400.woff2")),
    ("barlow-500.woff2", include_bytes!("../../ui/fonts/barlow-500.woff2")),
    ("barlow-600.woff2", include_bytes!("../../ui/fonts/barlow-600.woff2")),
    ("barlow-700.woff2", include_bytes!("../../ui/fonts/barlow-700.woff2")),
];

struct Front {
    root: PathBuf,
    store: reports::Store,
    proxy: ureq::Agent,
}

/// Starts the server on 127.0.0.1:3777 (and [::1]:3777 when the PC has IPv6, so "localhost" answers either
/// way). Err when the port is taken.
pub fn start(root: &Path) -> Result<(), String> {
    let v4 = Server::http(("127.0.0.1", FRONT_PORT)).map_err(|e| e.to_string())?;
    let front = Arc::new(Front {
        root: root.to_path_buf(),
        store: reports::Store::new(root),
        proxy: ureq::AgentBuilder::new().redirects(0).timeout_connect(Duration::from_secs(5)).build(),
    });
    let mut servers = vec![v4];
    if let Ok(v6) = Server::http(("::1", FRONT_PORT)) {
        servers.push(v6);
    }
    for server in servers {
        let front = front.clone();
        std::thread::spawn(move || {
            for req in server.incoming_requests() {
                let front = front.clone();
                std::thread::spawn(move || handle(&front, req));
            }
        });
    }
    util::log(root, &format!("App pages on http://localhost:{} (Next.js behind it on {})", FRONT_PORT, BACKEND));
    Ok(())
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("header")
}

fn respond(req: Request, status: u16, content_type: &str, body: Vec<u8>, extra: &[(&str, &str)]) {
    let mut r = Response::from_data(body).with_status_code(StatusCode(status)).with_header(header("Content-Type", content_type));
    for (k, v) in extra {
        r.add_header(header(k, v));
    }
    let _ = req.respond(r);
}

fn handle(front: &Front, req: Request) {
    let started = std::time::Instant::now();
    let url = req.url().to_string();
    serve(front, req, &url);
    // A slow answer leaves a trace (the page would look stuck).
    if started.elapsed() > Duration::from_secs(5) {
        util::log(&front.root, &format!("Slow request: {} took {} ms", url.split('?').next().unwrap_or(""), started.elapsed().as_millis()));
    }
}

fn serve(front: &Front, req: Request, url: &str) {
    let (path, query) = url.split_once('?').unwrap_or((url, ""));
    let get = matches!(req.method(), Method::Get | Method::Head);
    let no_store = [("Cache-Control", "no-store")];
    match (get, path) {
        (true, "/") | (true, "/idea") | (true, "/idea/compare") | (true, "/launch") | (true, "/trends") | (true, "/monthly") | (true, "/weekly") | (true, "/ideas") | (true, "/china") => {
            // Next.js's own links ask for a page's data (RSC) or prefetch it; a reply that isn't Next.js data
            // makes the router load the page normally, from here.
            if req.headers().iter().any(|h| h.field.equiv("RSC")) {
                return respond(req, 200, "text/plain; charset=utf-8", vec![], &no_store);
            }
            let page = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                match path {
                    "/trends" => trends_page::render(&front.store, query),
                    "/weekly" => weekly_page::render(&front.store, query),
                    "/ideas" => ideas_page::render(&front.store, query),
                    "/china" => china_page::render(&front.store, query),
                    "/" => report_page::render(&front.store, query),
                    "/idea" => idea_page::render(&front.store, query),
                    "/launch" => launch_page::render(&front.store, query),
                    "/idea/compare" => idea_page::render_compare(&front.store, query),
                    _ => monthly_page::render(&front.store, query),
                }
            }));
            match page {
                Ok(html) => respond(req, 200, "text/html; charset=utf-8", html.into_bytes(), &no_store),
                Err(_) => {
                    util::log(&front.root, &format!("Couldn't draw {}", path));
                    respond(req, 500, "text/html; charset=utf-8", layout::error_page("Steam Trend Desk").into_bytes(), &no_store)
                }
            }
        }
        (true, "/api/trends/csv") => {
            let (name, body) = trends_page::csv(&front.store, query);
            let disposition = format!("attachment; filename=\"{}\"", name);
            respond(req, 200, "text/csv; charset=utf-8", body.into_bytes(), &[("Content-Disposition", &disposition), ("Cache-Control", "no-store")])
        }
        (true, "/desk/desk.js") => respond(req, 200, "text/javascript; charset=utf-8", DESK_JS.as_bytes().to_vec(), &no_store),
        (true, "/desk/fonts.css") => respond(req, 200, "text/css; charset=utf-8", layout::FONTS_CSS.as_bytes().to_vec(), &[]),
        (true, "/desk/icon.png") => match std::fs::read(front.root.join("app").join("icon.png")) {
            Ok(b) => respond(req, 200, "image/png", b, &[]),
            Err(_) => respond(req, 404, "text/plain", vec![], &[]),
        },
        (true, p) if p.starts_with("/desk/fonts/") => match FONTS.iter().find(|f| p.ends_with(f.0)) {
            Some(f) => respond(req, 200, "font/woff2", f.1.to_vec(), &[("Cache-Control", "max-age=31536000, immutable")]),
            None => respond(req, 404, "text/plain", vec![], &[]),
        },
        (true, p) if p.starts_with("/desk/css/") => {
            let name = p.trim_start_matches("/desk/css/").trim_end_matches(".css");
            // The app's own style sheets, read from the app folder (an update restyles these pages too).
            match layout::css_file(name).and_then(|f| std::fs::read(front.root.join(f)).ok()) {
                Some(b) => respond(req, 200, "text/css; charset=utf-8", b, &no_store),
                None => respond(req, 404, "text/plain", vec![], &[]),
            }
        }
        _ => proxy(front, req),
    }
}

/// Hop-by-hop headers stay on their own side of the proxy.
fn hop(name: &str) -> bool {
    matches!(name.to_ascii_lowercase().as_str(), "connection" | "keep-alive" | "transfer-encoding" | "upgrade" | "host" | "content-length" | "proxy-connection" | "te" | "trailer")
}

/// Passes a request through to the Next.js server unchanged (method, headers, body) and streams its answer back.
fn proxy(front: &Front, mut req: Request) {
    let target = format!("{}{}", BACKEND, req.url());
    let mut out = front.proxy.request(req.method().as_str(), &target);
    for h in req.headers() {
        let name = h.field.as_str().as_str();
        if !hop(name) {
            out = out.set(name, h.value.as_str());
        }
    }
    let has_body = req.body_length().map(|n| n > 0).unwrap_or(false) || req.headers().iter().any(|h| h.field.equiv("Transfer-Encoding"));
    let result = if has_body {
        let mut body = vec![];
        let _ = req.as_reader().read_to_end(&mut body);
        out.send_bytes(&body)
    } else {
        out.call()
    };
    let resp = match result {
        Ok(r) => r,
        Err(ureq::Error::Status(_, r)) => r,
        Err(e) => {
            let _ = e;
            return respond(req, 502, "text/plain; charset=utf-8", "The app's server isn't answering yet. Try again in a moment.".as_bytes().to_vec(), &[]);
        }
    };
    let status = resp.status();
    let mut headers: Vec<Header> = vec![];
    for name in resp.headers_names() {
        if hop(&name) {
            continue;
        }
        for v in resp.all(&name) {
            // Redirects to the server behind the proxy point at the window's own address.
            let v = v.replace(BACKEND, &format!("http://localhost:{}", FRONT_PORT));
            if let Ok(h) = Header::from_bytes(name.as_bytes(), v.as_bytes()) {
                headers.push(h);
            }
        }
    }
    let length = resp.header("Content-Length").and_then(|v| v.parse::<usize>().ok());
    let response = Response::new(StatusCode(status), headers, resp.into_reader(), length, None);
    let _ = req.respond(response);
}
