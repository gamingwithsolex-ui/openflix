use std::env;
use std::fs;
use std::path::PathBuf;

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let version_file = manifest_dir.join("../../app-version.properties");
    println!("cargo:rerun-if-changed={}", version_file.display());

    let content = fs::read_to_string(&version_file)
        .unwrap_or_else(|e| panic!("Failed to read {}: {e}", version_file.display()));

    let mut version_name: Option<String> = None;
    let mut version_code: Option<u32> = None;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            match k.trim() {
                "versionName" => version_name = Some(v.trim().to_string()),
                "versionCode" => {
                    version_code = Some(
                        v.trim()
                            .parse::<u32>()
                            .expect("versionCode must be a positive integer"),
                    );
                }
                _ => {}
            }
        }
    }

    let name = version_name
        .filter(|s| !s.is_empty())
        .expect("versionName missing in app-version.properties");
    let code = version_code
        .filter(|c| *c > 0)
        .expect("positive versionCode missing in app-version.properties");

    let ua = format!("CinovaApp/{name} (Android; Native Rust)");
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let generated = format!(
        "pub const APP_VERSION_NAME: &str = {name:?};\n\
         pub const APP_VERSION_CODE: u32 = {code};\n\
         pub const APP_USER_AGENT: &str = {ua:?};\n"
    );
    fs::write(out_dir.join("version_consts.rs"), generated)
        .expect("Failed to write generated version_consts.rs");
}
