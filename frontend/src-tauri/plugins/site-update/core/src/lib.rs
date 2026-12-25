//! Finds, verifies, downloads and keeps newer site files. The Tauri plugin around it only serves them.
mod download;
mod release;
mod store;
#[cfg(test)]
mod tests;

use download::Manifest;
use release::Envelope;
use serde::{Deserialize, Serialize};
use std::path::Path;

pub use release::{Release, Result};
pub use store::{object, plan, Plan, Site, Source, Store};

/// Injected by .github/scripts/build-native.py as `plugins.site-update`.
#[derive(Clone, Debug, Deserialize)]
pub struct Config {
    pub build: u64,
    pub channel: String,
    pub native: String,
    pub endpoints: Vec<String>,
    pub pubkey: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    /// Local or unsigned build.
    Disabled,
    /// The newest build needs other native code: only a full update can install it.
    Native,
    /// The channel publishes no site.
    Unavailable,
    /// Nothing newer to use.
    Current,
    /// Being downloaded for the next launch.
    Site,
}

/// What to do about a published release.
pub fn decide(config: &Config, store: &Store, release: &Release) -> Status {
    if !store.wants(release.build) {
        Status::Current
    } else if release.channel != config.channel || release.native != config.native {
        Status::Native
    } else {
        Status::Site
    }
}

/// The first endpoint that answers with a valid manifest decides. Returns the release and the address of its bundle.
pub fn find(config: &Config) -> Result<Option<(Release, String)>> {
    let agent = download::agent();
    let mut failure = None;
    for endpoint in &config.endpoints {
        let found = download::manifest(&agent, endpoint).and_then(|manifest| match manifest {
            Manifest::Missing => Ok(None),
            Manifest::Found(text) => {
                let envelope: Envelope = serde_json::from_slice(&text).map_err(|error| error.to_string())?;
                Ok(Some((envelope.open(&config.pubkey)?, envelope.url)))
            }
        });
        match found {
            Ok(Some(found)) => return Ok(Some(found)),
            Ok(None) => {}
            Err(error) => failure = Some(error),
        }
    }
    failure.map_or(Ok(None), Err)
}

/// Downloads the missing files of `plan` and returns how many bytes that took.
pub fn fetch(config: &Config, release: &Release, url: &str, root: &Path, plan: &Plan) -> Result<u64> {
    let agent = download::agent();
    let failure = match download::files(&agent, url, root, &plan.missing) {
        Ok(received) => return Ok(received),
        Err(error) => error,
    };
    // The first server may still announce a bundle it no longer holds: ask the others for the same build.
    for endpoint in &config.endpoints {
        let Ok(Manifest::Found(text)) = download::manifest(&agent, endpoint) else { continue };
        let Ok(envelope) = serde_json::from_slice::<Envelope>(&text) else { continue };
        if envelope.url == url || envelope.open(&config.pubkey).map(|other| other.build) != Ok(release.build) {
            continue;
        }
        if let Ok(received) = download::files(&agent, &envelope.url, root, &plan.missing) {
            return Ok(received);
        }
    }
    Err(failure)
}
