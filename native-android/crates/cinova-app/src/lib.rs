#[cfg(target_os = "android")]
pub mod android_bridge;
pub mod app_controller;
pub mod image_loader;
pub mod platform;

slint::include_modules!();

use app_controller::{OverlayGuards, UiCommand, spawn_app_controller};
use cinova_core::MediaType;
use slint::ComponentHandle;
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};

pub fn dispatch_immediate_navigate_with(
    set_ui_tab: impl FnOnce(&str),
    tx: &UnboundedSender<UiCommand>,
    tab: &str,
) {
    set_ui_tab(tab);
    let _ = tx.send(UiCommand::Navigate(tab.to_string()));
}

pub fn dispatch_immediate_navigate(
    ui: &MainWindow,
    tx: &UnboundedSender<UiCommand>,
    tab: &str,
) {
    dispatch_immediate_navigate_with(|t| ui.set_active_tab(slint::SharedString::from(t)), tx, tab);
}

pub fn wire_and_run_ui(ui: MainWindow) -> Result<(), slint::PlatformError> {
    let (platform_tx, platform_rx) = unbounded_channel();
    platform::register_event_sender(platform_tx);

    let overlay_guards = OverlayGuards::default();
    let cmd_tx = spawn_app_controller(ui.as_weak(), platform_rx, overlay_guards.clone());

    macro_rules! bind {
        ($method:ident, $tx_name:ident => $closure:expr) => {{
            let $tx_name: UnboundedSender<UiCommand> = cmd_tx.clone();
            ui.$method($closure);
        }};
    }

    {
        let weak = ui.as_weak();
        let tx = cmd_tx.clone();
        ui.on_navigate(move |tab: slint::SharedString| {
            if let Some(u) = weak.upgrade() {
                dispatch_immediate_navigate(&u, &tx, tab.as_str());
            } else {
                let _ = tx.send(UiCommand::Navigate(tab.to_string()));
            }
        });
    }
    bind!(on_retry_catalog, tx => move || {
        let _ = tx.send(UiCommand::RetryCatalog);
    });
    bind!(on_open_auth_or_security, tx => move || {
        let _ = tx.send(UiCommand::OpenAuthOrSecurity);
    });
    bind!(on_open_notifications, tx => move || {
        let _ = tx.send(UiCommand::OpenNotifications);
    });
    {
        let weak = ui.as_weak();
        ui.on_open_settings(move || {
            if let Some(u) = weak.upgrade() {
                u.set_settings_info("".into());
                u.set_settings_open(true);
            }
        });
    }
    bind!(on_open_about, tx => move |kind: slint::SharedString| {
        let _ = tx.send(UiCommand::OpenAboutDoc(kind.to_string()));
    });
    {
        let weak = ui.as_weak();
        let tx = cmd_tx.clone();
        let guards = overlay_guards.clone();
        ui.on_handle_back_key(move || {
            if let Some(u) = weak.upgrade() {
                if u.get_download_picker_open() || guards.dl_picker.current_if_open().is_some() {
                    if guards.try_claim_back(150) {
                        guards.dl_picker.close();
                        u.set_download_picker_open(false);
                        let _ = tx.send(UiCommand::CloseDownloadPicker);
                    }
                    return;
                }
                if u.get_person_open() || guards.person.current_if_open().is_some() {
                    if guards.try_claim_back(150) {
                        guards.person.close();
                        u.set_person_open(false);
                        let _ = tx.send(UiCommand::ClosePerson);
                    }
                    return;
                }
                if u.get_details_open() || guards.details.current_if_open().is_some() {
                    if guards.try_claim_back(150) {
                        guards.details.close();
                        guards.dl_picker.close();
                        u.set_download_picker_open(false);
                        u.set_details_open(false);
                        let _ = tx.send(UiCommand::CloseDetails);
                    }
                    return;
                }
            }
            let _ = tx.send(UiCommand::HandleBackKey);
        });
    }

    bind!(on_hero_play, tx => move |s: HeroSlideItem| {
        let _ = tx.send(UiCommand::HeroPlay(
            s.tmdb_id as i64,
            s.media_type.to_string(),
            s.is_sponsored,
            s.cta_url.to_string(),
        ));
    });
    {
        let tx = cmd_tx.clone();
        let guards = overlay_guards.clone();
        ui.on_hero_info(move |s: HeroSlideItem| {
            if !s.is_sponsored && s.tmdb_id > 0 {
                let token = guards.details.begin_open();
                guards.person.close();
                guards.dl_picker.close();
                let _ = tx.send(UiCommand::OpenDetails {
                    media_type: MediaType::from_raw(Some(s.media_type.as_str())),
                    id: s.tmdb_id as i64,
                    token,
                });
            }
        });
    }
    bind!(on_hero_toggle_list, tx => move |s: HeroSlideItem| {
        if !s.is_sponsored && s.tmdb_id > 0 {
            let _ = tx.send(UiCommand::HeroToggleList(s.tmdb_id as i64, s.media_type.to_string()));
        }
    });
    bind!(on_hero_next, tx => move || {
        let _ = tx.send(UiCommand::HeroNext);
    });
    bind!(on_hero_prev, tx => move || {
        let _ = tx.send(UiCommand::HeroPrev);
    });
    bind!(on_hero_select, tx => move |idx: i32| {
        if idx >= 0 {
            let _ = tx.send(UiCommand::HeroSelect(idx as usize));
        }
    });

    bind!(on_change_popular_segment, tx => move |seg: slint::SharedString| {
        let _ = tx.send(UiCommand::ChangePopularSegment(seg.to_string()));
    });
    bind!(on_change_top_rated_segment, tx => move |seg: slint::SharedString| {
        let _ = tx.send(UiCommand::ChangeTopRatedSegment(seg.to_string()));
    });
    bind!(on_change_genre_explorer, tx => move |key: slint::SharedString| {
        let _ = tx.send(UiCommand::ChangeGenreExplorer(key.to_string()));
    });
    bind!(on_resume_continue, tx => move |cw: ContinueWatchingCard| {
        let _ = tx.send(UiCommand::ResumeContinue {
            tmdb_id: cw.tmdb_id as i64,
            media_type: MediaType::from_raw(Some(cw.media_type.as_str())),
            season: cw.season,
            episode: cw.episode,
        });
    });
    bind!(on_dismiss_continue, tx => move |key: slint::SharedString| {
        let _ = tx.send(UiCommand::DismissContinue(key.to_string()));
    });

    {
        let tx = cmd_tx.clone();
        let guards = overlay_guards.clone();
        ui.on_open_details(move |id: i32, mt: slint::SharedString| {
            let token = guards.details.begin_open();
            guards.person.close();
            guards.dl_picker.close();
            let _ = tx.send(UiCommand::OpenDetails {
                media_type: MediaType::from_raw(Some(mt.as_str())),
                id: id as i64,
                token,
            });
        });
    }
    {
        let weak = ui.as_weak();
        let tx = cmd_tx.clone();
        let guards = overlay_guards.clone();
        ui.on_close_details(move || {
            guards.details.close();
            guards.dl_picker.close();
            if let Some(u) = weak.upgrade() {
                u.set_download_picker_open(false);
                u.set_details_open(false);
            }
            let _ = tx.send(UiCommand::CloseDetails);
        });
    }
    bind!(on_play_details_stream, tx => move || {
        let _ = tx.send(UiCommand::PlayDetailsStream);
    });
    bind!(on_play_details_episode, tx => move |s: i32, e: i32| {
        let _ = tx.send(UiCommand::PlayDetailsEpisode { season: s, episode: e });
    });
    bind!(on_play_details_trailer, tx => move || {
        let _ = tx.send(UiCommand::PlayDetailsTrailer);
    });
    bind!(on_toggle_details_list, tx => move || {
        let _ = tx.send(UiCommand::ToggleDetailsList);
    });
    bind!(on_select_details_dub, tx => move |sid: slint::SharedString, dp: slint::SharedString| {
        let _ = tx.send(UiCommand::SelectDetailsDub {
            subject_id: sid.to_string(),
            detail_path: dp.to_string(),
        });
    });
    bind!(on_select_details_season, tx => move |s: i32| {
        let _ = tx.send(UiCommand::SelectDetailsSeason(s));
    });
    bind!(on_open_external_stream_fallback, tx => move || {
        let _ = tx.send(UiCommand::OpenExternalStreamFallback);
    });
    bind!(on_open_external_url, tx => move |url: slint::SharedString| {
        let _ = tx.send(UiCommand::OpenExternalUrl(url.to_string()));
    });
    {
        let weak = ui.as_weak();
        let tx = cmd_tx.clone();
        let guards = overlay_guards.clone();
        ui.on_open_person(move |pid: i32| {
            if pid > 0 {
                let token = guards.person.begin_open();
                guards.details.close();
                guards.dl_picker.close();
                if let Some(u) = weak.upgrade() {
                    u.set_download_picker_open(false);
                    u.set_details_open(false);
                }
                let _ = tx.send(UiCommand::OpenPerson {
                    person_id: pid as i64,
                    token,
                });
            }
        });
    }
    {
        let weak = ui.as_weak();
        let tx = cmd_tx.clone();
        let guards = overlay_guards.clone();
        ui.on_close_person(move || {
            guards.person.close();
            if let Some(u) = weak.upgrade() {
                u.set_person_open(false);
            }
            let _ = tx.send(UiCommand::ClosePerson);
        });
    }

    bind!(on_search_edited, tx => move |q: slint::SharedString| {
        let _ = tx.send(UiCommand::SearchEdited(q.to_string()));
    });
    bind!(on_search_submitted, tx => move || {
        let _ = tx.send(UiCommand::SearchSubmitted);
    });
    bind!(on_apply_recent_search, tx => move |q: slint::SharedString| {
        let _ = tx.send(UiCommand::ApplyRecentSearch(q.to_string()));
    });
    bind!(on_remove_recent_search, tx => move |q: slint::SharedString| {
        let _ = tx.send(UiCommand::RemoveRecentSearch(q.to_string()));
    });
    bind!(on_clear_recent_searches, tx => move || {
        let _ = tx.send(UiCommand::ClearRecentSearches);
    });
    bind!(on_select_search_genre, tx => move |id: i32, name: slint::SharedString| {
        let _ = tx.send(UiCommand::SelectSearchGenre {
            genre_id: id as i64,
            genre_name: name.to_string(),
        });
    });

    bind!(on_remove_watchlist, tx => move |id: i32, mt: slint::SharedString| {
        let _ = tx.send(UiCommand::RemoveWatchlist {
            media_type: MediaType::from_raw(Some(mt.as_str())),
            id: id as i64,
        });
    });
    bind!(on_play_history, tx => move |h: HistoryCard| {
        let _ = tx.send(UiCommand::PlayHistory {
            tmdb_id: h.tmdb_id as i64,
            media_type: MediaType::from_raw(Some(h.media_type.as_str())),
            season: h.season,
            episode: h.episode,
        });
    });
    bind!(on_remove_history, tx => move |key: slint::SharedString| {
        let _ = tx.send(UiCommand::RemoveHistory(key.to_string()));
    });
    bind!(on_clear_history, tx => move || {
        let _ = tx.send(UiCommand::ClearHistory);
    });

    {
        let tx = cmd_tx.clone();
        let guards = overlay_guards.clone();
        ui.on_open_download_picker(move |s: i32, e: i32| {
            let token = guards.dl_picker.begin_open();
            let _ = tx.send(UiCommand::OpenDownloadPicker {
                season: s,
                episode: e,
                token,
            });
        });
    }
    {
        let weak = ui.as_weak();
        let tx = cmd_tx.clone();
        let guards = overlay_guards.clone();
        ui.on_close_download_picker(move || {
            guards.dl_picker.close();
            if let Some(u) = weak.upgrade() {
                u.set_download_picker_open(false);
            }
            let _ = tx.send(UiCommand::CloseDownloadPicker);
        });
    }
    bind!(on_dl_picker_select_quality, tx => move |idx: i32| {
        let _ = tx.send(UiCommand::DownloadPickerSelectQuality(idx));
    });
    bind!(on_dl_picker_select_dub, tx => move |sid: slint::SharedString, dp: slint::SharedString| {
        let _ = tx.send(UiCommand::DownloadPickerSelectDub {
            subject_id: sid.to_string(),
            detail_path: dp.to_string(),
        });
    });
    bind!(on_dl_picker_select_subtitle, tx => move |idx: i32| {
        let _ = tx.send(UiCommand::DownloadPickerSelectSubtitle(idx));
    });
    bind!(on_dl_picker_confirm, tx => move || {
        let _ = tx.send(UiCommand::DownloadPickerConfirm);
    });
    bind!(on_play_download, tx => move |key: slint::SharedString| {
        let _ = tx.send(UiCommand::PlayDownload(key.to_string()));
    });
    bind!(on_delete_download, tx => move |key: slint::SharedString| {
        let _ = tx.send(UiCommand::DeleteDownload(key.to_string()));
    });
    bind!(on_delete_watched_downloads, tx => move || {
        let _ = tx.send(UiCommand::DeleteWatchedDownloads);
    });

    bind!(on_auth_signin, tx => move |id: slint::SharedString, pw: slint::SharedString| {
        let _ = tx.send(UiCommand::AuthSignIn {
            identifier: id.to_string(),
            password: pw.to_string(),
        });
    });
    bind!(on_auth_register, tx => move |id: slint::SharedString, dn: slint::SharedString, pw: slint::SharedString| {
        let _ = tx.send(UiCommand::AuthRegister {
            identifier: id.to_string(),
            display_name: dn.to_string(),
            password: pw.to_string(),
        });
    });
    bind!(on_auth_recovery_reset, tx => move |id: slint::SharedString, rc: slint::SharedString, npw: slint::SharedString| {
        let _ = tx.send(UiCommand::AuthRecoveryReset {
            identifier: id.to_string(),
            recovery_code: rc.to_string(),
            new_password: npw.to_string(),
        });
    });
    bind!(on_auth_google, tx => move || {
        let _ = tx.send(UiCommand::AuthGoogle);
    });
    bind!(on_auth_password_reset, tx => move |em: slint::SharedString| {
        let _ = tx.send(UiCommand::AuthPasswordReset(em.to_string()));
    });
    bind!(on_auth_biometric_unlock, tx => move || {
        let _ = tx.send(UiCommand::AuthBiometricUnlock);
    });
    bind!(on_auth_copy_codes, tx => move || {
        let _ = tx.send(UiCommand::AuthCopyCodes);
    });
    bind!(on_auth_share_codes, tx => move || {
        let _ = tx.send(UiCommand::AuthShareCodes);
    });

    bind!(on_sec_change_password, tx => move |cp: slint::SharedString, np: slint::SharedString| {
        let _ = tx.send(UiCommand::SecChangePassword {
            current_password: cp.to_string(),
            new_password: np.to_string(),
        });
    });
    bind!(on_sec_regenerate_codes, tx => move |cp: slint::SharedString| {
        let _ = tx.send(UiCommand::SecRegenerateCodes(cp.to_string()));
    });
    bind!(on_sec_revoke_sessions, tx => move || {
        let _ = tx.send(UiCommand::SecRevokeSessions);
    });
    bind!(on_sec_sign_out, tx => move || {
        let _ = tx.send(UiCommand::SecSignOut);
    });
    bind!(on_sec_copy_codes, tx => move || {
        let _ = tx.send(UiCommand::SecCopyCodes);
    });
    bind!(on_sec_share_codes, tx => move || {
        let _ = tx.send(UiCommand::SecShareCodes);
    });

    bind!(on_set_region, tx => move |r: slint::SharedString| {
        let _ = tx.send(UiCommand::SetRegion(r.to_string()));
    });
    bind!(on_set_glass_style, tx => move |style_idx: i32| {
        let _ = tx.send(UiCommand::SetGlassStyle(style_idx));
    });
    bind!(on_toggle_watch_providers, tx => move || {
        let _ = tx.send(UiCommand::ToggleWatchProviders);
    });
    bind!(on_toggle_autoplay, tx => move || {
        let _ = tx.send(UiCommand::ToggleAutoplay);
    });
    bind!(on_toggle_biometric_lock, tx => move || {
        let _ = tx.send(UiCommand::ToggleBiometricLock);
    });
    bind!(on_sync_now, tx => move || {
        let _ = tx.send(UiCommand::SyncNow);
    });
    bind!(on_request_notif_permission, tx => move || {
        let _ = tx.send(UiCommand::RequestNotifPermission);
    });
    bind!(on_retry_biometric_lock, tx => move || {
        let _ = tx.send(UiCommand::RetryBiometricLock);
    });
    bind!(on_biometric_fallback_signout, tx => move || {
        let _ = tx.send(UiCommand::BiometricFallbackSignOut);
    });

    ui.run()
}

