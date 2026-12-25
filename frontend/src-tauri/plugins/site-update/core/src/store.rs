//! Downloaded sites on disk and the choice of which one this launch serves.
//!
//! `objects/<sha256>` holds file contents, shared between sites; `state.json` holds everything else.
use crate::release::{sha256, Release, Result, SiteFile};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

/// Launches a new site gets to confirm that it started before it is given up.
const TRIAL_LAUNCHES: u32 = 2;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Site {
    pub build: u64,
    pub files: HashMap<String, Source>,
}

/// Unchanged files are served from the app itself instead of being stored again.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub enum Source {
    Embedded,
    Object(String, u64),
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(default)]
struct State {
    /// Build of the installed app: its embedded files change with it, and a full update resets everything.
    app: u64,
    current: Option<Site>,
    /// The last site known to start, or none for the embedded one.
    previous: Option<Site>,
    /// Downloaded, used from the next launch.
    next: Option<Site>,
    confirmed: bool,
    launches: u32,
    blocked: BTreeSet<u64>,
}

pub struct Store {
    root: PathBuf,
    state: State,
}

impl Store {
    /// Decides what this launch serves. Call once per process, before the first page loads.
    pub fn launch(root: PathBuf, app: u64) -> Result<Self> {
        let state = fs::read(root.join("state.json")).ok().and_then(|text| serde_json::from_slice(&text).ok()).unwrap_or_default();
        let mut store = Self { root, state };
        let state = &mut store.state;
        let replaced = state.app != app;
        if replaced {
            *state = State { app, blocked: std::mem::take(&mut state.blocked), ..State::default() };
        }
        if state.current.is_some() && !state.confirmed && state.launches >= TRIAL_LAUNCHES {
            state.blocked.extend(state.current.take().map(|site| site.build));
            state.current = state.previous.take();
            state.confirmed = true;
        }
        if let Some(next) = state.next.take() {
            // An unconfirmed site is never worth going back to.
            if state.confirmed || state.current.is_none() {
                state.previous = state.current.take();
            }
            state.current = Some(next);
            state.confirmed = false;
            state.launches = 0;
        }
        if store.state.current.as_ref().is_some_and(|site| !store.complete(site)) {
            store.state.current = store.state.previous.take().filter(|site| store.complete(site));
            store.state.confirmed = true;
        }
        if !store.state.confirmed {
            store.state.launches += 1;
        }
        store.save()?;
        if replaced {
            store.collect_garbage();
        }
        Ok(store)
    }

    pub fn site(&self) -> Option<&Site> {
        self.state.current.as_ref()
    }

    /// The interface is running: keep this site.
    pub fn confirm(&mut self) -> Result<()> {
        if self.state.confirmed {
            return Ok(());
        }
        self.state.confirmed = true;
        self.save()
    }

    /// Whether `build` is newer than anything here and has not failed before.
    pub fn wants(&self, build: u64) -> bool {
        let newest = [&self.state.current, &self.state.next].into_iter().flatten().map(|site| site.build);
        build > newest.fold(self.state.app, u64::max) && !self.state.blocked.contains(&build)
    }

    pub fn object(&self, hash: &str) -> PathBuf {
        object(&self.root, hash)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn stage(&mut self, site: Site) -> Result<()> {
        if !self.wants(site.build) || !self.complete(&site) {
            return Err("The downloaded site cannot be used".into());
        }
        self.state.next = Some(site);
        self.save()?;
        self.collect_garbage();
        Ok(())
    }

    fn complete(&self, site: &Site) -> bool {
        site.files.values().all(|source| match source {
            Source::Embedded => true,
            Source::Object(hash, size) => fs::metadata(self.object(hash)).is_ok_and(|file| file.len() == *size),
        })
    }

    fn save(&self) -> Result<()> {
        let text = serde_json::to_vec(&self.state).map_err(|error| error.to_string())?;
        write(&self.root.join("state.json"), &text)
    }

    /// Not at every launch: files of an interrupted download are kept, so the next attempt continues from them.
    fn collect_garbage(&self) {
        let sites = [&self.state.current, &self.state.previous, &self.state.next];
        let used: HashSet<&str> = sites
            .into_iter()
            .flatten()
            .flat_map(|site| site.files.values())
            .filter_map(|source| match source {
                Source::Object(hash, _) => Some(hash.as_str()),
                Source::Embedded => None,
            })
            .collect();
        for entry in fs::read_dir(self.root.join("objects")).into_iter().flatten().flatten() {
            if !entry.file_name().to_str().is_some_and(|name| used.contains(name)) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

pub fn object(root: &Path, hash: &str) -> PathBuf {
    root.join("objects").join(hash)
}

/// Replaces the file in one step, so an interrupted write never leaves half of it.
pub fn write(path: &Path, data: &[u8]) -> Result<()> {
    let partial = path.with_extension("partial");
    fs::create_dir_all(path.parent().unwrap_or(path))
        .and_then(|()| fs::write(&partial, data))
        .and_then(|()| fs::rename(&partial, path))
        .map_err(|error| error.to_string())
}

pub struct Plan {
    pub site: Site,
    /// Bundle files to download, in bundle order and without repeated contents.
    pub missing: Vec<SiteFile>,
}

/// Reuses the files embedded in the app and the ones already downloaded.
pub fn plan(root: &Path, release: &Release, embedded: impl Fn(&str) -> Option<Vec<u8>>) -> Plan {
    let mut site = Site { build: release.build, files: HashMap::new() };
    let mut missing = HashMap::new();
    for (path, file) in &release.files {
        if embedded(path).is_some_and(|data| data.len() as u64 == file.size && sha256(&data) == file.sha256) {
            site.files.insert(path.clone(), Source::Embedded);
            continue;
        }
        site.files.insert(path.clone(), Source::Object(file.sha256.clone(), file.size));
        if !fs::read(object(root, &file.sha256)).is_ok_and(|data| sha256(&data) == file.sha256) {
            missing.insert(&file.sha256, file.clone());
        }
    }
    let mut missing: Vec<_> = missing.into_values().collect();
    missing.sort_by_key(|file| file.offset);
    Plan { site, missing }
}
