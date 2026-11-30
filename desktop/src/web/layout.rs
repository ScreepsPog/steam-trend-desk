//! The page frame the Rust pages share with the site's own (app/layout.tsx): fonts, the app's own style
//! sheets (read from the app folder, so updates restyle these pages too), the theme script that runs
//! before paint, the theme switch in the footer, and ui/desk.js, which adds the desktop title bar and
//! makes the charts and buttons work.

use maud::{html, Markup, PreEscaped, DOCTYPE};

/// Same as THEME_SCRIPT in app/layout.tsx.
const THEME_SCRIPT: &str = r#"try{var t=localStorage.getItem("std:theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}if(window.__TAURI_INTERNALS__){document.documentElement.dataset.desk="1";document.documentElement.dataset.shell="tauri"}"#;

/// Style sheets the Rust pages may load: name → file in the app folder.
pub fn css_file(name: &str) -> Option<&'static str> {
    Some(match name {
        "globals" => "app/globals.css",
        "trends" => "app/trends/trends.css",
        "launch" => "app/launch/launch.css",
        "weekly" => "app/weekly/weekly.css",
        "monthly" => "app/monthly/monthly.css",
        "idea" => "app/idea/idea.css",
        "ideas" => "app/ideas/ideas.css",
        "china" => "app/china/china.css",
        _ => return None,
    })
}

/// Barlow (latin, the weights app/layout.tsx asks for) plus the metric-matched fallback next/font adds.
pub const FONTS_CSS: &str = r#"@font-face{font-family:Barlow;font-style:normal;font-weight:400;font-display:swap;src:url(/desk/fonts/barlow-400.woff2)format("woff2");unicode-range:U+??,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:Barlow;font-style:normal;font-weight:500;font-display:swap;src:url(/desk/fonts/barlow-500.woff2)format("woff2");unicode-range:U+??,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:Barlow;font-style:normal;font-weight:600;font-display:swap;src:url(/desk/fonts/barlow-600.woff2)format("woff2");unicode-range:U+??,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:Barlow;font-style:normal;font-weight:700;font-display:swap;src:url(/desk/fonts/barlow-700.woff2)format("woff2");unicode-range:U+??,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:Barlow Fallback;src:local(Arial);ascent-override:103.43%;descent-override:20.69%;line-gap-override:0.0%;size-adjust:96.68%}
.font-barlow{--font-barlow:"Barlow", "Barlow Fallback"}
"#;

pub fn page(title: &str, css: &[&str], main: Markup) -> String {
    let doc = html! {
        (DOCTYPE)
        html lang="en" class="font-barlow" {
            head {
                meta charset="utf-8";
                meta name="viewport" content="width=device-width, initial-scale=1";
                link rel="stylesheet" href="/desk/fonts.css";
                link rel="stylesheet" href="/desk/css/globals.css";
                @for c in css {
                    link rel="stylesheet" href=(format!("/desk/css/{}.css", c));
                }
                meta name="theme-color" content="#e9eef3" media="(prefers-color-scheme: light)";
                meta name="theme-color" content="#1b2838" media="(prefers-color-scheme: dark)";
                title { (title) }
                link rel="icon" href="/desk/icon.png" type="image/png";
                script { (PreEscaped(THEME_SCRIPT)) }
            }
            body {
                (main)
                footer.site-foot {
                    span { "Theme" }
                    div.theme-switch role="group" aria-label="Color theme" {
                        button type="button" aria-pressed="true" data-theme-choice="system" title="Follow Windows' light/dark setting" { span aria-hidden="true" { "◐" } " Auto" }
                        button type="button" aria-pressed="false" data-theme-choice="light" title="Light theme" { span aria-hidden="true" { "☀" } " Light" }
                        button type="button" aria-pressed="false" data-theme-choice="dark" title="Dark theme" { span aria-hidden="true" { "☾" } " Dark" }
                    }
                }
                script src="/desk/desk.js" {}
            }
        }
    };
    doc.into_string()
}

/// A plain page for when one of the Rust pages can't be built (never the error's details: they go to the log).
pub fn error_page(title: &str) -> String {
    page(
        title,
        &[],
        html! {
            main {
                header.masthead { div.brand { span.brand-mark aria-hidden="true" { "▲" } div { h1 { "This page couldn't open" } p.muted { "Something went wrong while reading your saved reports. The details are in desktop.log in the logs folder." } } } a.nav-link href="/" { "← Back to the report" } }
            }
        },
    )
}