pub fn run_app(ui: MainWindow) -> Result<(), slint::PlatformError> {
    wire_and_run_ui(ui)
}

/// Deterministic 64-bit byte-slice hash (MurmurHash64A) matching the contract of
/// LLVM libc++'s `std::__ndk1::__hash_memory(const void*, size_t)`.
#[cfg(any(all(target_os = "android", target_pointer_width = "64"), test))]
fn hash_memory_64(bytes: &[u8]) -> usize {
    const M: u64 = 0xc6a4_a793_5bd1_e995;
    const R: u32 = 47;
    let mut h: u64 = (bytes.len() as u64).wrapping_mul(M);

    let (chunks, tail) = bytes.as_chunks::<8>();
    for chunk in chunks {
        let mut k = u64::from_ne_bytes(*chunk);
        k = k.wrapping_mul(M);
        k ^= k >> R;
        k = k.wrapping_mul(M);
        h ^= k;
        h = h.wrapping_mul(M);
    }

    if !tail.is_empty() {
        for (i, &b) in tail.iter().enumerate() {
            h ^= (b as u64) << (i * 8);
        }
        h = h.wrapping_mul(M);
    }

    h ^= h >> R;
    h = h.wrapping_mul(M);
    h ^= h >> R;
    h as usize
}

/// Compatibility shim for NDK r28 (`28.2.13676358`): prebuilt `skia-bindings 0.157.0`
/// Android archives call `std::__ndk1::__hash_memory(const void*, size_t)`, which was
/// added to `libc++` in NDK r29. Without this export, `System.loadLibrary("cinova_native")`
/// fails at startup with `UnsatisfiedLinkError`.
#[cfg(all(target_os = "android", target_pointer_width = "64"))]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn _ZNSt6__ndk113__hash_memoryEPKvm(ptr: *const u8, len: usize) -> usize {
    if len == 0 || ptr.is_null() {
        return hash_memory_64(&[]);
    }
    // SAFETY: Caller passes a valid readable buffer of `len` bytes per libc++ `__hash_memory` ABI.
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    hash_memory_64(bytes)
}

