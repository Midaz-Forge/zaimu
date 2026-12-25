use crate::{
    decide, download,
    release::{sha256, Envelope, Release},
    store::{object, plan, write, Plan, Site, Source, Store},
    Config, Status,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use flate2::{write::GzEncoder, Compression};
use minisign::KeyPair;
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Cursor, Write},
    net::TcpListener,
    path::PathBuf,
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc, Mutex,
    },
};

struct Folder(PathBuf);

impl Folder {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let name = format!("site-update-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
        Self(std::env::temp_dir().join(name))
    }
    fn launch(&self, app: u64) -> Store {
        Store::launch(self.0.clone(), app).unwrap()
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Packs files the way .github/scripts/site-update.py does.
fn bundle(files: &[(&str, &[u8])]) -> (serde_json::Value, Vec<u8>) {
    let (mut listed, mut packed) = (serde_json::Map::new(), Vec::new());
    for (path, data) in files {
        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(data).unwrap();
        let gzip = encoder.finish().unwrap();
        listed.insert(
            path.to_string(),
            serde_json::json!({ "sha256": sha256(data), "size": data.len(), "offset": packed.len(), "length": gzip.len() }),
        );
        packed.extend(gzip);
    }
    (listed.into(), packed)
}

fn payload(files: serde_json::Value) -> serde_json::Value {
    serde_json::json!({ "kind": "site-update", "build": 20, "channel": "nightly", "native": "abc", "version": "0.0.0-nightly.2", "files": files })
}

fn sign(keys: &KeyPair, payload: &str) -> Envelope {
    let signature = minisign::sign(None, &keys.sk, Cursor::new(payload), None, None).unwrap().to_string();
    let envelope = serde_json::json!({ "payload": payload, "signature": STANDARD.encode(signature), "url": "https://example.com/site.bin" });
    serde_json::from_value(envelope).unwrap()
}

fn pubkey(keys: &KeyPair) -> String {
    STANDARD.encode(keys.pk.to_box().unwrap().to_string())
}

fn release(files: &[(&str, &[u8])]) -> (Release, Vec<u8>) {
    let (listed, packed) = bundle(files);
    (serde_json::from_value(payload(listed)).unwrap(), packed)
}

fn config() -> Config {
    Config { build: 10, channel: "nightly".into(), native: "abc".into(), endpoints: vec![], pubkey: String::new() }
}

fn site(folder: &Folder, build: u64) -> Site {
    let data = build.to_string().into_bytes();
    write(&object(&folder.0, &sha256(&data)), &data).unwrap();
    Site { build, files: HashMap::from([("index.html".into(), Source::Object(sha256(&data), data.len() as u64))]) }
}

fn running(store: &Store) -> Option<u64> {
    store.site().map(|site| site.build)
}

#[test]
fn only_a_payload_signed_with_the_app_key_is_accepted() {
    let keys = KeyPair::generate_unencrypted_keypair().unwrap();
    let text = payload(bundle(&[("index.html", b"new")]).0).to_string();
    assert_eq!(sign(&keys, &text).open(&pubkey(&keys)).unwrap().build, 20);

    let other = KeyPair::generate_unencrypted_keypair().unwrap();
    assert!(sign(&other, &text).open(&pubkey(&keys)).is_err());

    let signed = serde_json::json!({
        "payload": text.replace("\"build\":20", "\"build\":99"),
        "signature": STANDARD.encode(minisign::sign(None, &keys.sk, Cursor::new(&text), None, None).unwrap().to_string()),
        "url": "https://example.com/site.bin",
    });
    assert!(serde_json::from_value::<Envelope>(signed).unwrap().open(&pubkey(&keys)).is_err());
}

#[test]
fn signed_payloads_of_another_kind_or_with_unsafe_files_are_rejected() {
    let keys = KeyPair::generate_unencrypted_keypair().unwrap();
    let open = |value: serde_json::Value| sign(&keys, &value.to_string()).open(&pubkey(&keys));
    let good = bundle(&[("index.html", b"new")]).0;

    let mut installer = payload(good.clone());
    installer["kind"] = "installer".into();
    assert!(open(installer).is_err());
    assert!(open(payload(serde_json::json!({}))).is_err());
    for path in ["../state.json", "/etc/passwd", "a//b", "a/./b", "a\\..\\b", "C:/x"] {
        let mut files = good.clone();
        files[path] = files["index.html"].clone();
        assert!(open(payload(files)).is_err(), "{path}");
    }
    let mut files = good;
    files["index.html"]["sha256"] = "../../state.json".into();
    assert!(open(payload(files)).is_err());
}

#[test]
fn a_site_needs_the_same_channel_and_native_code() {
    let folder = Folder::new();
    let store = folder.launch(10);
    let (mut newer, _) = release(&[("index.html", b"new")]);
    assert_eq!(decide(&config(), &store, &newer), Status::Site);

    newer.native = "def".into();
    assert_eq!(decide(&config(), &store, &newer), Status::Native);
    newer.native = "abc".into();
    newer.channel = "stable".into();
    assert_eq!(decide(&config(), &store, &newer), Status::Native);

    // Older or equal builds are never an update, whatever they were built with.
    for build in [9, 10] {
        newer.build = build;
        assert_eq!(decide(&config(), &store, &newer), Status::Current);
    }
}

#[test]
fn a_confirmed_site_stays_and_later_ones_replace_it() {
    let folder = Folder::new();
    let mut store = folder.launch(10);
    store.stage(site(&folder, 20)).unwrap();
    assert_eq!(running(&store), None, "never swapped while running");
    assert!(!store.wants(20) && store.wants(21));

    let mut store = folder.launch(10);
    assert_eq!(running(&store), Some(20));
    store.confirm().unwrap();
    for _ in 0..5 {
        assert_eq!(running(&folder.launch(10)), Some(20));
    }
    folder.launch(10).stage(site(&folder, 30)).unwrap();
    assert_eq!(running(&folder.launch(10)), Some(30));
}

#[test]
fn an_interrupted_download_is_kept_until_a_site_is_staged() {
    let folder = Folder::new();
    let partial = folder.launch(10).object(&sha256(b"partial"));
    write(&partial, b"partial").unwrap();
    let mut store = folder.launch(10);
    assert!(partial.exists());
    store.stage(site(&folder, 20)).unwrap();
    assert!(!partial.exists());
}

#[test]
fn a_site_that_fails_to_start_twice_is_reverted_and_blocked() {
    let folder = Folder::new();
    folder.launch(10).stage(site(&folder, 20)).unwrap();
    folder.launch(10).confirm().unwrap();
    folder.launch(10).stage(site(&folder, 30)).unwrap();
    assert_eq!(running(&folder.launch(10)), Some(30));
    assert_eq!(running(&folder.launch(10)), Some(30));

    let store = folder.launch(10);
    assert_eq!(running(&store), Some(20), "back to the last good site");
    assert!(!store.wants(30) && store.wants(31));
    assert_eq!(running(&folder.launch(10)), Some(20));
}

#[test]
fn without_an_earlier_site_a_failure_goes_back_to_the_app_itself() {
    let folder = Folder::new();
    folder.launch(10).stage(site(&folder, 20)).unwrap();
    folder.launch(10);
    folder.launch(10);
    let store = folder.launch(10);
    assert_eq!(running(&store), None);
    assert!(!store.wants(20));
}

#[test]
fn an_unconfirmed_site_replaced_by_a_newer_one_is_not_a_fallback() {
    let folder = Folder::new();
    folder.launch(10).stage(site(&folder, 20)).unwrap();
    folder.launch(10).stage(site(&folder, 30)).unwrap();
    assert_eq!(running(&folder.launch(10)), Some(30));
    folder.launch(10);
    assert_eq!(running(&folder.launch(10)), None);
}

#[test]
fn a_full_update_beats_downloaded_sites_and_remembers_blocked_ones() {
    let folder = Folder::new();
    folder.launch(10).stage(site(&folder, 60)).unwrap();
    folder.launch(10);
    folder.launch(10);
    folder.launch(10).stage(site(&folder, 20)).unwrap();
    folder.launch(10).confirm().unwrap();

    let store = folder.launch(50);
    assert_eq!(running(&store), None);
    assert!(!store.wants(49) && !store.wants(60) && store.wants(51));
    assert_eq!(std::fs::read_dir(folder.0.join("objects")).unwrap().count(), 0, "unused files are deleted");
}

#[test]
fn a_site_with_missing_files_is_not_served() {
    let folder = Folder::new();
    folder.launch(10).stage(site(&folder, 20)).unwrap();
    std::fs::remove_dir_all(folder.0.join("objects")).unwrap();
    assert_eq!(running(&folder.launch(10)), None);
}

/// Serves `bundle` on loopback and records the requested ranges.
fn serve(bundle: Vec<u8>, ranges: bool) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/site.bin", listener.local_addr().unwrap());
    let log = Arc::new(Mutex::new(Vec::new()));
    let requests = log.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let lines = BufReader::new(stream.try_clone().unwrap()).lines().map_while(std::result::Result::ok);
            let head: Vec<_> = lines.take_while(|line| !line.is_empty()).collect();
            let range = head.iter().find_map(|line| line.to_lowercase().strip_prefix("range: bytes=").map(String::from)).unwrap();
            let (start, end) = range.split_once('-').unwrap();
            let (start, end): (usize, usize) = (start.parse().unwrap(), end.parse().unwrap());
            let (status, extra, body) = if ranges {
                ("206 Partial Content", format!("content-range: bytes {start}-{end}/{}\r\n", bundle.len()), &bundle[start..=end])
            } else {
                ("200 OK", String::new(), &bundle[..])
            };
            requests.lock().unwrap().push(range);
            write!(stream, "HTTP/1.1 {status}\r\n{extra}content-length: {}\r\nconnection: close\r\n\r\n", body.len()).unwrap();
            stream.write_all(body).unwrap();
        }
    });
    (url, log)
}

