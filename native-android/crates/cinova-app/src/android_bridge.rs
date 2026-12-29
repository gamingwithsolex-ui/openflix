use crate::platform::{EnvPaths, PlatformEvent};
use cinova_core::MediaType;
use jni::JNIEnv;
use jni::JavaVM;
use jni::objects::{GlobalRef, JClass, JObject, JString, JValue};
use jni::sys::{jboolean, jdouble, jfloat, jint, jlong, JNI_TRUE};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tokio::sync::mpsc::UnboundedSender;

struct AndroidBridgeState {
    vm: JavaVM,
    activity: GlobalRef,
}

static BRIDGE: OnceLock<AndroidBridgeState> = OnceLock::new();
static EVENT_TX: OnceLock<Mutex<Option<UnboundedSender<PlatformEvent>>>> = OnceLock::new();
static ENV_PATHS: OnceLock<EnvPaths> = OnceLock::new();
static SAFE_INSETS: OnceLock<Mutex<(f32, f32)>> = OnceLock::new();
static PENDING_EVENTS: OnceLock<Mutex<Vec<PlatformEvent>>> = OnceLock::new();

pub fn init_android_bridge(app: &slint::android::AndroidApp) {
    if BRIDGE.get().is_some() {
        return;
    }
    // SAFETY: AndroidApp exposes valid JavaVM and current NativeActivity GlobalRef for process lifetime
    unsafe {
        if let Ok(vm) = JavaVM::from_raw(app.vm_as_ptr().cast()) {
            let global_opt = {
                if let Ok(env) = vm.attach_current_thread() {
                    let raw_activity = JObject::from_raw(app.activity_as_ptr().cast());
                    env.new_global_ref(&raw_activity).ok()
                } else {
                    None
                }
            };
            if let Some(activity) = global_opt {
                let _ = BRIDGE.set(AndroidBridgeState { vm, activity });
            }
        }
    }
}

pub fn register_event_sender(tx: UnboundedSender<PlatformEvent>) {
    let lock = EVENT_TX.get_or_init(|| Mutex::new(None));
    if let Ok(mut guard) = lock.lock() {
        *guard = Some(tx.clone());
    }
    let q = PENDING_EVENTS.get_or_init(|| Mutex::new(Vec::new()));
    if let Ok(mut pending) = q.lock() {
        for ev in pending.drain(..) {
            let _ = tx.send(ev);
        }
    }
}

fn emit_event(ev: PlatformEvent) {
    if let Some(lock) = EVENT_TX.get()
        && let Ok(guard) = lock.lock()
        && let Some(ref tx) = *guard
    {
        let _ = tx.send(ev);
        return;
    }
    let q = PENDING_EVENTS.get_or_init(|| Mutex::new(Vec::new()));
    if let Ok(mut pending) = q.lock() {
        pending.push(ev);
    }
}

pub fn get_env_paths() -> EnvPaths {
    ENV_PATHS.get().cloned().unwrap_or_else(|| EnvPaths {
        files_dir: PathBuf::from("/data/user/0/com.cinova.app/files"),
        cache_dir: PathBuf::from("/data/user/0/com.cinova.app/cache"),
        initial_online: true,
    })
}

pub fn current_safe_insets() -> (f32, f32) {
    SAFE_INSETS
        .get()
        .and_then(|m| m.lock().ok().map(|g| *g))
        .unwrap_or((24.0, 16.0))
}