#[cfg(target_os = "android")]
#[unsafe(no_mangle)]
fn android_main(app: slint::android::AndroidApp) {
    android_logger::init_once(
        android_logger::Config::default()
            .with_max_level(log::LevelFilter::Info)
            .with_tag("CINOVA-Native"),
    );
    android_bridge::init_android_bridge(&app);
    slint::android::init(app).expect("Failed to initialize Slint Android backend");
    let ui = MainWindow::new().expect("Failed to create MainWindow");
    let _ = wire_and_run_ui(ui);
}

#[cfg(test)]
mod tests {
    #[test]
    fn crate_links() {
        assert_eq!(cinova_core::APP_VERSION_NAME, "1.4.3");
    }

    #[test]
    fn hash_memory_shim_is_deterministic_and_handles_all_lengths() {
        let empty = super::hash_memory_64(&[]);
        assert_eq!(empty, super::hash_memory_64(&[]));
        let a = super::hash_memory_64(b"cinova");
        let b = super::hash_memory_64(b"cinovb");
        assert_ne!(a, b);
        let long1 = super::hash_memory_64(b"CINOVA native Rust Slint Media3 test payload!");
        let long2 = super::hash_memory_64(b"CINOVA native Rust Slint Media3 test payload!");
        assert_eq!(long1, long2);
        assert_ne!(long1, super::hash_memory_64(b"CINOVA native Rust Slint Media3 test payload?"));
    }

