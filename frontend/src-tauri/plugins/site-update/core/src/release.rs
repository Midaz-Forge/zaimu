//! The signed description of one published site build (written by .github/scripts/site-update.py).
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub type Result<T> = std::result::Result<T, String>;

/// `payload` is the exact text that was signed. `url` is not signed: every file is checked against its own hash.
#[derive(Deserialize)]
pub struct Envelope {
    payload: String,
    signature: String,
    pub url: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Release {
    kind: String,
    pub build: u64,
    pub channel: String,
    /// Fingerprint of the native code this site was built with.
    pub native: String,
    pub version: String,
    /// Keyed by site path, such as `assets/index.js`.
    pub files: BTreeMap<String, SiteFile>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct SiteFile {
    pub sha256: String,
    pub size: u64,
    /// Position of the gzipped file inside the bundle.
    pub offset: u64,
    pub length: u64,
}

impl Envelope {
    /// The updater key also signs installers, so the payload says what it is.
    pub fn open(&self, pubkey: &str) -> Result<Release> {
        let key = PublicKey::decode(&base64_text(pubkey)?).map_err(|error| error.to_string())?;
        let signature = Signature::decode(&base64_text(&self.signature)?).map_err(|error| error.to_string())?;
        key.verify(self.payload.as_bytes(), &signature, false).map_err(|error| error.to_string())?;
        let release: Release = serde_json::from_str(&self.payload).map_err(|error| error.to_string())?;
        release.validate()?;
        Ok(release)
    }
}

impl Release {
    fn validate(&self) -> Result<()> {
        if self.kind != "site-update" {
            return Err("Not a site update".into());
        }
        if !self.files.contains_key("index.html") {
            return Err("The site has no index.html".into());
        }
        for (path, file) in &self.files {
            let safe = path.split('/').all(|part| !matches!(part, "" | "." | "..")) && !path.contains(['\\', ':', '\0']);
            // Downloaded files are named after their hash.
            let hash = file.sha256.len() == 64 && file.sha256.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'));
            if !safe || !hash || file.offset.checked_add(file.length).is_none() {
                return Err(format!("Invalid site file: {path}"));
            }
        }
        Ok(())
    }
}

fn base64_text(value: &str) -> Result<String> {
    let bytes = STANDARD.decode(value.trim()).map_err(|error| error.to_string())?;
    String::from_utf8(bytes).map_err(|error| error.to_string())
}

pub fn sha256(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|byte| format!("{byte:02x}")).collect()
}
