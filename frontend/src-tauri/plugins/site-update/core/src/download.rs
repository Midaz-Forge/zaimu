//! Downloads only the missing files out of a bundle, through HTTP ranges.
use crate::{
    release::{sha256, Result, SiteFile},
    store::{object, write},
};
use flate2::read::GzDecoder;
use std::{io::Read, path::Path, time::Duration};
use ureq::{http::Response, Agent, Body};

const MANIFEST_LIMIT: u64 = 4 << 20;
const BUNDLE_LIMIT: u64 = 512 << 20;
/// Files closer than this are fetched together: the bytes between them cost less than another request.
const GAP: u64 = 32 << 10;

pub enum Manifest {
    Found(Vec<u8>),
    /// The server answers, but this channel has never published a site.
    Missing,
}

pub fn agent() -> Agent {
    Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_recv_response(Some(Duration::from_secs(20)))
        .timeout_recv_body(Some(Duration::from_secs(600)))
        .http_status_as_error(false)
        .build()
        .into()
}

pub fn manifest(agent: &Agent, url: &str) -> Result<Manifest> {
    let mut response = get(agent, url, None)?;
    match response.status().as_u16() {
        200 => response.body_mut().with_config().limit(MANIFEST_LIMIT).read_to_vec().map(Manifest::Found).map_err(|error| error.to_string()),
        404 => Ok(Manifest::Missing),
        status => Err(format!("Update server answered {status}")),
    }
}

/// Files are saved as they arrive, so an interrupted download continues from there next time.
pub fn files(agent: &Agent, url: &str, root: &Path, missing: &[SiteFile]) -> Result<u64> {
    let mut received = 0;
    for (start, end, group) in groups(missing) {
        let mut response = get(agent, url, Some((start, end)))?;
        match response.status().as_u16() {
            206 => {
                let expected = format!("bytes {start}-{}/", end - 1);
                let range = response.headers().get("content-range").and_then(|value| value.to_str().ok()).unwrap_or_default();
                if !range.starts_with(&expected) {
                    return Err("The server sent another part of the bundle".into());
                }
                let data = body(&mut response, end - start)?;
                received += data.len() as u64;
                save(root, group, &data, start)?;
            }
            // The server ignores ranges: this is the whole bundle, so nothing else is requested.
            200 => {
                let data = body(&mut response, BUNDLE_LIMIT)?;
                save(root, missing, &data, 0)?;
                return Ok(received + data.len() as u64);
            }
            status => return Err(format!("Update server answered {status}")),
        }
    }
    Ok(received)
}

fn get(agent: &Agent, url: &str, range: Option<(u64, u64)>) -> Result<Response<Body>> {
    // Contents are signed or hashed, so plain HTTP is only refused to keep requests private. Loopback serves local tests.
    if !url.starts_with("https://") && !url.starts_with("http://127.0.0.1:") {
        return Err("Updates require HTTPS".into());
    }
    let mut request = agent.get(url);
    if let Some((start, end)) = range {
        request = request.header("range", format!("bytes={start}-{}", end - 1));
    }
    request.call().map_err(|error| error.to_string())
}

fn body(response: &mut Response<Body>, limit: u64) -> Result<Vec<u8>> {
    response.body_mut().with_config().limit(limit + 1).read_to_vec().map_err(|error| error.to_string())
}

/// Byte ranges covering every file, each with the files it carries. `files` are in bundle order.
fn groups(files: &[SiteFile]) -> Vec<(u64, u64, &[SiteFile])> {
    let mut groups = Vec::new();
    let mut first = 0;
    for index in 0..files.len() {
        let end = files[index].offset + files[index].length;
        if files.get(index + 1).is_none_or(|next| next.offset > end + GAP) {
            groups.push((files[first].offset, end, &files[first..=index]));
            first = index + 1;
        }
    }
    groups
}

fn save(root: &Path, files: &[SiteFile], data: &[u8], start: u64) -> Result<()> {
    for file in files {
        let from = (file.offset - start) as usize;
        let packed = data.get(from..from + file.length as usize).ok_or("The bundle is incomplete")?;
        let mut contents = Vec::new();
        // One byte more than announced is enough to notice a wrong size without unpacking everything.
        GzDecoder::new(packed).take(file.size + 1).read_to_end(&mut contents).map_err(|error| error.to_string())?;
        if contents.len() as u64 != file.size || sha256(&contents) != file.sha256 {
            return Err("A downloaded site file is corrupted".into());
        }
        write(&object(root, &file.sha256), &contents)?;
    }
    Ok(())
}
