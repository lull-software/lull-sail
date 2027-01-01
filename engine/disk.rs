//! What Fret's own `files` cannot do.
use std::fs::{metadata, read_dir, File};
use std::io::{ErrorKind, Read, Result, Seek, SeekFrom, Write};
use std::time::UNIX_EPOCH;

/// Writes a file part by part, for a download that does not fit in memory.
pub struct Out(File);

pub fn create(path: &str) -> Result<Out> {
    File::create(path).map(Out)
}
impl Out {
    pub fn add(&mut self, part: &[u8]) -> Result<()> {
        self.0.write_all(part)
    }
}

pub struct Item {
    pub name: String,
    pub folder: bool,
    pub file: bool,
}
/// What is in a folder, by name. A link is neither a folder nor a file.
pub fn items(folder: &str) -> Result<Vec<Item>> {
    let mut all = Vec::new();
    for entry in read_dir(folder)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let name = entry.file_name().to_string_lossy().into_owned();
        all.push(Item { name, folder: kind.is_dir(), file: kind.is_file() });
    }
    all.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(all)
}
/// When a file was changed, in milliseconds since 1970. None when a path does not lead to a file.
pub fn changed(path: &str) -> Option<f64> {
    let about = metadata(path).ok().filter(|m| m.is_file())?;
    let since = about.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    Some(since.as_secs() as f64 * 1e3 + since.subsec_nanos() as f64 / 1e6)
}
/// Writes a file, unless there is one.
pub fn write_new(path: &str, what: &str) -> Result<()> {
    match File::create_new(path) {
        Ok(mut file) => file.write_all(what.as_bytes()),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(e),
    }
}
/// At most so many bytes of a file, from a place in it.
pub fn part(path: &str, from: i64, most: i64) -> Result<Vec<u8>> {
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(from as u64))?;
    let mut found = Vec::new();
    file.take(most as u64).read_to_end(&mut found)?;
    Ok(found)
}
