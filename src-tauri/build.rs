fn main() {
    println!("cargo:rerun-if-changed=../ui");
    println!("cargo:rerun-if-env-changed=GAMEBOX_SOURCE_FINGERPRINT");
    let hash = std::env::var("GAMEBOX_SOURCE_FINGERPRINT").unwrap_or_else(|_| "untracked".into());
    println!("cargo:rustc-env=GAMEBOX_BUILD_STAMP=GameBoxSource/v1:{hash}");
    tauri_build::build();
}