    #[cfg(not(target_os = "android"))]
    #[test]
    fn nested_horizontal_flickables_scroll_and_tap_cleanly() {
        use super::{MainWindow, MediaCardItem, TopTenItem};
        use slint::platform::{PointerEventButton, WindowEvent};
        use slint::private_unstable_api::re_exports::{
            Flickable, ItemRc, ScrollBehavior, WindowInner,
        };
        use slint::{ComponentHandle, LogicalPosition, LogicalSize, ModelRc, VecModel};
        use std::cell::RefCell;
        use std::rc::Rc;

        fn collect_flickables(
            item: ItemRc,
            out: &mut Vec<(ItemRc, LogicalPosition)>,
            offset: LogicalPosition,
        ) {
            let geom = item.geometry();
            let abs = LogicalPosition::new(offset.x + geom.origin.x, offset.y + geom.origin.y);
            if item.downcast::<Flickable>().is_some() {
                out.push((item.clone(), abs));
            }
            let mut child = item.first_child();
            while let Some(c) = child {
                let next = c.next_sibling();
                collect_flickables(c, out, abs);
                child = next;
            }
        }

        fn reset_and_collect(ui: &MainWindow) -> Vec<(ItemRc, LogicalPosition)> {
            let inner = WindowInner::from_pub(ui.window());
            let root = ItemRc::new_root(inner.component());
            let mut flicks = Vec::new();
            collect_flickables(root, &mut flicks, LogicalPosition::new(0.0, 0.0));
            for (rc, _) in &flicks {
                if let Some(f) = rc.downcast::<Flickable>() {
                    let f = f.as_pin_ref();
                    f.mouse_drag_pan_enabled.set(true);
                    f.scroll_to(rc, LogicalPosition::new(0.0, 0.0), ScrollBehavior::Instant);
                }
            }
            flicks
        }

        fn wait_ms(ui: &MainWindow, pos: LogicalPosition) {
            ui.window().dispatch_event(WindowEvent::PointerPressed {
                position: pos,
                button: PointerEventButton::Left,
            });
        }

        let ui = MainWindow::new().expect("create MainWindow");
        ui.window().set_size(LogicalSize::new(392.0, 820.0));
        ui.window().dispatch_event(WindowEvent::Resized {
            size: LogicalSize::new(392.0, 820.0),
        });
        ui.set_safe_top(24.0);
        ui.set_safe_bottom(16.0);
        ui.set_catalog_loading(false);
        ui.set_active_tab("home".into());

        let top_ten: Vec<TopTenItem> = (1..=10)
            .map(|rank| TopTenItem {
                rank,
                tmdb_id: rank,
                media_type: "movie".into(),
                title: format!("Movie {rank}").into(),
                year: "2026".into(),
                rating: "8.0".into(),
                badge: "HD".into(),
                has_poster: false,
                poster_failed: false,
                poster_img: Default::default(),
            })
            .collect();
        ui.set_top_ten_items(ModelRc::new(VecModel::from(top_ten)));

        let popular: Vec<MediaCardItem> = (1..=10)
            .map(|id| MediaCardItem {
                tmdb_id: id,
                media_type: "movie".into(),
                title: format!("Popular {id}").into(),
                year: "2026".into(),
                rating: "8.1".into(),
                badge: "HD".into(),
                has_poster: false,
                poster_failed: false,
                poster_img: Default::default(),
                overview: "".into(),
                in_list: false,
            })
            .collect();
        ui.set_popular_items(ModelRc::new(VecModel::from(popular.clone())));
        ui.set_search_trending_suggestions(ModelRc::new(VecModel::from(popular)));
        ui.set_recent_searches(ModelRc::new(VecModel::from(vec![
            "Dune Part Three".into(),
            "Avengers Doomsday".into(),
            "Interstellar".into(),
            "Blade Runner 2049".into(),
            "Oppenheimer".into(),
        ])));

        let navigated = Rc::new(RefCell::new(Vec::<String>::new()));
        let navigated_cb = navigated.clone();
        ui.on_navigate(move |tab| navigated_cb.borrow_mut().push(tab.to_string()));
        let opened = Rc::new(RefCell::new(Vec::<i32>::new()));
        let opened_cb = opened.clone();
        ui.on_open_details(move |id, _| opened_cb.borrow_mut().push(id));

        let flicks = reset_and_collect(&ui);
        let outer = flicks
            .iter()
            .find(|(rc, _)| {
                let f = rc.downcast::<Flickable>().unwrap();
                let g = rc.geometry();
                f.as_pin_ref().content_height().get() > g.height()
            })
            .expect("HomeView outer vertical Flickable")
            .clone();
        let outer_f = outer.0.downcast::<Flickable>().unwrap();
        assert_eq!(
            outer_f.as_pin_ref().content_width().get(),
            outer.0.geometry().width(),
            "HomeView outer Flickable must stay vertical-only"
        );

        let chip_rail = flicks
            .iter()
            .find(|(rc, _)| {
                let f = rc.downcast::<Flickable>().unwrap();
                let g = rc.geometry();
                (g.height() - 44.0).abs() < 1.0 && f.as_pin_ref().content_width().get() > g.width()
            })
            .expect("CategoryChipRail horizontal Flickable")
            .clone();
        let chip_pos = LogicalPosition::new(chip_rail.1.x + 120.0, chip_rail.1.y + 22.0);

        // 1. Fast diagonal horizontal swipe on CategoryChipRail (<100ms, no timer fire).
        wait_ms(&ui, chip_pos);
        ui.window().dispatch_event(WindowEvent::PointerMoved {
            position: LogicalPosition::new(chip_pos.x - 24.0, chip_pos.y + 6.0),
        });
        ui.window().dispatch_event(WindowEvent::PointerMoved {
            position: LogicalPosition::new(chip_pos.x - 96.0, chip_pos.y + 28.0),
        });
        ui.window().dispatch_event(WindowEvent::PointerReleased {
            position: LogicalPosition::new(chip_pos.x - 96.0, chip_pos.y + 28.0),
            button: PointerEventButton::Left,
        });
        let chip_f = chip_rail.0.downcast::<Flickable>().unwrap();
        assert!(
            chip_f.as_pin_ref().content_x().get() < -50.0,
            "CategoryChipRail should scroll horizontally on diagonal swipe, got {}",
            chip_f.as_pin_ref().content_x().get()
        );
        assert_eq!(
            outer_f.as_pin_ref().content_y().get(),
            0.0,
            "HomeView must not steal horizontal swipe on CategoryChipRail"
        );
        assert!(navigated.borrow().is_empty(), "chip click must not fire on swipe");

        // 2. Clean tap on Movies chip still navigates.
        let _ = reset_and_collect(&ui);
        let tap_pos = LogicalPosition::new(chip_rail.1.x + 115.0, chip_rail.1.y + 22.0);
        wait_ms(&ui, tap_pos);
        ui.window().dispatch_event(WindowEvent::PointerMoved {
            position: LogicalPosition::new(tap_pos.x + 2.0, tap_pos.y + 1.0),
        });
        ui.window().dispatch_event(WindowEvent::PointerReleased {
            position: LogicalPosition::new(tap_pos.x + 2.0, tap_pos.y + 1.0),
            button: PointerEventButton::Left,
        });
        assert_eq!(navigated.borrow().as_slice(), ["movies"]);

        // 3. Top 10 horizontal carousel: diagonal swipe scrolls X only; vertical swipe scrolls Y only.
        let flicks = reset_and_collect(&ui);
        let top10 = flicks
            .iter()
            .find(|(rc, _)| {
                let f = rc.downcast::<Flickable>().unwrap();
                let g = rc.geometry();
                (g.height() - 220.0).abs() < 1.0 && f.as_pin_ref().content_width().get() > g.width()
            })
            .expect("Top 10 horizontal Flickable")
            .clone();
        let top10_f = top10.0.downcast::<Flickable>().unwrap();
        let top10_pos = LogicalPosition::new(top10.1.x + 200.0, top10.1.y + 90.0);

        wait_ms(&ui, top10_pos);
        ui.window().dispatch_event(WindowEvent::PointerMoved {
            position: LogicalPosition::new(top10_pos.x - 28.0, top10_pos.y + 10.0),
        });
        ui.window().dispatch_event(WindowEvent::PointerMoved {
            position: LogicalPosition::new(top10_pos.x - 110.0, top10_pos.y + 42.0),
        });
        ui.window().dispatch_event(WindowEvent::PointerReleased {
            position: LogicalPosition::new(top10_pos.x - 110.0, top10_pos.y + 42.0),
            button: PointerEventButton::Left,
        });
        assert!(
            top10_f.as_pin_ref().content_x().get() < -60.0,
            "Top 10 should scroll horizontally, got {}",
            top10_f.as_pin_ref().content_x().get()
        );
        assert_eq!(
            outer_f.as_pin_ref().content_y().get(),
            0.0,
            "HomeView must not hijack Top 10 horizontal swipe even with 42dp vertical drift"
        );
        assert!(opened.borrow().is_empty(), "open_details must not fire on horizontal swipe");

        let _ = reset_and_collect(&ui);
        wait_ms(&ui, top10_pos);
        ui.window().dispatch_event(WindowEvent::PointerMoved {
            position: LogicalPosition::new(top10_pos.x - 12.0, top10_pos.y - 80.0),
        });
        ui.window().dispatch_event(WindowEvent::PointerReleased {
            position: LogicalPosition::new(top10_pos.x - 12.0, top10_pos.y - 80.0),
            button: PointerEventButton::Left,
        });
        assert!(
            outer_f.as_pin_ref().content_y().get() < -40.0,
            "HomeView should scroll vertically on diagonal vertical swipe, got {}",
            outer_f.as_pin_ref().content_y().get()
        );
        assert_eq!(
            top10_f.as_pin_ref().content_x().get(),
            0.0,
            "Top 10 must stay put during vertical swipe"
        );

        // 4. Verify SearchView Recent Searches horizontal rail overflows viewport width.
        ui.set_active_tab("search".into());
        ui.window().dispatch_event(WindowEvent::PointerMoved {
            position: LogicalPosition::new(10.0, 10.0),
        });
        let search_flicks = reset_and_collect(&ui);
        let recent_rail = search_flicks
            .iter()
            .find(|(rc, _)| (rc.geometry().height() - 36.0).abs() < 1.0)
            .expect("SearchView recent-row Flickable");
        let recent_f = recent_rail.0.downcast::<Flickable>().unwrap();
        assert!(
            recent_f.as_pin_ref().content_width().get() > recent_rail.0.geometry().width(),
            "recent-row content_width ({}) must exceed width ({})",
            recent_f.as_pin_ref().content_width().get(),
            recent_rail.0.geometry().width()
        );
        let trending_rail = search_flicks
            .iter()
            .find(|(rc, _)| (rc.geometry().height() - 232.0).abs() < 1.0)
            .expect("SearchView trending-suggestions Flickable");
        let trending_f = trending_rail.0.downcast::<Flickable>().unwrap();
        assert!(
            trending_f.as_pin_ref().content_width().get() > trending_rail.0.geometry().width(),
            "tsug-row content_width ({}) must exceed width ({})",
            trending_f.as_pin_ref().content_width().get(),
            trending_rail.0.geometry().width()
        );
    }

    #[test]
    fn on_navigate_updates_active_tab_immediately_before_async_worker() {
        use super::{app_controller::UiCommand, dispatch_immediate_navigate_with};
        use std::cell::RefCell;
        use tokio::sync::mpsc::unbounded_channel;

        let active_tab = RefCell::new("home".to_string());
        let (tx, mut rx) = unbounded_channel::<UiCommand>();

        dispatch_immediate_navigate_with(|t| *active_tab.borrow_mut() = t.to_string(), &tx, "movies");
        assert_eq!(active_tab.borrow().as_str(), "movies");
        dispatch_immediate_navigate_with(
            |t| *active_tab.borrow_mut() = t.to_string(),
            &tx,
            "downloads",
        );
        assert_eq!(active_tab.borrow().as_str(), "downloads");

        match rx.try_recv().expect("first navigate command queued") {
            UiCommand::Navigate(t) => assert_eq!(t, "movies"),
            other => panic!("unexpected command: {other:?}"),
        }
        match rx.try_recv().expect("second navigate command queued") {
            UiCommand::Navigate(t) => assert_eq!(t, "downloads"),
            other => panic!("unexpected command: {other:?}"),
        }
    }
}