/// Barely compressible, so the bundle keeps real distances between files.
fn noise(size: usize, mut seed: u32) -> Vec<u8> {
    let next = || {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        seed as u8
    };
    std::iter::repeat_with(next).take(size).collect()
}

#[test]
fn only_changed_files_are_downloaded() {
    for ranges in [true, false] {
        let folder = Folder::new();
        let mut store = folder.launch(10);
        let (large, other) = (noise(300_000, 1), noise(200_000, 2));
        let files: [(&str, &[u8]); 5] =
            [("a.js", b"changed"), ("b.wasm", &large), ("c.js", b"downloaded before"), ("d.onnx", &other), ("index.html", b"new")];
        let (release, packed) = release(&files);
        let embedded = HashMap::from([("a.js", b"old".to_vec()), ("b.wasm", large.clone()), ("d.onnx", other.clone())]);
        write(&store.object(&sha256(b"downloaded before")), b"downloaded before").unwrap();

        let Plan { site, missing } = plan(&folder.0, &release, |path| embedded.get(path).cloned());
        assert_eq!(missing.len(), 2);
        assert_eq!(site.files["b.wasm"], Source::Embedded);

        let total = packed.len() as u64;
        let (url, requests) = serve(packed, ranges);
        let received = download::files(&download::agent(), &url, &folder.0, &missing).unwrap();
        if ranges {
            assert!(received < 200, "{received} bytes");
            assert_eq!(requests.lock().unwrap().len(), 2);
        } else {
            assert_eq!((received, requests.lock().unwrap().len()), (total, 1), "the whole bundle, once");
        }
        store.stage(site).unwrap();
        assert_eq!(std::fs::read(store.object(&sha256(b"new"))).unwrap(), b"new");
    }
}

#[test]
fn corrupted_downloads_are_rejected() {
    let folder = Folder::new();
    let mut store = folder.launch(10);
    let (release, _) = release(&[("index.html", b"good")]);
    let (_, tampered) = bundle(&[("index.html", b"evil")]);
    let Plan { site, missing } = plan(&folder.0, &release, |_| None);
    let (url, _) = serve(tampered, true);
    assert!(download::files(&download::agent(), &url, &folder.0, &missing).is_err());
    assert!(store.stage(site).is_err());
    assert!(download::files(&download::agent(), "http://example.com/site.bin", &folder.0, &missing).is_err());
}
