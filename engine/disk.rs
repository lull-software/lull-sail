//! Writes a file part by part, for a download that does not fit in memory.
use std::fs::File;
use std::io::Write;

pub struct Out(File);

pub fn create(path: &str) -> std::io::Result<Out> {
    File::create(path).map(Out)
}
impl Out {
    pub fn add(&mut self, part: &[u8]) -> std::io::Result<()> {
        self.0.write_all(part)
    }
}