fn jstr_to_string(env: &mut JNIEnv, s: &JString) -> String {
    if s.is_null() {
        return String::new();
    }
    env.get_string(s)
        .map(|js| js.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn opt_string(s: String) -> Option<String> {
    let trimmed = s.trim().to_string();
    if trimmed.is_empty() { None } else { Some(trimmed) }
}

fn with_activity<R>(f: impl FnOnce(&mut JNIEnv, &JObject) -> Option<R>) -> Option<R> {
    let bridge = BRIDGE.get()?;
    let mut env = bridge.vm.attach_current_thread().ok()?;
    let res = f(&mut env, bridge.activity.as_obj());
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
        return None;
    }
    res
}

pub fn mark_ui_ready() {
    with_activity(|env, act| {
        env.call_method(act, "markUiReady", "()V", &[]).ok()?;
        Some(())
    });
}

pub fn exit_app() {
    with_activity(|env, act| {
        env.call_method(act, "finishMainActivity", "()V", &[]).ok()?;
        Some(())
    });
}

pub fn launch_native_player(payload_json: &str) {
    with_activity(|env, act| {
        let j_payload = env.new_string(payload_json).ok()?;
        env.call_method(
            act,
            "launchNativePlayer",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&j_payload)],
        )
        .ok()?;
        Some(())
    });
}

pub fn update_native_player_payload(payload_json: &str) {
    with_activity(|env, act| {
        let j_payload = env.new_string(payload_json).ok()?;
        env.call_method(
            act,
            "updateNativePlayerPayload",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&j_payload)],
        )
        .ok()?;
        Some(())
    });
}

pub fn launch_embed_player(payload_json: &str) {
    with_activity(|env, act| {
        let j_payload = env.new_string(payload_json).ok()?;
        env.call_method(
            act,
            "launchEmbedPlayer",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&j_payload)],
        )
        .ok()?;
        Some(())
    });
}

pub fn is_biometric_available() -> bool {
    with_activity(|env, act| {
        let res = env
            .call_method(act, "isBiometricAvailable", "()Z", &[])
            .ok()?;
        res.z().ok()
    })
    .unwrap_or(false)
}

pub fn launch_biometric_prompt(title: &str, subtitle: &str) {
    with_activity(|env, act| {
        let jt = env.new_string(title).ok()?;
        let js = env.new_string(subtitle).ok()?;
        env.call_method(
            act,
            "launchBiometricPrompt",
            "(Ljava/lang/String;Ljava/lang/String;)V",
            &[JValue::Object(&jt), JValue::Object(&js)],
        )
        .ok()?;
        Some(())
    });
}

pub fn open_browser_url(url: &str) -> bool {
    with_activity(|env, act| {
        let ju = env.new_string(url).ok()?;
        let res = env
            .call_method(
                act,
                "openBrowserUrl",
                "(Ljava/lang/String;)Z",
                &[JValue::Object(&ju)],
            )
            .ok()?;
        res.z().ok()
    })
    .unwrap_or(false)
}

pub fn copy_to_clipboard(label: &str, text: &str) {
    with_activity(|env, act| {
        let jl = env.new_string(label).ok()?;
        let jt = env.new_string(text).ok()?;
        env.call_method(
            act,
            "copyToClipboard",
            "(Ljava/lang/String;Ljava/lang/String;)V",
            &[JValue::Object(&jl), JValue::Object(&jt)],
        )
        .ok()?;
        Some(())
    });
}

pub fn share_text_payload(title: &str, text: &str) {
    with_activity(|env, act| {
        let jtitle = env.new_string(title).ok()?;
        let jtext = env.new_string(text).ok()?;
        env.call_method(
            act,
            "shareTextPayload",
            "(Ljava/lang/String;Ljava/lang/String;)V",
            &[JValue::Object(&jtitle), JValue::Object(&jtext)],
        )
        .ok()?;
        Some(())
    });
}

pub fn post_notification(id: i32, title: &str, body: &str) {
    with_activity(|env, act| {
        let jt = env.new_string(title).ok()?;
        let jb = env.new_string(body).ok()?;
        env.call_method(
            act,
            "postNotification",
            "(ILjava/lang/String;Ljava/lang/String;)V",
            &[JValue::Int(id), JValue::Object(&jt), JValue::Object(&jb)],
        )
        .ok()?;
        Some(())
    });
}

