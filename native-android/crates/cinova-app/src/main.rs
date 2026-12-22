#[cfg(not(target_os = "android"))]
fn main() {
    let ui = cinova_native::MainWindow::new().expect("Failed to create MainWindow");
    let _ = cinova_native::run_app(ui);
}

#[cfg(target_os = "android")]
fn main() {}