pub fn request_notifications_permission() {
    with_activity(|env, act| {
        env.call_method(act, "requestNotificationsPermission", "()V", &[])
            .ok()?;
        Some(())
    });
}

pub fn vault_save(key: &str, value: &str) -> bool {
    with_activity(|env, act| {
        let jk = env.new_string(key).ok()?;
        let jv = env.new_string(value).ok()?;
        let res = env
            .call_method(
                act,
                "vaultSave",
                "(Ljava/lang/String;Ljava/lang/String;)Z",
                &[JValue::Object(&jk), JValue::Object(&jv)],
            )
            .ok()?;
        res.z().ok()
    })
    .unwrap_or(false)
}

pub fn vault_load(key: &str) -> Option<String> {
    with_activity(|env, act| {
        let jk = env.new_string(key).ok()?;
        let obj = env
            .call_method(
                act,
                "vaultLoad",
                "(Ljava/lang/String;)Ljava/lang/String;",
                &[JValue::Object(&jk)],
            )
            .ok()?
            .l()
            .ok()?;
        let jstr = JString::from(obj);
        let val = jstr_to_string(env, &jstr);
        if val.is_empty() { None } else { Some(val) }
    })
}

pub fn vault_clear(key: &str) {
    with_activity(|env, act| {
        let jk = env.new_string(key).ok()?;
        env.call_method(
            act,
            "vaultClear",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&jk)],
        )
        .ok()?;
        Some(())
    });
}

// --- JNI Exports called directly by Kotlin CinovaBridge ---

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeSetEnvPaths(
    mut env: JNIEnv,
    _class: JClass,
    files_dir: JString,
    cache_dir: JString,
    initial_online: jboolean,
) {
    let f = jstr_to_string(&mut env, &files_dir);
    let c = jstr_to_string(&mut env, &cache_dir);
    let _ = ENV_PATHS.set(EnvPaths {
        files_dir: PathBuf::from(f),
        cache_dir: PathBuf::from(c),
        initial_online: initial_online == JNI_TRUE,
    });
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeSetSafeInsets(
    _env: JNIEnv,
    _class: JClass,
    top_dp: jfloat,
    bottom_dp: jfloat,
    _density: jfloat,
) {
    let lock = SAFE_INSETS.get_or_init(|| Mutex::new((top_dp, bottom_dp)));
    if let Ok(mut guard) = lock.lock() {
        *guard = (top_dp, bottom_dp);
    }
    emit_event(PlatformEvent::SafeInsets { top_dp, bottom_dp });
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeOnAuthTicket(
    mut env: JNIEnv,
    _class: JClass,
    ticket: JString,
) {
    let t = jstr_to_string(&mut env, &ticket);
    if !t.is_empty() {
        emit_event(PlatformEvent::DeepLinkAuthTicket { ticket: t });
    }
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeOnBiometricResult(
    mut env: JNIEnv,
    _class: JClass,
    success: jboolean,
    error_message: JString,
) {
    let err = jstr_to_string(&mut env, &error_message);
    emit_event(PlatformEvent::BiometricResult {
        success: success == JNI_TRUE,
        error: err,
    });
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeOnSaveProgress(
    mut env: JNIEnv,
    _class: JClass,
    media_type: JString,
    tmdb_id: jlong,
    season: jint,
    episode: jint,
    current_time_sec: jdouble,
    duration_sec: jdouble,
    title: JString,
    episode_title: JString,
    poster_path: JString,
    backdrop_path: JString,
    still_path: JString,
    release_date: JString,
    vote_average: jdouble,
    force_sync: jboolean,
) {
    let mt_raw = jstr_to_string(&mut env, &media_type);
    emit_event(PlatformEvent::PlayerSaveProgress {
        media_type: MediaType::from_raw(Some(&mt_raw)),
        tmdb_id,
        season,
        episode,
        current_time_sec,
        duration_sec,
        title: jstr_to_string(&mut env, &title),
        episode_title: jstr_to_string(&mut env, &episode_title),
        poster_path: opt_string(jstr_to_string(&mut env, &poster_path)),
        backdrop_path: opt_string(jstr_to_string(&mut env, &backdrop_path)),
        still_path: opt_string(jstr_to_string(&mut env, &still_path)),
        release_date: jstr_to_string(&mut env, &release_date),
        vote_average,
        force_sync: force_sync == JNI_TRUE,
    });
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeOnWatchStart(
    mut env: JNIEnv,
    _class: JClass,
    media_type: JString,
    tmdb_id: jlong,
    season: jint,
    episode: jint,
    title: JString,
    episode_title: JString,
    poster_path: JString,
    backdrop_path: JString,
    still_path: JString,
    release_date: JString,
    vote_average: jdouble,
) {
    let mt_raw = jstr_to_string(&mut env, &media_type);
    emit_event(PlatformEvent::PlayerWatchStart {
        media_type: MediaType::from_raw(Some(&mt_raw)),
        tmdb_id,
        season,
        episode,
        title: jstr_to_string(&mut env, &title),
        episode_title: jstr_to_string(&mut env, &episode_title),
        poster_path: opt_string(jstr_to_string(&mut env, &poster_path)),
        backdrop_path: opt_string(jstr_to_string(&mut env, &backdrop_path)),
        still_path: opt_string(jstr_to_string(&mut env, &still_path)),
        release_date: jstr_to_string(&mut env, &release_date),
        vote_average,
    });
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeOnPlaybackEnded(
    mut env: JNIEnv,
    _class: JClass,
    media_type: JString,
    tmdb_id: jlong,
    season: jint,
    episode: jint,
) {
    let mt_raw = jstr_to_string(&mut env, &media_type);
    emit_event(PlatformEvent::PlayerPlaybackEnded {
        media_type: MediaType::from_raw(Some(&mt_raw)),
        tmdb_id,
        season,
        episode,
    });
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeOnPlayerClosed(
    _env: JNIEnv,
    _class: JClass,
) {
    emit_event(PlatformEvent::PlayerClosed);
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeOnRequestDubSwitch(
    mut env: JNIEnv,
    _class: JClass,
    tmdb_id: jlong,
    media_type: JString,
    season: jint,
    episode: jint,
    subject_id: JString,
    detail_path: JString,
) {
    let mt_raw = jstr_to_string(&mut env, &media_type);
    emit_event(PlatformEvent::RequestDubSwitch {
        tmdb_id,
        media_type: MediaType::from_raw(Some(&mt_raw)),
        season,
        episode,
        subject_id: jstr_to_string(&mut env, &subject_id),
        detail_path: jstr_to_string(&mut env, &detail_path),
    });
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeOnRequestNextEpisode(
    _env: JNIEnv,
    _class: JClass,
    tv_id: jlong,
    current_season: jint,
    current_episode: jint,
) {
    emit_event(PlatformEvent::RequestNextEpisode {
        tv_id,
        current_season,
        current_episode,
    });
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeOnConnectivityChanged(
    _env: JNIEnv,
    _class: JClass,
    online: jboolean,
) {
    emit_event(PlatformEvent::ConnectivityChanged {
        online: online == JNI_TRUE,
    });
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeOnAppResumed(
    _env: JNIEnv,
    _class: JClass,
) {
    emit_event(PlatformEvent::AppResumed);
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeOnBackPressed(
    _env: JNIEnv,
    _class: JClass,
) {
    emit_event(PlatformEvent::BackPressed);
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_cinova_app_CinovaBridge_nativeSetReduceMotion(
    _env: JNIEnv,
    _class: JClass,
    enabled: jboolean,
) {
    emit_event(PlatformEvent::ReduceMotionChanged {
        enabled: enabled == JNI_TRUE,
    });
}
